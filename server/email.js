/**
 * Mandar emails (REDACTIA_WORK_PLAN.md, etapa 6): por Resend, con RESEND_API_KEY y EMAIL_FROM (una dirección de un
 * dominio verificado en Resend, por ejemplo boletin@redactia.com.ar). Cada publicación sale con su nombre como
 * remitente y su dirección para las respuestas.
 *
 * En las pruebas locales (EMAIL_TEST_OUTBOX, sin Vercel ni clave), los emails se guardan como archivos JSON en esa
 * carpeta en lugar de mandarse.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export const emailOutbox = (env = process.env) => (env.EMAIL_TEST_OUTBOX && !env.VERCEL && !env.RESEND_API_KEY ? env.EMAIL_TEST_OUTBOX : "");

/** ¿Se pueden mandar emails? Hace falta la clave y el remitente (o la carpeta de prueba). */
export const emailReady = (env = process.env) => Boolean((env.RESEND_API_KEY && env.EMAIL_FROM) || emailOutbox(env));

/** Lo que falta para mandar, en castellano (o "" si está todo). */
export function emailMissing(env = process.env) {
  if (emailReady(env)) return "";
  const missing = [!env.RESEND_API_KEY ? "RESEND_API_KEY" : "", !env.EMAIL_FROM ? "EMAIL_FROM" : ""].filter(Boolean).join(" y ");
  return `Para mandar emails falta ${missing} en el servidor (una cuenta de Resend con un dominio verificado).`;
}

const fromAddress = (env) => String(env.EMAIL_FROM || "boletin@redactia.test").replace(/^.*<([^>]+)>.*$/, "$1").trim();

/** El remitente: "Nombre de la publicación <boletin@…>", sin caracteres que rompan el encabezado. */
export const senderFor = (name, env = process.env) => `"${String(name || "RedactIA").replace(/["<>\r\n]/g, "").slice(0, 70)}" <${fromAddress(env)}>`;

/**
 * Manda un email: { to, subject, html, text, headers, fromName, replyTo }. Devuelve { ok, id } o { ok: false, error }.
 */
export async function sendEmail(message, { env = process.env, fetchImpl = fetch } = {}) {
  const outbox = emailOutbox(env);
  const payload = {
    from: senderFor(message.fromName, env),
    to: [message.to],
    subject: message.subject,
    html: message.html,
    text: message.text,
    ...(message.replyTo ? { reply_to: message.replyTo } : {}),
    ...(message.headers ? { headers: message.headers } : {}),
  };
  if (outbox) {
    await mkdir(outbox, { recursive: true });
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await writeFile(path.join(outbox, `${id}.json`), JSON.stringify(payload, null, 2));
    return { ok: true, id };
  }
  if (!emailReady(env)) return { ok: false, error: emailMissing(env) };
  try {
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: String(data.message || data.error || `Resend respondió ${response.status}`).slice(0, 200) };
    return { ok: true, id: data.id };
  } catch (error) {
    return { ok: false, error: String(error.message || error).slice(0, 200) };
  }
}
