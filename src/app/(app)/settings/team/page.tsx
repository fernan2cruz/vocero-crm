import { TeamClient } from "@/components/settings/team-client";
import { getSessionOrNull } from "@/lib/auth/session";
import { plataformaEnabled } from "@/server/platform/flag";

export const dynamic = "force-dynamic";

export default async function TeamSettingsPage() {
  const session = await getSessionOrNull();
  return <TeamClient gestionado={plataformaEnabled()} esPropietario={session?.role === "owner"} />;
}
