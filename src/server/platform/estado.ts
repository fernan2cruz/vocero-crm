import { eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { plataformaEnabled } from "@/server/platform/flag";

// Auth y los trabajos solo necesitan estas lecturas; separarlas evita que
// carguen las operaciones de alta que a su vez dependen de Better Auth.
export async function estadoDeNegocio(organizationId: string): Promise<"active" | "suspended"> {
  const [fila] = await getDb().select({ status: schema.organizationPlatform.status })
    .from(schema.organizationPlatform).where(eq(schema.organizationPlatform.organizationId, organizationId)).limit(1);
  return fila?.status ?? "active";
}

export async function usuarioDesactivado(userId: string): Promise<boolean> {
  const [fila] = await getDb().select({ id: schema.userPlatform.userId }).from(schema.userPlatform)
    .where(eq(schema.userPlatform.userId, userId)).limit(1);
  return !!fila;
}

/** Condición para los barridos entre negocios: deja fuera a los suspendidos. Sin plataforma no filtra. */
export function negocioNoSuspendido(organizationId: AnyColumn): SQL | undefined {
  if (!plataformaEnabled()) return undefined;
  const p = schema.organizationPlatform;
  return sql`not exists (select 1 from ${p} where ${p.organizationId} = ${organizationId} and ${p.status} = 'suspended')`;
}
