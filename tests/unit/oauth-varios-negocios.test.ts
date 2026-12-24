import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * El OAuth del MCP con varios negocios en la misma instancia: nadie elige un
 * negocio arbitrario, el registro sin sesión no guarda nada y un negocio
 * suspendido no autoriza. El camino completo lo prueba
 * `scripts/e2e-api-varios-negocios.mjs`.
 */
const st = vi.hoisted(() => ({
  orgs: [] as { id: string; name: string }[],
  porId: [] as { id: string; name: string }[],
  estado: "active" as "active" | "suspended",
  registrar: vi.fn(),
  clienteDe: vi.fn(),
  refrescar: vi.fn(),
}));
vi.mock("@/lib/db", async (original) => ({
  ...(await original<typeof import("@/lib/db")>()),
  getDb: () => ({
    select: () => ({
      from: () => ({
        limit: async () => st.orgs.slice(0, 2),
        where: () => ({ limit: async () => st.porId }),
      }),
    }),
  }),
}));
vi.mock("@/server/platform/estado", () => ({ estadoDeNegocio: async () => st.estado }));
vi.mock("@/server/oauth/servidor", () => ({ registrarCliente: st.registrar, MAX_REDIRECTS: 10, clienteDe: st.clienteDe, refrescar: st.refrescar,
  canjearCodigo: vi.fn(), organizacionDelToken: vi.fn() }));

import { firmarCliente, leerClienteFirmado } from "@/server/oauth/cliente-firmado";
import { instanciaOAuth, negocioOAuth } from "@/server/oauth/puerta";
import { POST as registrar } from "@/app/api/oauth/register/route";
import { POST as token } from "@/app/api/oauth/token/route";
import { resetRateLimit } from "@/lib/rate-limit";

const A = { id: "org_a", name: "Almacén A" };
const B = { id: "org_b", name: "Botica B" };
const REGRESO = "https://claude.ai/api/mcp/auth_callback";

beforeEach(() => {
  vi.stubEnv("API_V1", "on");
  vi.stubEnv("PLATAFORMA", "on");
  vi.stubEnv("APP_BASE_URL", "https://crm.ejemplo.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "secreto-ficticio-largo-para-pruebas");
  Object.assign(st, { orgs: [A, B], porId: [], estado: "active" });
  st.registrar.mockReset();
  resetRateLimit();
});
afterEach(() => vi.unstubAllEnvs());

describe("a qué negocio pertenece una petición", () => {
  it("con varios negocios y sin saber cuál, ninguno", async () => {
    expect((await instanciaOAuth())!.unico).toBeNull();
    expect(await negocioOAuth()).toBeNull();
    expect(await negocioOAuth(null)).toBeNull();
  });
  it("con uno solo, ese", async () => {
    st.orgs = [A];
    expect(await negocioOAuth()).toMatchObject({ id: "org_a", origen: "https://crm.ejemplo.test" });
  });
  it("el que dice la sesión o el token; uno inexistente, ninguno", async () => {
    st.porId = [B];
    expect(await negocioOAuth("org_b")).toMatchObject({ id: "org_b" });
    st.porId = [];
    expect(await negocioOAuth("org_x")).toBeNull();
  });
  it("un negocio suspendido no autoriza ni renueva", async () => {
    st.porId = [B];
    st.estado = "suspended";
    expect(await negocioOAuth("org_b")).toBeNull();
  });
  it("con la API apagada no existe", async () => {
    vi.stubEnv("API_V1", "off");
    expect(await instanciaOAuth()).toBeNull();
  });
});

describe("cliente firmado", () => {
  it("lleva dentro lo que registró la app", () => {
    const id = firmarCliente("Claude", [REGRESO])!;
    expect(id.startsWith("vcf_")).toBe(true);
    expect(leerClienteFirmado(id)).toEqual({ nombre: "Claude", redirectUris: [REGRESO] });
  });
  it("cambiar la dirección de regreso invalida la firma", () => {
    const id = firmarCliente("Claude", [REGRESO])!;
    const firma = id.split(".")[1];
    const otro = Buffer.from(JSON.stringify({ n: "Claude", r: ["https://malo.example/cb"], t: 1 })).toString("base64url");
    expect(leerClienteFirmado(`vcf_${otro}.${firma}`)).toBeNull();
    expect(leerClienteFirmado(`vcf_${otro}`)).toBeNull();
    expect(leerClienteFirmado(`${id}.x`)).toBeNull();
  });
  it("firmado por otra instancia no sirve", () => {
    const id = firmarCliente("Claude", [REGRESO])!;
    vi.stubEnv("BETTER_AUTH_SECRET", "otro-secreto-de-otra-instancia-xx");
    expect(leerClienteFirmado(id)).toBeNull();
  });
  it("una dirección no registrable no pasa ni firmada; una lista enorme no cabe", () => {
    expect(leerClienteFirmado(firmarCliente("X", ["javascript:alert(1)"])!)).toBeNull();
    expect(firmarCliente("X", [`https://x.example/${"a".repeat(4000)}`])).toBeNull();
  });
});

describe("POST /api/oauth/register", () => {
  const pedir = () =>
    registrar(
      new Request("https://crm.ejemplo.test/api/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: "Claude", redirect_uris: [REGRESO] }),
      })
    );
  it("con varios negocios devuelve un cliente firmado y no guarda nada", async () => {
    const res = await pedir();
    expect(res.status).toBe(201);
    expect(leerClienteFirmado((await res.json()).client_id)).toEqual({ nombre: "Claude", redirectUris: [REGRESO] });
    expect(st.registrar).not.toHaveBeenCalled();
  });
  it("con uno solo lo guarda en ese negocio", async () => {
    st.orgs = [A];
    st.registrar.mockResolvedValue({ id: "oac_1", name: "Claude", redirectUris: [REGRESO], createdAt: new Date() });
    expect((await (await pedir()).json()).client_id).toBe("oac_1");
    expect(st.registrar).toHaveBeenCalledWith("org_a", "Claude", [REGRESO]);
  });
});

describe("renovar con un solo negocio", () => {
  const pedir = () =>
    token(new Request("https://crm.ejemplo.test/api/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "r", client_id: "c" }),
    }));
  beforeEach(() => {
    st.orgs = [A];
    st.clienteDe.mockReset().mockResolvedValue({ id: "c" });
    st.refrescar.mockReset().mockResolvedValue({ access_token: "nuevo" });
  });
  it("suspendido: rechaza sin gastar el refresco", async () => {
    st.estado = "suspended";
    const r = await pedir();
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: "invalid_grant" });
    expect(st.refrescar).not.toHaveBeenCalled();
  });
  it("activo: renueva", async () => {
    expect((await pedir()).status).toBe(200);
    expect(st.refrescar).toHaveBeenCalledOnce();
  });
});
