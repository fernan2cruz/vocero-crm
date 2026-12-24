import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { redirectRegistrable } from "./nucleo";

/**
 * Registro dinámico con varios negocios en la misma instancia.
 *
 * `POST /api/oauth/register` llega sin sesión: todavía no se sabe de qué
 * negocio es la persona que va a autorizar la app, y un cliente guardado
 * pertenece siempre a uno. Por eso no se guarda nada: el `client_id` lleva
 * dentro el nombre y las direcciones de regreso, firmados por la instancia, y
 * la copia local nace cuando alguien lo usa en la pantalla de autorizar, ya
 * con su negocio (el mismo camino que un `client_id` que es una URL).
 *
 * No es una credencial: quien lo tenga solo puede pedir una autorización, que
 * vuelve a las direcciones firmadas.
 */
export const PREFIJO_CLIENTE_FIRMADO = "vcf_";
/** Cabe en una URL de autorización de cualquier navegador. */
export const MAX_LARGO_CLIENTE_FIRMADO = 4000;

const esquema = z.object({ n: z.string().min(1).max(80), r: z.array(z.string()).min(1).max(10), t: z.number().int() });

function firma(cuerpo: string): Buffer {
  const secreto = process.env.BETTER_AUTH_SECRET;
  if (!secreto) throw new Error("Falta BETTER_AUTH_SECRET para firmar el registro OAuth");
  return createHmac("sha256", secreto).update(`oauth-cliente:v1:${cuerpo}`).digest();
}

/** El `client_id` de un registro, o null si no cabe. */
export function firmarCliente(nombre: string, redirectUris: string[], ahora = new Date()): string | null {
  const cuerpo = Buffer.from(
    JSON.stringify({ n: nombre, r: redirectUris, t: Math.floor(ahora.getTime() / 1000) })
  ).toString("base64url");
  const id = `${PREFIJO_CLIENTE_FIRMADO}${cuerpo}.${firma(cuerpo).toString("base64url")}`;
  return id.length <= MAX_LARGO_CLIENTE_FIRMADO ? id : null;
}

export function esClienteFirmado(clientId: string | null | undefined): clientId is string {
  return !!clientId && clientId.startsWith(PREFIJO_CLIENTE_FIRMADO) && clientId.length <= MAX_LARGO_CLIENTE_FIRMADO;
}

/** Lo que registró la app, solo si la firma es de esta instancia. */
export function leerClienteFirmado(clientId: string): { nombre: string; redirectUris: string[] } | null {
  if (!esClienteFirmado(clientId)) return null;
  const [cuerpo, dada, ...resto] = clientId.slice(PREFIJO_CLIENTE_FIRMADO.length).split(".");
  if (!cuerpo || !dada || resto.length > 0) return null;
  const esperada = firma(cuerpo);
  const recibida = Buffer.from(dada, "base64url");
  if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) return null;
  try {
    const p = esquema.safeParse(JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf8")));
    if (!p.success || p.data.r.some((u) => !redirectRegistrable(u))) return null;
    return { nombre: p.data.n, redirectUris: p.data.r };
  } catch {
    return null;
  }
}
