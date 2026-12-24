import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ session: vi.fn(), db: vi.fn(), filas: [] as { metadata: string }[] }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth/session", () => ({ getSessionOrNull: m.session }));
vi.mock("@/lib/db", async (original) => ({ ...(await original<typeof import("@/lib/db")>()), getDb: m.db }));

import { aparienciaDelNegocio } from "@/server/apariencia";

const oscura = { tema: "carbon", letra: "inter", tamano: "normal", densidad: "normal" };
const limite = vi.fn(async () => m.filas);
const donde = vi.fn(() => ({ limit: limite }));
beforeEach(() => {
  vi.clearAllMocks();
  m.filas = [{ metadata: JSON.stringify({ apariencia: oscura }) }];
  m.db.mockReturnValue({ select: () => ({ from: () => ({ where: donde, limit: limite }) }) });
  m.session.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllEnvs());

it("con plataforma y sin sesión no toma la del primer negocio", async () => {
  vi.stubEnv("PLATAFORMA", "on");
  expect(await aparienciaDelNegocio()).toBeNull();
  expect(m.db).not.toHaveBeenCalled();
});
it("con plataforma y sesión busca la de ese negocio", async () => {
  vi.stubEnv("PLATAFORMA", "on");
  m.session.mockResolvedValue({ organizationId: "org_b" });
  await aparienciaDelNegocio();
  expect(donde).toHaveBeenCalledOnce();
});
it("sin plataforma sigue valiendo la del único negocio, sin mirar la sesión", async () => {
  vi.stubEnv("PLATAFORMA", "off");
  await aparienciaDelNegocio();
  expect(limite).toHaveBeenCalledOnce();
  expect(donde).not.toHaveBeenCalled();
  expect(m.session).not.toHaveBeenCalled();
});
