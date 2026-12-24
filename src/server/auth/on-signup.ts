import { count, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { plataformaEnabled } from "@/server/platform/flag";
import { HORAS_REACTIVACION_NUEVAS } from "@/server/inbox/reactivacion";
import { isLocale, LOCALE_COOKIE, type Locale } from "@/lib/i18n/locale";
import { initialPipelineStages } from "@/lib/pipeline-seed";
import { brandingMetadata } from "@/lib/branding-metadata";
import { DEFAULT_BRANDING } from "@/lib/branding";

/**
 * Primer registro de la instancia: crea la organización, deja al usuario como
 * propietario y siembra pipeline + perfil del agente.
 *
 * Solo actúa si NO existe ninguna organización (las cuentas de equipo las crea
 * el propietario y reciben su membresía explícita). Un advisory lock evita que
 * dos registros simultáneos en instancia vacía creen dos organizaciones.
 */
export async function onUserCreated(userId: string, userName: string) {
  if (plataformaEnabled()) return;
  const db = getDb();
  await db.transaction(async (tx) => {
    // Lock transaccional de "primer arranque" (clave arbitraria fija):
    // dos registros simultáneos en instancia vacía → solo uno crea la org.
    await tx.execute(sql`select pg_advisory_xact_lock(874201)`);
    const [orgs] = await tx
      .select({ n: count() })
      .from(schema.organization);
    if ((orgs?.n ?? 0) > 0) return;

    // Al usarlo, no al cargar: los guiones de `scripts/` importan este módulo
    // fuera de Next, donde `next/headers` no se resuelve.
    const { cookies } = await import("next/headers");
    const rawLocale = (await cookies()).get(LOCALE_COOKIE)?.value;
    const locale: Locale = isLocale(rawLocale) ? rawLocale : "es";
    await sembrarNegocio(tx, {
      name: userName ? `Negocio de ${userName}` : "Mi negocio",
      ownerUserId: userId,
      slug: "principal",
      locale,
      metadata: brandingMetadata(null, { ...DEFAULT_BRANDING, locale }),
    });
  });
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Compartir la siembra evita negocios incompletos y conserva el primer arranque. */
export async function sembrarNegocio(tx: Transaction, input: {
  name: string; ownerUserId: string; slug?: string;
  locale?: Locale; metadata?: string;
}): Promise<string> {
  const orgId = newId("organization");
  await tx.insert(schema.organization).values({
    id: orgId,
    name: input.name,
    slug: input.slug ?? orgId,
    ...(input.metadata ? { metadata: input.metadata } : {}),
  });
  await tx.insert(schema.member).values({
    id: newId("member"),
    organizationId: orgId,
    userId: input.ownerUserId,
    role: "owner",
  });
  await tx.insert(schema.pipelineStage).values(
    initialPipelineStages(input.locale ?? "es").map((s, i) => ({
      id: newId("stage"),
      organizationId: orgId,
      name: s.name,
      position: i,
      kind: s.kind,
    }))
  );
  await tx.insert(schema.agentProfile).values({
    id: newId("agentProfile"),
    organizationId: orgId,
    // 076: un negocio NUEVO nace con la IA que vuelve sola a las 24 h sin
    // respuesta del equipo; el de una instalación que actualiza, en «nunca».
    reactivateAfterHours: HORAS_REACTIVACION_NUEVAS,
  });
  return orgId;
}

/** Organización activa de un usuario (su primera membresía). */
export async function resolveActiveOrganizationId(
  userId: string
): Promise<string | null> {
  return (await resolveMembership(userId))?.organizationId ?? null;
}

export async function resolveMembership(
  userId: string
): Promise<{ organizationId: string; role: string } | null> {
  const db = getDb();
  const rows = await db
    .select({
      organizationId: schema.member.organizationId,
      role: schema.member.role,
    })
    .from(schema.member)
    .where(eq(schema.member.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}
