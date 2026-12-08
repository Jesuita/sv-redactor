/**
 * Opiniones de los lectores (REDACTIA_WORK_PLAN.md, etapa 6), como en Brykko: ♥, "¿Te sirvió?" y comentarios. Los
 * comentarios salen en la página recién cuando alguien de la redacción los aprueba. Al lector no se lo guarda: solo un
 * código hecho con su dirección IP, su navegador y el secreto del servidor, que no se puede volver atrás.
 */
import { createHash } from "node:crypto";

export const REACTIONS = ["like", "yes", "no"];
export const MAX_COMMENTS_PER_10_MIN = 3;

/** La dirección del lector (en Vercel, la primera de x-forwarded-for). */
export const clientIp = (req) => String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();

/**
 * El lector, anonimizado. Desde la web de una publicación (API con clave) el pedido llega de su servidor: se usa el
 * código de lector que manda la web en X-Reader-Id (si no lo manda, todos sus lectores cuentan como uno).
 */
export function visitorHash(req, secret, { fromSite = false } = {}) {
  const reader = String(req.headers["x-reader-id"] || "").trim().slice(0, 100);
  const who = fromSite ? `site|${reader}` : `${clientIp(req)}|${req.headers["user-agent"] || ""}`;
  return createHash("sha256").update(`${secret}|${who}`).digest("base64url").slice(0, 32);
}

const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Un comentario que llega de la página: { name, text } o { error }. `website` es una trampa para robots. */
export function cleanComment(input = {}) {
  if (String(input.website || "").trim()) return { error: "spam" };
  const name = line(input.name, 60);
  const text = String(input.text ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2000);
  if (!name) return { error: "Poné tu nombre." };
  if (text.length < 3) return { error: "Escribí tu comentario." };
  // Los links en comentarios casi siempre son publicidad.
  if ((text.match(/https?:\/\//g) || []).length > 1) return { error: "Un comentario puede tener un link como mucho." };
  return { name, text };
}
