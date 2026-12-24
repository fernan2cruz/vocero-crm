import { withAuth } from "@/lib/api";
import * as http from "@/server/http/settings-ai";
import { withConfigAuth } from "@/lib/api-config";
import { gestionadoPorPlataforma } from "@/server/platform/gestionado";

export const dynamic = "force-dynamic";

const guardar = withConfigAuth(http.PUT);
const eliminar = withConfigAuth(http.DELETE);

export const GET = withAuth(http.GET);
export const PUT = async (...args: Parameters<typeof guardar>) =>
  gestionadoPorPlataforma() ?? guardar(...args);
export const DELETE = async (...args: Parameters<typeof eliminar>) =>
  gestionadoPorPlataforma() ?? eliminar(...args);
