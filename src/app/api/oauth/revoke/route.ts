import { conCors, errorOAuth, instanciaOAuth, leerFormulario, noExiste, preflight } from "@/server/oauth/puerta";
import { organizacionDelToken, revocarToken } from "@/server/oauth/servidor";

export const dynamic = "force-dynamic";

/**
 * RFC 7009 — Revocación. Siempre 200, exista o no el token: así no sirve para
 * averiguar qué tokens son válidos. Un refresco desconecta la app entera.
 */
export async function POST(req: Request) {
  const instancia = await instanciaOAuth();
  if (!instancia) return noExiste();
  const f = await leerFormulario(req);
  if (!f?.token) return errorOAuth(400, "invalid_request", "Falta token");
  // Revocar vale también con el negocio suspendido: solo quita acceso.
  const organizationId = instancia.unico?.id ?? (await organizacionDelToken(f.token));
  if (organizationId) await revocarToken(organizationId, f.token, f.client_id);
  return conCors(new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } }));
}

export const OPTIONS = preflight;
