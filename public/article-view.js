/**
 * La nota armada como en un diario. El mismo archivo lo usan la vista previa del panel, la página pública
 * (server/site.js) y la API para los sitios (server/public-api.js), así lo que se ve al revisar es lo que se publica.
 * Sin DOM: devuelve HTML (todo escapado). Los estilos están en public/article.css.
 */

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));

const inline = (text) => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

export const sectionColor = (pub, name) => pub?.sections?.find((section) => section.name === name)?.color || "#57606a";

const TIME_ZONE = "America/Argentina/Buenos_Aires";

export function longDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE });
}

const DAY = 24 * 60 * 60 * 1000;

/** "Actualizada el …" solo si el texto se cambió un día o más después de publicarla (como en Brykko). */
export function updatedDate(article) {
  if (!article?.publishedAt || !article?.editedAt) return "";
  return new Date(article.editedAt) - new Date(article.publishedAt) >= DAY ? article.editedAt : "";
}

/** El crédito de la foto: "Imagen ilustrativa · Foto: Ana en Pixabay" (con link solo si es https). */
export function creditHtml(photo) {
  const credit = photo.credit
    ? /^https:\/\//.test(photo.creditUrl || "")
      ? `Foto: <a href="${escapeHtml(photo.creditUrl)}" target="_blank" rel="nofollow noopener">${escapeHtml(photo.credit)}</a>`
      : `Foto: ${escapeHtml(photo.credit)}`
    : "";
  const parts = [photo.illustrative ? "Imagen ilustrativa" : "", credit].filter(Boolean);
  return parts.length ? `<span class="rx-credit">${parts.join(" · ")}</span>` : "";
}

const figure = (photo, photoUrl, className = "") => {
  const caption = [photo.caption ? escapeHtml(photo.caption) : "", creditHtml(photo)].filter(Boolean).join(" ");
  return `<figure class="rx-figure ${className}"><img src="${escapeHtml(photoUrl(photo.fileId))}" alt="${escapeHtml(photo.caption || "")}" loading="lazy">${caption ? `<figcaption>${caption}</figcaption>` : ""}</figure>`;
};

const highlightHtml = (text) => `<blockquote class="rx-highlight"><p>${escapeHtml(text)}</p></blockquote>`;

const readAlsoHtml = (item, href) =>
  `<aside class="rx-readalso" aria-label="Leé también"><span class="rx-readalso-label">Leé también</span><a href="${escapeHtml(href(item))}">${escapeHtml(item.title)}</a></aside>`;

/**
 * Dónde van los agregados en un cuerpo de `count` párrafos con subtítulos después de los párrafos `headingsAfter`:
 * "Leé también" antes del segundo subtítulo (o después del 3.er párrafo si la nota es larga y no tiene dos), y la
 * frase destacada en la mitad, sin pegarse a "Leé también". 0 = no va.
 */
export function extrasPlacement(count, headingsAfter = []) {
  let readAlso = 0;
  if (headingsAfter.length >= 2 && headingsAfter[1] >= 2) readAlso = headingsAfter[1];
  else if (count >= 5) readAlso = 3;
  let highlight = count >= 2 ? Math.max(1, Math.ceil(count / 2)) : 0;
  if (highlight && highlight === readAlso) highlight = highlight + 1 < count ? highlight + 1 : highlight - 1;
  return { readAlso, highlight: highlight >= 1 ? highlight : 0 };
}

/**
 * El cuerpo: párrafos separados por una línea en blanco, "## " para subtítulos, **negrita**. Las fotos que no son la
 * portada van después del párrafo que dice su `after` (1 = el primero); las que no lo dicen, repartidas (después del
 * 2.º párrafo, del 4.º…, donde no haya otra). Si el cuerpo quedó más corto, las que sobran van al final.
 * Opcionales: `highlight` (la frase destacada), `readAlso` + `articleHref` ("Leé también") y `endMark` (el ■ final).
 */
