import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { leerSesion } from "@/lib/auth/leer-sesion";
import { requireSuperadmin, PlataformaNoEncontrada } from "@/server/platform/guard";
import { SessionKeepalive } from "@/components/session-keepalive";
import { PlatformShell } from "@/components/platform/platform-shell";

export const dynamic = "force-dynamic";

export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  try { await requireSuperadmin(); }
  catch (e) { if (e instanceof PlataformaNoEncontrada) notFound(); throw e; }
  const sesion = await leerSesion(await headers());
  return (
    <PlatformShell nombre={sesion?.user.name ?? "Superadmin"}>
      <SessionKeepalive />
      {children}
    </PlatformShell>
  );
}
