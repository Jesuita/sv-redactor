/**
 * Leer los links del material (REDACTIA_WORK_PLAN.md, etapa 1): título y texto de la página, para que la IA escriba
 * con lo que dice y el redactor vea qué se leyó.
 *
 * Seguridad: solo http y https, y nunca direcciones internas (la propia máquina, la red privada, la nube del
 * servidor), revisadas en cada redirección. Tiempo y tamaño con tope.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_BYTES = 3_000_000;
const MAX_TEXT = 20_000;
const TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 3;

/** ¿Es una dirección a la que no se puede ir? (internas, reservadas, de la nube). */
export function privateAddress(address) {
  const ip = String(address || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (isIP(ip) === 6) {
    if (ip === "::" || ip === "::1") return true;
    const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return privateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(ip);
  }
  return true;
}

export function cleanUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

/** Los links de un texto o una lista, sin repetir. Máximo 5. */
export function cleanLinks(list) {
  const items = Array.isArray(list) ? list : String(list || "").split(/\s+/);
  return [...new Set(items.map(cleanUrl).filter(Boolean))].slice(0, 5);
}

async function assertPublic(url, lookup) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new Error("es una dirección interna");
  const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some((item) => privateAddress(item.address))) throw new Error("es una dirección interna");
}

const decode = (text) =>
  text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));

const meta = (html, name) => {
  const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, "i"))?.[0] || "";
  return decode(tag.match(/content=["']([^"']*)["']/i)?.[1] || "").trim();
};

/** Título, descripción y texto principal de una página HTML. */
export function pageText(html) {
  const source = String(html || "");
  const title = meta(source, "og:title") || decode(source.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "").replace(/\s+/g, " ").trim();
  const description = meta(source, "og:description") || meta(source, "description");
  const stripped = source.replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  const main = stripped.match(/<article\b[\s\S]*?<\/article>/i)?.[0] || stripped.match(/<main\b[\s\S]*?<\/main>/i)?.[0] || stripped.match(/<body\b[\s\S]*<\/body>/i)?.[0] || stripped;
  const text = decode(
    main
      .replace(/<\/(p|div|h[1-6]|li|br|tr|blockquote|section)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 1)
    .join("\n")
    .slice(0, MAX_TEXT);
  return { title: title.slice(0, 300), text: [description, text].filter(Boolean).join("\n\n").slice(0, MAX_TEXT) };
}

/** Lee un link: { url, title, text } o { url, error } (nunca tira: el material se guarda igual). */
export async function readLink(value, { fetchImpl = fetch, lookup = dnsLookup } = {}) {
  let url;
  try {
    url = new URL(cleanUrl(value));
  } catch {
    return { url: String(value || ""), error: "no es un link válido" };
  }
  const original = url.toString();
  try {
    let response;
    for (let hop = 0; ; hop += 1) {
      await assertPublic(url, lookup);
      response = await fetchImpl(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "user-agent": "Mozilla/5.0 (compatible; RedactIA/0.1)", accept: "text/html,application/xhtml+xml" },
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      if (hop >= MAX_REDIRECTS) throw new Error("redirige demasiadas veces");
      const next = cleanUrl(new URL(response.headers.get("location") || "", url).toString());
      if (!next) throw new Error("redirige a una dirección no válida");
      url = new URL(next);
    }
    if (!response.ok) throw new Error(`la página respondió ${response.status}`);
    const type = String(response.headers.get("content-type") || "");
    if (/application\/pdf/i.test(type)) throw new Error("es un PDF: descargalo y subilo como archivo");
    if (!/html|text\/plain/i.test(type)) throw new Error("no es una página de texto");
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.length;
      chunks.push(chunk);
      if (size > MAX_BYTES) {
        await reader.cancel();
        break;
      }
    }
    const body = Buffer.concat(chunks).toString("utf8");
    const page = /html/i.test(type) ? pageText(body) : { title: "", text: body.slice(0, MAX_TEXT) };
    if (!page.text) throw new Error("la página no tiene texto para leer");
    return { url: original, title: page.title, text: page.text };
  } catch (error) {
    const message = error?.name === "TimeoutError" ? "tardó demasiado en responder" : /ENOTFOUND|EAI_AGAIN/.test(error?.code || error?.message || "") ? "no existe esa dirección" : error?.message || "no se pudo leer";
    return { url: original, error: message };
  }
}