export function bodyHtml(body, { photos = [], photoUrl = () => "", highlight = "", readAlso = null, articleHref = null, endMark = false } = {}) {
  const blocks = String(body || "").split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  const count = blocks.filter((block) => !block.startsWith("## ")).length;
  const headingsAfter = [];
  let seen = 0;
  for (const block of blocks) {
    if (block.startsWith("## ")) headingsAfter.push(seen);
    else seen += 1;
  }
  const spots = extrasPlacement(count, headingsAfter);
  const placed = photos.filter((photo) => Number(photo.after) > 0);
  const loose = photos.filter((photo) => !(Number(photo.after) > 0));
  let paragraphs = 0;
  let lastParagraph = -1;
  const out = [];
  for (const block of blocks) {
    if (block.startsWith("## ")) {
      out.push(`<h2>${inline(block.slice(3))}</h2>`);
      continue;
    }
    const lines = block.split("\n").map((row) => row.trim());
    // Una lista: todas las líneas empiezan con "- " (o "• ").
    out.push(lines.every((row) => /^[-•] /.test(row)) ? `<ul>${lines.map((row) => `<li>${inline(row.slice(2))}</li>`).join("")}</ul>` : `<p>${inline(block).replace(/\n/g, "<br>")}</p>`);
    lastParagraph = out.length - 1;
    paragraphs += 1;
    const here = placed.filter((photo) => Number(photo.after) === paragraphs);
    if (here.length) out.push(...here.map((photo) => figure(photo, photoUrl)));
    else if (paragraphs % 2 === 0 && loose.length) out.push(figure(loose.shift(), photoUrl));
    if (highlight && paragraphs === spots.highlight) out.push(highlightHtml(highlight));
    if (readAlso && articleHref && paragraphs === spots.readAlso) out.push(readAlsoHtml(readAlso, articleHref));
  }
  if (endMark && lastParagraph >= 0 && out[lastParagraph].endsWith("</p>")) out[lastParagraph] = out[lastParagraph].replace(/<\/p>$/, '<span class="rx-end" aria-hidden="true">■</span></p>');
  out.push(...placed.filter((photo) => Number(photo.after) > paragraphs).map((photo) => figure(photo, photoUrl)), ...loose.map((photo) => figure(photo, photoUrl)));
  return out.join("\n");
}

const isWebUrl = (url) => /^https?:\/\//i.test(String(url || ""));

/** Las fuentes de la web que usó la nota. */
export function sourcesHtml(sources = []) {
  const items = (sources || []).filter((source) => isWebUrl(source?.url));
  if (!items.length) return "";
  return `<section class="rx-sources"><h2>Fuentes</h2><ul>${items
    .map((source) => `<li><a href="${escapeHtml(source.url)}" target="_blank" rel="nofollow noopener noreferrer">${escapeHtml(source.title || source.url)}</a></li>`)
    .join("")}</ul></section>`;
}

/** Los links para compartir una nota publicada. */
export function shareLinks(url, title) {
  const u = encodeURIComponent(url);
  return {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${u}`,
    x: `https://twitter.com/intent/tweet?url=${u}&text=${encodeURIComponent(title)}`,
  };
}

/**
 * Los botones para compartir (WhatsApp, Facebook, LinkedIn, X y copiar el link). En el celular, public/share.js los
 * cambia por el menú de compartir del teléfono.
 */
export function shareHtml({ url, title }) {
  const links = shareLinks(url, title);
  const link = (key, label) => `<a class="rx-share-${key}" href="${escapeHtml(links[key])}" target="_blank" rel="noopener">${label}</a>`;
  return `<div class="rx-share" data-url="${escapeHtml(url)}" data-title="${escapeHtml(title)}">
      <span class="rx-share-label">Compartir</span>
      <button type="button" class="rx-share-native" hidden>Compartir la nota</button>
      <span class="rx-share-links">${link("whatsapp", "WhatsApp")}${link("facebook", "Facebook")}${link("linkedin", "LinkedIn")}${link("x", "X")}<button type="button" class="rx-share-copy">Copiar link</button></span>
    </div>`;
}

/**
 * La nota completa: sección, volanta, título, copete, firma y fechas, portada, cuerpo (con la frase destacada, "Leé
 * también" y el ■ final), fuentes y, si se pasan, los botones para compartir y las notas relacionadas.
 * `extras`: { readAlso, related, relatedTitle } (db.articleExtras). `share`: { url, title }.
 */
