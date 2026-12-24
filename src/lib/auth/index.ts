import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { organization } from "better-auth/plugins";
import { getDb, schema } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { AUTH_RATE_LIMIT, checkRateLimit, clientIp } from "@/lib/rate-limit";
import {
  onUserCreated,
  resolveActiveOrganizationId,
} from "@/server/auth/on-signup";
import { isPublicSignupAllowed } from "@/server/auth/registration";
import { plataformaEnabled } from "@/server/platform/flag";
import { usuarioDesactivado, estadoDeNegocio } from "@/server/platform/estado";
import { motivoDeErrorAcceso, registrarAcceso } from "@/server/platform/accesos";

/**
 * Contexto interno del proceso: permite que el alta de cuentas de equipo
 * (owner → API) atraviese el gate de registro cerrado. No es alcanzable
 * desde fuera: solo envuelve llamadas server-side.
 */
const globalForSignup = globalThis as unknown as {
  __voceroInternalSignup?: AsyncLocalStorage<boolean>;
};

// En globalThis: los módulos pueden evaluarse más de una vez (una por ruta en
// dev) y todas las copias deben compartir el mismo contexto.
function internalSignupContext(): AsyncLocalStorage<boolean> {
  if (!globalForSignup.__voceroInternalSignup) {
    globalForSignup.__voceroInternalSignup = new AsyncLocalStorage<boolean>();
  }
  return globalForSignup.__voceroInternalSignup;
}

export function runInternalSignup<T>(fn: () => Promise<T>): Promise<T> {
  return internalSignupContext().run(true, fn);
}

function isInternalSignup(): boolean {
  return internalSignupContext().getStore() === true;
}

const RATE_LIMITED_PATHS = new Set(["/sign-in/email", "/sign-up/email"]);
// El equipo y el ciclo de vida del negocio los gobierna el portal. Las
// lecturas y la selección de organización conservan el contrato de Better Auth.
const ORGANIZATION_ALLOWED_PATHS = new Set([
  "/organization/set-active", "/organization/list", "/organization/get-full-organization",
  "/organization/get-active-member", "/organization/get-active-member-role",
  "/organization/list-members", "/organization/list-invitations",
  "/organization/get-invitation", "/organization/list-user-invitations",
  "/organization/has-permission", "/organization/check-slug",
]);

function createAuth() {
  const env = getEnv();
  return betterAuth({
    baseURL: env.APP_BASE_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        organization: schema.organization,
        member: schema.member,
        invitation: schema.invitation,
      },
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 8,
    },
    plugins: [organization({ creatorRole: "owner" })],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Con o sin plataforma, las escrituras de equipo del plugin quedan
        // cerradas: por ahí cualquiera creaba otra organización y quedaba de
        // propietario, y un administrador nombraba a otros.
        if (ctx.path.startsWith("/organization/") &&
            !ORGANIZATION_ALLOWED_PATHS.has(ctx.path)) {
          if (plataformaEnabled()) {
            throw new APIError("FORBIDDEN", {
              code: "gestionado_por_plataforma", message: "Lo administra la plataforma",
            });
          }
          throw new APIError("NOT_FOUND", { message: "No existe" });
        }
        // Rate limit por IP en login/registro (FR-062): 10 / 10 min → 429.
        if (RATE_LIMITED_PATHS.has(ctx.path)) {
          const ip = clientIp(ctx.headers);
          const result = checkRateLimit(`${ctx.path}:${ip}`, AUTH_RATE_LIMIT);
          if (!result.allowed) {
            // Better Auth retorna desde before sin ejecutar after en este caso.
            if (plataformaEnabled() && ctx.path === "/sign-in/email") {
              void registrarAcceso({ kind: "failure", reason: "rate_limited", email: ctx.body?.email,
                ip, userAgent: ctx.headers?.get("user-agent") });
            }
            throw new APIError("TOO_MANY_REQUESTS", {
              message: "Demasiados intentos; espera unos minutos",
            });
          }
        }
        // Registro público cerrado tras la primera organización (FR-060).
        if (ctx.path === "/sign-up/email") {
          if (!isInternalSignup() && !(await isPublicSignupAllowed())) {
            throw new APIError("FORBIDDEN", {
              message:
                "El registro está cerrado: esta instancia ya tiene su organización",
            });
          }
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (!plataformaEnabled() || ctx.path !== "/sign-in/email") return;
        const reason = motivoDeErrorAcceso(ctx.context.returned);
        if (reason) {
          // La escritura tiene su propio catch y no alarga la respuesta de auth.
          void registrarAcceso({ kind: "failure", reason, email: ctx.body?.email,
            ip: clientIp(ctx.headers), userAgent: ctx.headers?.get("user-agent") });
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await onUserCreated(user.id, user.name);
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            if (plataformaEnabled() && await usuarioDesactivado(session.userId)) {
              throw new APIError("FORBIDDEN", { message: "Cuenta desactivada" });
            }
            const organizationId = await resolveActiveOrganizationId(
              session.userId
            );
            if (plataformaEnabled() && organizationId && await estadoDeNegocio(organizationId) === "suspended") {
              throw new APIError("FORBIDDEN", { message: "Negocio suspendido" });
            }
            return {
              data: { ...session, activeOrganizationId: organizationId },
            };
          },
          after: async (session, ctx) => {
            if (!plataformaEnabled()) return;
            void registrarAcceso({ kind: "success", userId: session.userId,
              organizationId: typeof session.activeOrganizationId === "string" ? session.activeOrganizationId : null,
              ip: clientIp(ctx?.headers),
              userAgent: ctx?.headers?.get("user-agent") ?? session.userAgent });
          },
        },
      },
    },
  });
}

type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { __voceroAuth?: Auth };

export function getAuth(): Auth {
  if (!globalForAuth.__voceroAuth) globalForAuth.__voceroAuth = createAuth();
  return globalForAuth.__voceroAuth;
}
