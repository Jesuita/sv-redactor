/**
 * La página pública de cada publicación (REDACTIA_WORK_PLAN.md, etapa 3): /s/{publicación} con las notas publicadas,
 * filtro por sección, buscador y páginas; /s/{publicación}/{id}-{título} con la nota. HTML armado en el servidor con
 * el mismo diseño que la vista previa (public/article-view.js).
 *
 * Por ahora con "noindex": Google no la muestra, para que no compita con el sitio que la publicación ya tiene. Se saca
 * cuando la publicación decida usarla como su web.
 */
import * as db from "./db.js";
import { articleHtml, cardHtml, escapeHtml as esc, opinionsHtml, updatedDate } from "../public/article-view.js";
import { slugify } from "./publications.js";
import { publicOrigin } from "./origin.js";
import { SHARE_HEIGHT, SHARE_WIDTH, shareImagePath } from "./share-image.js";

const PER_PAGE = 12;

export const photoUrl = (fileId) => `/api/public/files/${fileId}`;
export const articlePath = (pub, article) => `/s/${pub.slug}/${article.id}-${slugify(article.title).slice(0, 70) || "nota"}`;

function page(res, status, { title, description = "", body, pub = null, head = "", scripts = "" }) {
  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>${esc(title)}</title>
  ${description ? `<meta name="description" content="${esc(description)}">` : ""}
  <meta property="og:title" content="${esc(title)}">
  ${description ? `<meta property="og:description" content="${esc(description)}">` : ""}
  ${pub ? `<meta property="og:site_name" content="${esc(pub.name)}">` : ""}
  <meta property="og:locale" content="es_AR">
  ${head}
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/article.css">
</head>
<body class="rx-site">
  ${
    pub
      ? `<header class="rx-masthead"><a href="/s/${esc(pub.slug)}"><span class="rx-name">${esc(pub.name)}</span></a>${pub.zone ? `<span class="rx-zone">${esc(pub.zone)}</span>` : ""}</header>`
      : ""
  }
  ${body}
  <footer class="rx-footer">${pub ? `${esc(pub.name)} · ` : ""}Hecho con <a href="/">RedactIA</a></footer>
  ${scripts}
</body>
</html>`;
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=60", "x-robots-tag": "noindex, nofollow" });
  res.end(html);
}

/** La caja para suscribirse al boletín (public/newsletter.js la hace andar). */
export function newsletterBoxHtml(pub) {
  return `<section class="rx-newsletter" id="boletin" data-publication="${esc(pub.slug)}">
    <h2>El boletín de ${esc(pub.name)}</h2>
    <p>Las notas nuevas${pub.zone ? ` de ${esc(pub.zone)}` : ""} en tu email. Sin publicidad, y te das de baja con un clic.</p>
    <form class="rx-newsletter-form">
      <input type="email" name="email" required placeholder="Tu email" aria-label="Tu email" autocomplete="email">
      <input name="website" class="rx-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      <button type="submit">Suscribirme</button>
    </form>
    <p class="rx-newsletter-msg" role="status" hidden></p>
  </section>`;
}

function notFound(res, pub = null) {
  page(res, 404, { title: "No encontramos esa página", pub, body: `<main class="rx-main"><p class="rx-empty">No encontramos esa página.${pub ? ` <a href="/s/${esc(pub.slug)}">Ver las últimas notas</a>.` : ""}</p></main>` });
}

const listHref = (pub, { section = "", q = "", pageNumber = 1 } = {}) => {
  const params = new URLSearchParams();
  if (section) params.set("seccion", section);
  if (q) params.set("q", q);
  if (pageNumber > 1) params.set("pagina", String(pageNumber));
  const query = params.toString();
  return `/s/${pub.slug}${query ? `?${query}` : ""}`;
};

async function renderList(res, pub, url) {
  const section = pub.sections.some((item) => item.name === url.searchParams.get("seccion")) ? url.searchParams.get("seccion") : "";
  const q = String(url.searchParams.get("q") || "").trim().slice(0, 100);
  const pageNumber = Math.max(1, Math.min(500, Number(url.searchParams.get("pagina")) || 1));
  const { items, total } = await db.searchArticles(pub.id, { status: "published", section, q, limit: PER_PAGE, offset: (pageNumber - 1) * PER_PAGE });
  const nav = [`<a href="${esc(listHref(pub, { q }))}"${section ? "" : ' aria-current="page"'}>Todas</a>`, ...pub.sections.map((item) => `<a href="${esc(listHref(pub, { section: item.name, q }))}"${item.name === section ? ' aria-current="page"' : ""}>${esc(item.name)}</a>`)].join("");
  const pages = Math.ceil(total / PER_PAGE);
  const results = q || section ? `<p class="rx-results">${total} ${total === 1 ? "nota" : "notas"}${q ? ` con «${esc(q)}»` : ""}${section ? ` en ${esc(section)}` : ""}</p>` : "";
  const body = `
  <nav class="rx-nav" aria-label="Secciones">${nav}</nav>
  <main class="rx-main">
    <form class="rx-search" action="/s/${esc(pub.slug)}" method="get" role="search">
      ${section ? `<input type="hidden" name="seccion" value="${esc(section)}">` : ""}
      <input type="search" name="q" value="${esc(q)}" placeholder="Buscar en ${esc(pub.name)}" aria-label="Buscar">
      <button type="submit">Buscar</button>
    </form>
    ${results}
    ${
      items.length
        ? `<div class="rx-grid">${items.map((article) => cardHtml(article, { pub, href: articlePath(pub, article), photoUrl })).join("")}</div>`
        : `<p class="rx-empty">${q || section ? "No hay notas con esa búsqueda." : "Todavía no hay notas publicadas."}</p>`
    }
    ${newsletterBoxHtml(pub)}
    ${
      pages > 1
        ? `<nav class="rx-pages" aria-label="Páginas">${pageNumber > 1 ? `<a href="${esc(listHref(pub, { section, q, pageNumber: pageNumber - 1 }))}">← Más nuevas</a>` : ""}<span>Página ${pageNumber} de ${pages}</span>${pageNumber < pages ? `<a href="${esc(listHref(pub, { section, q, pageNumber: pageNumber + 1 }))}">Más viejas →</a>` : ""}</nav>`
        : ""
    }
  </main>`;
  page(res, 200, { title: section ? `${section} · ${pub.name}` : pub.name, description: pub.audience || "", body, pub, scripts: `<script src="/newsletter.js" defer></script>` });
}

/** Las etiquetas para que WhatsApp, Facebook, LinkedIn y X muestren la nota con su foto al compartir el link. */
export function articleMeta(article, { pub, origin }) {
  const url = origin + articlePath(pub, article);
  const image = shareImagePath(article);
  const updated = updatedDate(article);
  return [
    `<meta property="og:type" content="article">`,
    `<meta property="og:url" content="${esc(url)}">`,
    image ? `<meta property="og:image" content="${esc(origin + image)}">` : "",
    image ? `<meta property="og:image:width" content="${SHARE_WIDTH}"><meta property="og:image:height" content="${SHARE_HEIGHT}">` : "",
    image && article.photos[0].caption ? `<meta property="og:image:alt" content="${esc(article.photos[0].caption)}">` : "",
    `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
    article.publishedAt ? `<meta property="article:published_time" content="${esc(new Date(article.publishedAt).toISOString())}">` : "",
    updated ? `<meta property="article:modified_time" content="${esc(new Date(updated).toISOString())}">` : "",
    article.section ? `<meta property="article:section" content="${esc(article.section)}">` : "",
  ]
    .filter(Boolean)
    .join("\n  ");
}