export function articleHtml(article, { pub, photoUrl = () => "", sectionHref = null, articleHref = null, extras = null, share = null, opinions = "" } = {}) {
  const [cover, ...rest] = article.photos || [];
  const color = sectionColor(pub, article.section);
  const section = article.section
    ? sectionHref
      ? `<a class="rx-section" href="${escapeHtml(sectionHref(article.section))}" style="--rx-section:${escapeHtml(color)}">${escapeHtml(article.section)}</a>`
      : `<span class="rx-section" style="--rx-section:${escapeHtml(color)}">${escapeHtml(article.section)}</span>`
    : "";
  const when = article.publishedAt || article.updatedAt;
  const updated = updatedDate(article);
  const time = (value, label) => `${label ? `${label} ` : ""}<time datetime="${escapeHtml(new Date(value).toISOString())}">${escapeHtml(longDate(value))}</time>`;
  const dates = [when ? time(when, article.publishedAt ? "Publicada el" : "") : "", updated ? time(updated, "Actualizada el") : ""].filter(Boolean).join(" · ");
  const related =
    extras?.related?.length && articleHref
      ? `<section class="rx-related"><h2>${escapeHtml(extras.relatedTitle || "Seguí leyendo")}</h2><div class="rx-grid rx-grid-related">${extras.related.map((item) => cardHtml(item, { pub, href: articleHref(item), photoUrl })).join("")}</div></section>`
      : "";
  return `<article class="rx-article">
    <header class="rx-head">
      <div class="rx-kickers">${section}${article.kicker ? `<span class="rx-kicker">${escapeHtml(article.kicker)}</span>` : ""}</div>
      <h1 class="rx-title">${escapeHtml(article.title)}</h1>
      ${article.summary ? `<p class="rx-summary">${escapeHtml(article.summary)}</p>` : ""}
      <p class="rx-byline">${article.author ? `Por <b>${escapeHtml(article.author)}</b>${dates ? " · " : ""}` : ""}${dates}</p>
    </header>
    ${cover ? figure(cover, photoUrl, "rx-cover") : ""}
    <div class="rx-body">${bodyHtml(article.body, { photos: rest, photoUrl, highlight: article.highlight, readAlso: extras?.readAlso, articleHref, endMark: true })}</div>
    ${sourcesHtml(article.sources)}
    ${share ? shareHtml(share) : ""}
    ${opinions}
  </article>${related ? `\n  ${related}` : ""}`;
}

/** Una nota en una lista (portada de la publicación, relacionadas). */
export function cardHtml(article, { pub, href, photoUrl = () => "" }) {
  const cover = article.photos?.[0];
  return `<a class="rx-card" href="${escapeHtml(href)}">
    ${cover ? `<img src="${escapeHtml(photoUrl(cover.fileId))}" alt="" loading="lazy">` : ""}
    <span class="rx-card-body">
      <span class="rx-kickers">${article.section ? `<span class="rx-section" style="--rx-section:${escapeHtml(sectionColor(pub, article.section))}">${escapeHtml(article.section)}</span>` : ""}${article.kicker ? `<span class="rx-kicker">${escapeHtml(article.kicker)}</span>` : ""}</span>
      <span class="rx-card-title">${escapeHtml(article.title)}</span>
      ${article.summary ? `<span class="rx-card-summary">${escapeHtml(article.summary)}</span>` : ""}
      <span class="rx-card-date">${escapeHtml(longDate(article.publishedAt))}</span>
    </span>
  </a>`;
}

/**
 * Las opiniones al pie de la nota publicada: "¿Te sirvió?", ♥ y los comentarios aprobados, con el formulario para
 * dejar uno. public/opinions.js los hace andar. `opinions`: { likes, useful: { yes, no }, comments }.
 */
export function opinionsHtml(article, opinions) {
  const comments = opinions.comments || [];
  return `<section class="rx-opinions" data-article="${escapeHtml(article.id)}">
    <div class="rx-react">
      <span class="rx-react-label">¿Te sirvió esta nota?</span>
      <button type="button" class="rx-vote" data-react="yes" aria-pressed="false">Sí <span data-count="yes">${opinions.useful?.yes || 0}</span></button>
      <button type="button" class="rx-vote" data-react="no" aria-pressed="false">No <span data-count="no">${opinions.useful?.no || 0}</span></button>
      <button type="button" class="rx-like" data-react="like" aria-pressed="false" aria-label="Me gusta"><span aria-hidden="true">♥</span> <span data-count="like">${opinions.likes || 0}</span></button>
      <span class="rx-react-thanks" hidden>¡Gracias!</span>
    </div>
    <h2 class="rx-comments-title">Comentarios${comments.length ? ` (${comments.length})` : ""}</h2>
    ${comments.length ? `<ol class="rx-comments">${comments.map((comment) => `<li><b>${escapeHtml(comment.name)}</b> <time datetime="${escapeHtml(new Date(comment.createdAt).toISOString())}">${escapeHtml(longDate(comment.createdAt))}</time><p>${escapeHtml(comment.text).replace(/\n/g, "<br>")}</p></li>`).join("")}</ol>` : `<p class="rx-comments-empty">Todavía no hay comentarios. Dejá el primero.</p>`}
    <form class="rx-comment-form">
      <label>Tu nombre<input name="name" maxlength="60" required autocomplete="name"></label>
      <label>Tu comentario<textarea name="text" rows="4" maxlength="2000" required></textarea></label>
      <label class="rx-hp" aria-hidden="true">No completar<input name="website" tabindex="-1" autocomplete="off"></label>
      <button type="submit">Mandar el comentario</button>
      <p class="rx-comment-note">Los comentarios se publican después de que los lee la redacción.</p>
      <p class="rx-comment-msg" role="status" hidden></p>
    </form>
  </section>`;
}
