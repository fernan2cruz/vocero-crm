/**
 * E2E — la API v1, el MCP y su OAuth con VARIOS negocios en la misma instancia
 * (PLATAFORMA=on, API_V1=on). Guion: tests/e2e/us-api-varios-negocios.md.
 *
 * PostgreSQL y Next reales, sin servicios externos. Solo admite una base local
 * vacía cuyo nombre termine en _varios. Requiere `pnpm build`.
 * Uso: node --env-file=<env> scripts/e2e-api-varios-negocios.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const raiz = process.cwd();
const conexion = new URL(process.env.DATABASE_URL ?? "http://sin-base");
assert(["localhost", "127.0.0.1"].includes(conexion.hostname) && /_varios$/.test(conexion.pathname),
  "Usa exclusivamente una base local descartable terminada en _varios");
const PUERTO = Number(process.env.E2E_PUERTO ?? 3320);
const base = `http://localhost:${PUERTO}`;
Object.assign(process.env, { PLATAFORMA: "on", API_V1: "on", AUTOMATIZACIONES: "on", APP_BASE_URL: base });
const contrasena = "Prueba-descartable-2026";
const sql = postgres(conexion.toString(), { max: 2, onnotice() {} });
const salidaFixtures = path.join(raiz, ".tmp-varios-fixtures.mjs");
let comprobaciones = 0;
let fallos = 0;
function verificar(condicion, descripcion, detalle = "") {
  comprobaciones++;
  if (!condicion) fallos++;
  console.log(`${condicion ? "✓" : "✗"} ${descripcion}${condicion ? "" : ` — ${String(detalle).slice(0, 300)}`}`);
}
let next;
let fixtures;
try {
  assert.equal((await sql`select 1 from pg_tables where schemaname = 'public'`).length, 0, "La base debe estar vacía");
  await migrate(drizzle(sql), { migrationsFolder: path.join(raiz, "drizzle") });
  await build({
    stdin: {
      contents: `
        import { eq } from 'drizzle-orm';
        import { getAuth, runInternalSignup } from '@/lib/auth';
        import { getDb, getSql, schema } from '@/lib/db';
        import { newId } from '@/lib/db/ids';
        import { sembrarNegocio } from '@/server/auth/on-signup';
        import { negocioNoSuspendido } from '@/server/platform/estado';
        const cuenta = (name, email, password) => runInternalSignup(() => getAuth().api.signUpEmail({ body: { name, email, password } }));
        export async function sembrar(password) {
          const admin = await cuenta('Superadmin', 'admin@varios.test', password);
          await getDb().insert(schema.platformAdmin).values({ userId: admin.user.id });
          const res = {};
          for (const letra of ['a', 'b']) {
            const u = await cuenta('Dueño ' + letra, letra + '@varios.test', password);
            const org = await getDb().transaction((tx) => sembrarNegocio(tx, { name: 'Negocio ' + letra.toUpperCase(), ownerUserId: u.user.id }));
            const contacto = newId('contact');
            const tel = letra === 'a' ? '5215500000001' : '5215500000002';
            await getDb().insert(schema.contact).values({ id: contacto, organizationId: org.id ?? org, name: 'Cliente ' + letra.toUpperCase(), phone: tel, waIdentity: tel });
            res[letra] = { org: org.id ?? org, usuario: u.user.id, contacto };
          }
          return res;
        }
        export async function noSuspendidos() {
          const filas = await getDb().select({ id: schema.organization.id }).from(schema.organization).where(negocioNoSuspendido(schema.organization.id));
          return filas.map((f) => f.id);
        }
        export const cerrar = () => getSql().end();
      `,
      resolveDir: raiz, sourcefile: "varios-fixtures.ts", loader: "ts",
    },
    bundle: true, platform: "node", format: "esm", packages: "external",
    alias: { "@": path.join(raiz, "src") }, outfile: salidaFixtures, logLevel: "silent",
  });
  fixtures = await import(pathToFileURL(salidaFixtures).href);
  const { a, b } = await fixtures.sembrar(contrasena);

  next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PUERTO)], {
    cwd: raiz, env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "ignore", "inherit"], windowsHide: true,
  });
  const hasta = Date.now() + 45_000;
  for (;;) {
    if (await fetch(`${base}/login`).then((r) => r.ok, () => false)) break;
    if (Date.now() > hasta || next.exitCode !== null) throw new Error("Next no arrancó");
    await new Promise((r) => setTimeout(r, 250));
  }

  const pedir = async (ruta, { cookie, token, json, form, method } = {}) => {
    const res = await fetch(`${base}${ruta}`, {
      method: method ?? (json !== undefined || form ? "POST" : "GET"), redirect: "manual",
      headers: {
        origin: base,
        ...(cookie ? { cookie } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
      },
      body: json !== undefined ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : undefined,
    });
    const texto = await res.text();
    let datos = null;
    try { datos = JSON.parse(texto); } catch { /* HTML */ }
    return { status: res.status, headers: res.headers, texto, datos };
  };
  const entrar = async (correo) => {
    const intentar = () => pedir("/api/auth/sign-in/email", { json: { email: correo, password: contrasena } });
    let r = await intentar();
    // En producción Better Auth admite tres inicios de sesión cada 10 s por IP.
    if (r.status === 429) {
      await new Promise((ok) => setTimeout(ok, 11_000));
      r = await intentar();
    }
    assert.equal(r.status, 200, `Entrar con ${correo}`);
    return r.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
  };
  const [admin, ca, cb] = [await entrar("admin@varios.test"), await entrar("a@varios.test"), await entrar("b@varios.test")];

  console.log("\n== Llaves ==");
  const llave = async (cookie) => (await pedir("/api/settings/api-keys", { cookie, json: { name: "Prueba", scopes: ["read", "operate", "configure"] } })).datos?.secret;
  const [ka, kb] = [await llave(ca), await llave(cb)];
  verificar(/^vk_/.test(ka ?? "") && /^vk_/.test(kb ?? ""), "Cada negocio crea su llave");
  for (const [nombre, token, propio, ajeno] of [["A", ka, a, b], ["B", kb, b, a]]) {
    const lista = await pedir("/api/v1/contacts", { token });
    verificar(lista.status === 200 && lista.texto.includes(propio.contacto) && !lista.texto.includes(ajeno.contacto), `La llave de ${nombre} solo lista sus contactos`, lista.texto);
    verificar((await pedir(`/api/v1/contacts/${ajeno.contacto}`, { token })).status === 404, `La llave de ${nombre} no abre un contacto ajeno`);
    const cambio = await pedir(`/api/v1/contacts/${ajeno.contacto}`, { token, method: "PATCH", json: { name: "Intruso" } });
    verificar(cambio.status === 404, `La llave de ${nombre} no edita un contacto ajeno`, cambio.status);
  }
  verificar((await sql`select 1 from contact where name = 'Intruso'`).length === 0, "Ningún contacto cambió de nombre");

  console.log("\n== OAuth del MCP ==");
  const REGRESO = "http://127.0.0.1:53999/callback";
  const meta = (await pedir("/.well-known/oauth-authorization-server")).datos;
  verificar(meta?.issuer === base, "Los metadatos existen con varios negocios", JSON.stringify(meta));
  const reg = await pedir("/api/oauth/register", { json: { client_name: "App de prueba", redirect_uris: [REGRESO], token_endpoint_auth_method: "none" } });
  const clientId = reg.datos?.client_id;
  verificar(reg.status === 201 && /^vcf_/.test(clientId ?? ""), "El registro devuelve un cliente firmado", reg.texto);
  verificar((await sql`select 1 from oauth_client`).length === 0, "El registro sin sesión no guarda nada");
  const verifier = randomBytes(32).toString("base64url");
  const campos = {
    response_type: "code", client_id: clientId, redirect_uri: REGRESO, state: "st", code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), scope: "read operate configure", resource: `${base}/api/v1/mcp`,
  };
  const autorizar = async (cookie, extra = {}) => {
    const r = await pedir("/api/oauth/authorize", { cookie, form: [...Object.entries({ ...campos, ...extra, decision: "permitir" }), ["permiso", "read"], ["permiso", "operate"], ["permiso", "configure"]] });
    return { status: r.status, code: r.headers.get("location") ? new URL(r.headers.get("location")).searchParams.get("code") : null };
  };
  const pantalla = await pedir(`/oauth/authorize?${new URLSearchParams(campos)}`, { cookie: ca });
  verificar(pantalla.status === 200 && pantalla.texto.includes("App de prueba") && pantalla.texto.includes("Negocio A"), "El consentimiento nombra la app y el negocio de quien autoriza", pantalla.status);
  const falso = `${clientId.slice(0, -4)}AAAA`;
  const conFalso = await autorizar(ca, { client_id: falso });
  verificar(conFalso.status === 400 && !conFalso.code, "Un cliente con la firma alterada no autoriza", conFalso.status);
  const conOtroRegreso = await autorizar(ca, { redirect_uri: "http://127.0.0.1:53999/otro" });
  verificar(conOtroRegreso.status === 400 && !conOtroRegreso.code, "Una dirección de regreso no firmada no se acepta", conOtroRegreso.status);

  const canjear = async (cookie) => (await pedir("/api/oauth/token", { form: { grant_type: "authorization_code", client_id: clientId, code: (await autorizar(cookie)).code ?? "", redirect_uri: REGRESO, code_verifier: verifier } })).datos;
  const [ta, tb] = [await canjear(ca), await canjear(cb)];
  verificar(/^vat_/.test(ta?.access_token ?? "") && /^vat_/.test(tb?.access_token ?? ""), "La misma app se conecta a los dos negocios", JSON.stringify([ta, tb]));
  for (const [nombre, t, propio, ajeno] of [["A", ta, a, b], ["B", tb, b, a]]) {
    const lista = await pedir("/api/v1/contacts", { token: t.access_token });
    verificar(lista.texto.includes(propio.contacto) && !lista.texto.includes(ajeno.contacto), `El token de ${nombre} solo ve su negocio`, lista.texto);
    const mcp = await fetch(`${base}/api/v1/mcp`, { method: "POST", headers: { authorization: `Bearer ${t.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    verificar(mcp.status === 200 && (await mcp.text()).includes("get_agent_config"), `El MCP responde con el token de ${nombre}`, mcp.status);
  }
  const renovar = async (t) => pedir("/api/oauth/token", { form: { grant_type: "refresh_token", client_id: clientId, refresh_token: t.refresh_token } });
  const ra = await renovar(ta);
  verificar(ra.status === 200 && (await pedir("/api/v1/me", { token: ra.datos.access_token })).status === 200, "Renovar funciona sin decir el negocio", ra.texto);
  verificar((await pedir("/api/v1/me", { token: ta.access_token })).status === 401, "El token anterior se apaga al renovar");
  verificar((await pedir("/api/v1/me", { token: tb.access_token })).status === 200, "Renovar en A no toca a B");
  const appsB = await pedir("/api/settings/oauth-apps", { cookie: cb });
  const appsA = await pedir("/api/settings/oauth-apps", { cookie: ca });
  const appB = appsB.datos?.apps?.[0]?.id;
  verificar(appsA.datos?.apps?.length === 1 && appsB.datos?.apps?.length === 1 && appsA.datos.apps[0].id !== appB, "Cada negocio ve solo su app conectada", appsA.texto + appsB.texto);
  await pedir(`/api/settings/oauth-apps/${appB}`, { cookie: ca, method: "DELETE" });
  verificar((await pedir("/api/v1/me", { token: tb.access_token })).status === 200, "A no puede desconectar la app de B");

  console.log("\n== Suspensión y cuentas desactivadas ==");
  const negocio = (id, json) => pedir(`/api/platform/tenants/${id}`, { cookie: admin, method: "PATCH", json });
  verificar((await negocio(a.org, { action: "suspend", reason: "Prueba" })).status === 200, "El portal suspende A");
  verificar((await pedir("/api/v1/contacts", { token: ka })).status === 401, "La llave de A deja de servir");
  verificar((await pedir("/api/v1/me", { token: ra.datos.access_token })).status === 401, "El token de A deja de servir");
  const rs = await renovar(ra.datos);
  verificar(rs.status >= 400 && !rs.datos?.access_token, "A no renueva mientras está suspendido", rs.texto);
  verificar((await pedir("/api/v1/contacts", { token: kb })).status === 200, "B sigue funcionando");
  const activos = await fixtures.noSuspendidos();
  verificar(!activos.includes(a.org) && activos.includes(b.org), "Los barridos dejan fuera a A y no a B", activos.join());
  verificar((await negocio(a.org, { action: "reactivate" })).status === 200, "El portal reactiva A");
  verificar((await pedir("/api/v1/contacts", { token: ka })).status === 200, "La llave de A vuelve a servir");
  const usuario = (json) => pedir(`/api/platform/users/${b.usuario}/action`, { cookie: admin, json });
  const des = await usuario({ action: "disable", reason: "Prueba" });
  verificar(des.status === 200 && (await pedir("/api/v1/contacts", { token: kb })).status === 401 && (await pedir("/api/v1/me", { token: tb.access_token })).status === 401,
    "Desactivar la cuenta de B apaga su llave y su app", des.texto);

  console.log("\n== Lo que administra la plataforma ==");
  // Suspender cerró las sesiones de A: hay que volver a entrar.
  verificar((await pedir("/api/contacts", { cookie: ca })).status === 401, "Suspender cerró la sesión de A");
  const ca2 = await entrar("a@varios.test");
  for (const [ruta, method] of [["/api/settings/whatsapp/embedded/app", "PUT"], ["/api/settings/whatsapp/embedded/app", "DELETE"], ["/api/settings/team/mem_x", "PATCH"], ["/api/settings/ai", "PUT"], ["/api/settings/ai/models", "POST"]]) {
    const r = await pedir(ruta, { cookie: ca2, method, json: {} });
    verificar(r.status === 403 && r.datos?.error?.code === "gestionado_por_plataforma", `${method} ${ruta} lo administra la plataforma`, `${r.status} ${r.texto}`);
  }
  const config = (clave, valor) => pedir(`/api/platform/config/${clave}`, { cookie: admin, method: "PUT", json: { valor } });
  verificar((await config("API_V1", false)).status === 200 && (await pedir("/api/v1/me", { token: ka })).status === 404 && (await pedir("/.well-known/oauth-authorization-server")).status === 404,
    "Apagar API_V1 en el portal la quita sin reiniciar");
  verificar((await config("API_V1", true)).status === 200 && (await pedir("/api/v1/me", { token: ka })).status === 200, "Encenderla la devuelve");
  verificar((await pedir("/api/automations", { cookie: ca2 })).status === 200 && (await config("AUTOMATIZACIONES", false)).status === 200 && (await pedir("/api/automations", { cookie: ca2 })).status === 404, "Apagar AUTOMATIZACIONES en el portal la quita sin reiniciar");

  console.log(`\n${comprobaciones - fallos}/${comprobaciones} comprobaciones correctas`);
  if (fallos) process.exitCode = 1;
} finally {
  if (next && next.exitCode === null) {
    const fin = new Promise((r) => next.once("exit", r));
    next.kill();
    await fin;
  }
  await fixtures?.cerrar();
  await sql.end();
  await rm(salidaFixtures, { force: true });
}
