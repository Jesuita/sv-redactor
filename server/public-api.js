/**
 * La API para los sitios (REDACTIA_WORK_PLAN.md, etapa 3b): cada publicación crea sus claves en Configuración y su web
 * pide las notas publicadas para mostrarlas con su diseño, como va a hacer brykko.com/blog en la etapa 7.
 *
 * Solo devuelve lo publicado (lo mismo que ya se ve en /s/…): la clave dice de qué publicación son las notas y permite
 * cortarle el acceso a un sitio sin tocar a los demás. En la base se guarda solo el hash de la clave.
 */
import { randomBytes } from "node:crypto";
import { hashToken } from "./auth.js";
import { bodyHtml, sectionColor, sourcesHtml, updatedDate } from "../public/article-view.js";
import { slugify } from "./publications.js";
import { articlePath, photoUrl } from "./site.js";
import { shareImagePath } from "./share-image.js";
import { words } from "./desk.js";

export const MAX_API_KEYS = 10;
const KEY_PATTERN = /^rx_[A-Za-z0-9_-]{30,60}$/;

/** Una clave nueva: la clave entera (se muestra una sola vez), el comienzo (para reconocerla) y su hash. */
export function newApiKey() {
  const key = `rx_${randomBytes(24).toString("base64url")}`;
  return { key, prefix: key.slice(0, 9), hash: hashToken(key) };
}

/** La clave del pedido: "Authorization: Bearer rx_…" o "X-Api-Key: rx_…". Nunca en la dirección (queda en los logs). */
export function readApiKey(req) {
  const bearer = String(req.headers.authorization || "").match(/^Bearer\s+(\S+)$/i)?.[1];
  const key = bearer || String(req.headers["x-api-key"] || "").trim();
  return KEY_PATTERN.test(key) ? key : null;
}

export const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, x-api-key, content-type, x-reader-id",
  "access-control-max-age": "86400",
};

const absolute = (origin, path) => (path ? origin + path : null);

export function apiPhoto(photo, origin) {
  return {
    url: origin + photoUrl(photo.fileId),
    caption: photo.caption || "",
    credit: photo.credit || "",
    creditUrl: photo.creditUrl || "",
    illustrative: Boolean(photo.illustrative),
    afterParagraph: Number(photo.after) > 0 ? Number(photo.after) : null,
  };
}

export const apiSection = (pub, name) => (name ? { name, slug: slugify(name), color: sectionColor(pub, name) } : null);

/** Una nota en una lista: lo justo para una tarjeta. */
export function apiCard(article, { pub, origin }) {
  const cover = article.photos?.[0];
  return {
    id: article.id,
    // La dirección fija (la del sitio: /blog/{slug}); las notas sin publicar todavía no la tienen.
    slug: article.slug || articlePath(pub, article).split("/").pop(),
    url: origin + articlePath(pub, article),
    section: apiSection(pub, article.section),
    kicker: article.kicker || "",
    title: article.title,
    summary: article.summary || "",
    cover: cover ? apiPhoto(cover, origin) : null,
    publishedAt: article.publishedAt,
  };
}

/**
 * Una nota completa. `body` es el texto (párrafos separados por una línea en blanco, "## " para subtítulos, **negrita**)
 * y `html` el cuerpo armado como en la página pública: las fotos en su lugar, la frase destacada y el ■ final (con las
 * clases de /article.css, que el sitio puede usar o reemplazar). "Leé también" y las relacionadas van aparte, para que
 * el sitio arme los links con sus direcciones.
 */
export function apiArticle(article, { pub, origin, extras = null }) {
  const [cover, ...rest] = article.photos || [];
  const toPhotoUrl = (id) => origin + photoUrl(id);
  return {
    ...apiCard(article, { pub, origin }),
    format: article.format,
    highlight: article.highlight || "",
    body: article.body,
    html: bodyHtml(article.body, { photos: rest, photoUrl: toPhotoUrl, highlight: article.highlight, endMark: true }) + sourcesHtml(article.sources),
    words: words(article.body),
    photos: (article.photos || []).map((photo) => apiPhoto(photo, origin)),
    cover: cover ? apiPhoto(cover, origin) : null,
    shareImage: absolute(origin, shareImagePath(article)),
    author: article.author || "",
    updatedAt: updatedDate(article) || null,
    sources: (article.sources || []).filter((source) => /^https?:\/\//.test(source?.url || "")).map((source) => ({ title: source.title || "", url: source.url })),
    ...(extras
      ? {
          readAlso: extras.readAlso ? apiCard(extras.readAlso, { pub, origin }) : null,
          related: { title: extras.relatedTitle, items: extras.related.map((item) => apiCard(item, { pub, origin })) },
        }
      : {}),
  };
}

export function apiPublication(pub, origin) {
  return {
    name: pub.name,
    slug: pub.slug,
    domain: pub.domain || "",
    language: pub.language,
    zone: pub.zone || "",
    url: `${origin}/s/${pub.slug}`,
    sections: pub.sections.map((section) => apiSection(pub, section.name)),
  };
}
