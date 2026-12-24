import { apiError } from "@/lib/api";
import { configSync } from "@/server/platform/config/cache";
import { isChannelEnabled } from "@/server/channels/enabled";
import { registerWebhookForNumber } from "@/server/whatsapp/connect";
import { getCredentialsByOrg } from "@/server/whatsapp/credentials";
import { webhookUrl, webhookVerifyToken } from "@/server/whatsapp/webhook-url";
import { withConfigAuth } from "@/lib/api-config";
import { plataformaEnabled } from "@/server/platform/flag";
import { esSuperadmin } from "@/server/platform/admins";

export const dynamic = "force-dynamic";

/**
 * Datos del webhook (FR-043). El de WhatsApp lo registra el CRM al guardar la
 * conexión; la URL y el verify token siguen a la vista para el backend de una
 * agencia o para pegarlos a mano si el registro automático falla.
 *
 * Los canales opcionales comparten el segmento secreto y el verify token, pero
 * cada uno tiene su ruta: Meta configura el webhook de Messenger y el de
 * Instagram por separado (productos distintos de la misma app), así que aquí
 * viajan las tres URLs y la pantalla de cada canal enseña la suya. Las de un
 * canal apagado van en null: no existen en esta instancia (ADR-001).
 */
// fork: F1-03 — la URL lleva el segmento secreto y el verify token permite
// firmar como Meta cuando no hay META_APP_SECRET: solo quien configura los ve.
// Las pantallas ya toleran el 403 (`r.ok ? r.json() : null`).
export const GET = withConfigAuth(async (session) => {
  if (plataformaEnabled() && !(await esSuperadmin(session.userId))) {
    return Response.json({ gestionado: true });
  }
  const url = webhookUrl("wa");
  return Response.json({
    url,
    instagramUrl: isChannelEnabled("instagram") ? webhookUrl("ig") : null,
    messengerUrl: isChannelEnabled("messenger") ? webhookUrl("messenger") : null,
    // 022: la URL que se da de alta en Zernio para los mensajes de TikTok.
    tiktokUrl: isChannelEnabled("tiktok") ? webhookUrl("tiktok") : null,
    verifyToken: webhookVerifyToken(),
    isHttps: url.startsWith("https://"),
    signatureLayer: Boolean(configSync("META_APP_SECRET")),
  });
});

/**
 * Registrar el webhook en Meta con la conexión YA guardada.
 *
 * Guardar ya lo hace; esto es para las conexiones anteriores a ese cambio y
 * para reintentar si Meta falló, sin volver a pegar el token.
 *
 * 035 — Con `{"recuperar": true}`, «Recuperar el webhook»: aunque la WABA
 * enrute a un override ajeno (quien venía con Nea 1.x delante del CRM), el
 * del número queda apuntando aquí. Quien recibía por el override deja de
 * recibir: solo quien administra.
 */
export const POST = withConfigAuth(async (session, req: Request) => {
  let recuperar = false;
  try {
    const cuerpo = (await req.json()) as { recuperar?: unknown } | null;
    recuperar = cuerpo?.recuperar === true;
  } catch {
    // Sin cuerpo: el registro de siempre.
  }
  const creds = await getCredentialsByOrg(session.organizationId);
  if (!creds) {
    return apiError(
      409,
      "sin_conexion",
      "Primero guarda la conexión de WhatsApp."
    );
  }

  const resultado = await registerWebhookForNumber({
    wabaId: creds.wabaId,
    phoneNumberId: creds.phoneNumberId,
    token: creds.token,
    webhookUrl: webhookUrl("wa"),
    verifyToken: webhookVerifyToken(),
    forzar: recuperar,
    messagingAccountId: creds.messagingAccountId,
  });
  if (!resultado.ok) {
    const status = resultado.code === "meta_unavailable" ? 503 : 422;
    return apiError(status, resultado.code, resultado.message);
  }
  return Response.json(resultado);
});