async function renderArticlePage(req, res, pub, id) {
  const article = await db.findPublishedArticle(pub.id, id);
  if (!article) return notFound(res, pub);
  const origin = publicOrigin(req);
  const [extras, opinions] = await Promise.all([db.articleExtras(pub.id, article), db.articleOpinions(article.id)]);
  const body = `<main class="rx-main">
    <a class="rx-back" href="/s/${esc(pub.slug)}">← ${esc(pub.name)}</a>
    ${articleHtml(article, {
      pub,
      photoUrl,
      sectionHref: (name) => listHref(pub, { section: name }),
      articleHref: (item) => articlePath(pub, item),
      extras,
      share: { url: origin + articlePath(pub, article), title: article.title },
      opinions: opinionsHtml(article, opinions),
    })}
    ${newsletterBoxHtml(pub)}
  </main>`;
  page(res, 200, {
    title: `${article.title} · ${pub.name}`,
    description: article.summary,
    body,
    pub,
    head: articleMeta(article, { pub, origin }),
    scripts: `<script src="/share.js" defer></script>\n  <script src="/opinions.js" defer></script>\n  <script src="/newsletter.js" defer></script>`,
  });
}

/** Atiende /s/…; devuelve false si la dirección no es de acá. */
export async function handleSite(req, res, url) {
  const match = url.pathname.match(/^\/s\/([a-z0-9-]{1,60})(?:\/([0-9a-f-]{36})(?:-[a-z0-9-]*)?)?\/?$/);
  if (!url.pathname.startsWith("/s/")) return false;
  if (!match) {
    notFound(res);
    return true;
  }
  const pub = await db.findPublicationBySlug(match[1]);
  if (!pub) notFound(res);
  else if (match[2]) await renderArticlePage(req, res, pub, match[2]);
  else await renderList(res, pub, url);
  return true;
}
