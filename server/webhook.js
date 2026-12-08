/**
 * El aviso al sitio de una publicación (por ejemplo, el blog de Brykko): cuando una nota publicada cambia (se publica,
 * se edita, se despublica), RedactIA le manda al sitio un POST corto y firmado, y el sitio trae la nota con su clave de
 * la API. El aviso no trae la nota: solo dice que algo cambió, así que un aviso falso a lo sumo hace que el sitio
 * pregunte de más.
 *
 * El sitio registra su dirección con POST /api/v1/webhook (con la clave de la API) y recibe el secreto con el que se
 * firman los avisos: encabezado X-RedactIA-Signature: sha256={HMAC-SHA256 del cuerpo con el secreto, en hex}.
 */
import { createHmac, randomBytes } from "node:crypto";

export const WEBHOOK_TIMEOUT_MS = 4000;

/** La dirección del aviso: https, o http solo en la compu propia (localhost) para probar. Vacío si no sirve. */
export function cleanWebhookUrl(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    return "";
  }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return "";
  if (url.username || url.password || String(value).length > 500) return "";
  url.hash = "";
  return url.toString();
}

export const newWebhookSecret = () => `whs_${randomBytes(24).toString("base64url")}`;

export const signWebhook = (secret, body) => `sha256=${createHmac("sha256", String(secret)).update(String(body)).digest("hex")}`;

/**
 * Manda el aviso y espera a lo sumo `timeoutMs`: si el sitio tarda o no responde, la nota igual queda publicada acá (el
 * sitio la trae en su próxima pasada). Nunca tira error; devuelve { ok, status } o { ok: false, error }.
 */
export async function sendWebhook({ url, secret, payload, fetchImpl = fetch, timeoutMs = WEBHOOK_TIMEOUT_MS }) {
  if (!url || !secret) return { ok: false, error: "sin aviso" };
  const body = JSON.stringify({ ...payload, at: new Date().toISOString() });
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-redactia-signature": signWebhook(secret, body), "user-agent": "RedactIA" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, error: error.name === "TimeoutError" ? "tardó demasiado" : error.message };
  }
}
