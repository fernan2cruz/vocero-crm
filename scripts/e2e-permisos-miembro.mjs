/**
 * Self-test E2E — qué puede cambiar un `member` y qué solo quien configura.
 * Guion: tests/e2e/us-permisos-miembro.md.
 *
 * Contra la app viva y una base LOCAL y descartable (nombre terminado en
 * `_permisos`), sin `PLATAFORMA`: el alta del equipo va por Ajustes → Equipo.
 *
 * Uso: node --env-file=<env> scripts/e2e-permisos-miembro.mjs
 * Sale con 1 si algún check falla. Las capturas van a .tmp/permisos/.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import postgres from "postgres";
import { chromium } from "playwright";

const BASE = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const url = new URL(process.env.DATABASE_URL ?? "http://sin-base");
assert(
  ["localhost", "127.0.0.1"].includes(url.hostname) && /_permisos$/.test(url.pathname),
  "Usa una base local descartable terminada en _permisos"
);
const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
const RUN = Date.now().toString(36);
const CLAVE = "password-e2e-123";
let fallas = 0;
let checks = 0;
function ok(nombre, cond, extra = "") {
  checks++;
  if (!cond) fallas++;
  console.log(cond ? `  OK  ${nombre}` : `  FALLA  ${nombre} — ${String(extra).slice(0, 300)}`);
}

const browser = await chromium.launch();
/** Una persona: su navegador y su API comparten la cookie. */
async function persona() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const api = async (ruta, method = "GET", data) => {
    const r = await ctx.request.fetch(`${BASE}${ruta}`, { method, data, headers: { origin: BASE } });
    const texto = await r.text();
    let json = null;
    try {
      json = JSON.parse(texto);
    } catch {}
    return { status: r.status(), json, texto };
  };
  return { ctx, api };
}

