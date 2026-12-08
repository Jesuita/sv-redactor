/**
 * La nota armada como en un diario. El mismo archivo lo usan la vista previa del panel y la página pública
 * (server/site.js), así lo que se ve al revisar es lo que se publica. Sin DOM: devuelve HTML (todo escapado).
 * Los estilos están en public/article.css.
 */

export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char]));

const inline = (text) => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

export const sectionColor = (pub, name) => pub?.sections?.find((section) => section.name === name)?.color || "#57606a";

export function longDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });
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

/**
 * El cuerpo: párrafos separados por una línea en blanco, "## " para subtítulos, **negrita**. Las fotos que no son la
 * portada van después del párrafo que dice su `after` (1 = el primero); las que no lo dicen, repartidas (después del
 * 2.º párrafo, del 4.º…, donde no haya otra). Si el cuerpo quedó más corto, las que sobran van al final.
 */
export function bodyHtml(body, { photos = [], photoUrl = () => "" } = {}) {
  const blocks = String(body || "").split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  const placed = photos.filter((photo) => Number(photo.after) > 0);
  const loose = photos.filter((photo) => !(Number(photo.after) > 0));
  let paragraphs = 0;
  const out = [];
  for (const block of blocks) {
    if (block.startsWith("## ")) {
      out.push(`<h2>${inline(block.slice(3))}</h2>`);
      continue;
    }
    out.push(`<p>${inline(block).replace(/\n/g, "<br>")}</p>`);
    paragraphs += 1;
    const here = placed.filter((photo) => Number(photo.after) === paragraphs);
    if (here.length) out.push(...here.map((photo) => figure(photo, photoUrl)));
    else if (paragraphs % 2 === 0 && loose.length) out.push(figure(loose.shift(), photoUrl));
  }
  out.push(...placed.filter((photo) => Number(photo.after) > paragraphs).map((photo) => figure(photo, photoUrl)), ...loose.map((photo) => figure(photo, photoUrl)));
  return out.join("\n");
}

/** La nota completa: sección, volanta, título, copete, firma y fecha, portada y cuerpo. */
export function articleHtml(article, { pub, photoUrl = () => "", sectionHref = null } = {}) {
  const [cover, ...rest] = article.photos || [];
  const color = sectionColor(pub, article.section);
  const section = article.section
    ? sectionHref
      ? `<a class="rx-section" href="${escapeHtml(sectionHref(article.section))}" style="--rx-section:${escapeHtml(color)}">${escapeHtml(article.section)}</a>`
      : `<span class="rx-section" style="--rx-section:${escapeHtml(color)}">${escapeHtml(article.section)}</span>`
    : "";
  const date = longDate(article.publishedAt || article.updatedAt);
  return `<article class="rx-article">
    <header class="rx-head">
      <div class="rx-kickers">${section}${article.kicker ? `<span class="rx-kicker">${escapeHtml(article.kicker)}</span>` : ""}</div>
      <h1 class="rx-title">${escapeHtml(article.title)}</h1>
      ${article.summary ? `<p class="rx-summary">${escapeHtml(article.summary)}</p>` : ""}
      <p class="rx-byline">${article.author ? `Por <b>${escapeHtml(article.author)}</b> · ` : ""}${date ? `<time datetime="${escapeHtml(new Date(article.publishedAt || article.updatedAt).toISOString())}">${escapeHtml(date)}</time>` : ""}</p>
    </header>
    ${cover ? figure(cover, photoUrl, "rx-cover") : ""}
    <div class="rx-body">${bodyHtml(article.body, { photos: rest, photoUrl })}</div>
  </article>`;
}

/** Una nota en una lista (portada de la publicación). */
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