mkdirSync(".tmp/permisos", { recursive: true });
try {
  console.log("== Preparación ==");
  const duena = await persona();
  const correoDuena = "duena@permisos.test";
  let r = await duena.api("/api/auth/sign-up/email", "POST", { email: correoDuena, password: CLAVE, name: "Dueña" });
  if (r.status !== 200) {
    r = await duena.api("/api/auth/sign-in/email", "POST", { email: correoDuena, password: CLAVE });
  }
  ok("entra la dueña", r.status === 200, r.texto);
  const cuentas = {};
  for (const quien of ["miembro", "admin"]) {
    const email = `${quien}-${RUN}@permisos.test`;
    r = await duena.api("/api/settings/team", "POST", { name: quien, email, password: CLAVE });
    ok(`alta de ${quien}`, r.status === 201, r.texto);
    cuentas[quien] = await persona();
    r = await cuentas[quien].api("/api/auth/sign-in/email", "POST", { email, password: CLAVE });
    ok(`entra ${quien}`, r.status === 200, r.texto);
    if (quien === "admin") {
      await sql`update member set role = 'admin' where user_id = (select id from "user" where email = ${email})`;
    }
  }
  const { miembro, admin } = cuentas;

  console.log("\n== El miembro no configura ==");
  const foto = async () =>
    JSON.stringify(
      await sql`select (select count(*) from kb_entry) kb, (select count(*) from pipeline_stage) etapas,
        (select count(*) from meta_credentials) wa, (select count(*) from organization) orgs,
        (select string_agg(name || coalesce(instructions, ''), ',') from agent_profile) perfil`
    );
  const [etapa] = await sql`select id from pipeline_stage limit 1`;
  const antes = await foto();
  const prohibidas = [
    ["/api/settings/whatsapp", "PUT", { wabaId: "W", phoneNumberId: "P", token: "t" }],
    ["/api/settings/whatsapp", "DELETE"],
    ["/api/settings/whatsapp/test", "POST", {}],
    ["/api/settings/webhook", "GET"],
    ["/api/settings/webhook", "POST", {}],
    ["/api/settings/ai", "PUT", {}],
    ["/api/settings/ai", "DELETE"],
    ["/api/settings/ai/test", "POST", {}],
    ["/api/settings/ai/models", "POST", {}],
    ["/api/settings/branding", "PUT", {}],
    ["/api/settings/team", "POST", { name: "x", email: "x@permisos.test", password: CLAVE }],
    ["/api/agent/profile", "PUT", { name: "Intruso" }],
    ["/api/kb", "POST", { kind: "block", content: "intruso" }],
    ["/api/lab/runs", "POST", {}],
    ["/api/contacts/import", "POST", {}],
    ["/api/pipeline/stages", "POST", { name: "Intrusa" }],
    [`/api/pipeline/stages/${etapa.id}`, "PATCH", { name: "Intrusa" }],
    [`/api/pipeline/stages/${etapa.id}`, "DELETE"],
    ["/api/templates", "POST", {}],
    ["/api/seed/demo", "POST"],
  ];
  for (const [ruta, metodo, cuerpo] of prohibidas) {
    r = await miembro.api(ruta, metodo, cuerpo);
    ok(`${metodo} ${ruta.replace(etapa.id, ":id")} → 403`, r.status === 403, `${r.status} ${r.texto}`);
  }
  for (const [ruta, cuerpo] of [
    ["create", { name: "Otra", slug: `otra-${RUN}` }],
    ["invite-member", { email: "z@permisos.test", role: "owner" }],
  ]) {
    for (const [quien, p] of [["miembro", miembro], ["admin", admin]]) {
      r = await p.api(`/api/auth/organization/${ruta}`, "POST", cuerpo);
      ok(`${quien}: Better Auth organization/${ruta} → 404`, r.status === 404, `${r.status} ${r.texto}`);
    }
  }
  ok("nada cambió en la base", (await foto()) === antes, `${antes} → ${await foto()}`);

  console.log("\n== El miembro sigue atendiendo ==");
  for (const ruta of ["/api/conversations", "/api/contacts", "/api/kb", "/api/agent/profile", "/api/pipeline/stages"]) {
    r = await miembro.api(ruta);
    ok(`lee ${ruta}`, r.status === 200, `${r.status} ${r.texto}`);
  }
  r = await miembro.api("/api/contacts", "POST", { name: "Cliente", phone: `52155${Date.now().toString().slice(-8)}` });
  ok("da de alta un contacto", r.status === 201 || r.status === 200, `${r.status} ${r.texto}`);

  console.log("\n== Propietario y administrador sí configuran ==");
  for (const [quien, p] of [["dueña", duena], ["admin", admin]]) {
    r = await p.api("/api/kb", "POST", { kind: "block", content: `de ${quien}` });
    ok(`${quien}: agrega conocimiento`, r.status === 201 || r.status === 200, `${r.status} ${r.texto}`);
    r = await p.api("/api/settings/webhook");
    ok(`${quien}: ve el webhook`, r.status === 200 && Boolean(r.json?.verifyToken), `${r.status}`);
  }

  console.log("\n== Pantallas ==");
  const pantallas = [
    ["/agent", "Guardar comportamiento"],
    ["/contacts", "Importar"],
    ["/pipeline", "Gestionar etapas"],
    ["/lab", "Correr evaluación"],
  ];
  for (const [quien, p, espera] of [["miembro", miembro, false], ["admin", admin, true]]) {
    for (const [ruta, boton] of pantallas) {
      const page = await p.ctx.newPage();
      const errores = [];
      page.on("pageerror", (e) => errores.push(e.message));
      await page.goto(`${BASE}${ruta}`, { waitUntil: "load", timeout: 60_000 });
      const b = page.getByRole("button", { name: boton, exact: true });
      if (espera) await b.first().waitFor({ timeout: 15_000 }).catch(() => {});
      else await page.waitForTimeout(2500);
      ok(`${quien}: ${ruta} ${espera ? "enseña" : "no enseña"} «${boton}»`, (await b.count()) > 0 === espera);
      if (ruta === "/agent") {
        ok(`${quien}: aviso de solo lectura ${espera ? "ausente" : "presente"}`, (await page.locator("[data-solo-lectura]").count()) > 0 !== espera);
      }
      ok(`${quien}: ${ruta} sin errores de página`, errores.length === 0, errores.join(" | "));
      await page.screenshot({ path: `.tmp/permisos/${quien}${ruta.replace("/", "-")}.png` });
      await page.close();
    }
  }
} catch (err) {
  ok("el guion termina", false, err?.stack ?? err);
} finally {
  await browser.close();
  await sql.end();
}
console.log(`\n${checks - fallas}/${checks} checks en verde`);
process.exit(fallas ? 1 : 0);
