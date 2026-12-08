/**
 * La imagen para redes de una nota (REDACTIA_WORK_PLAN.md, etapa 6), dibujada en el navegador como en Brykko: la
 * portada arriba, abajo la sección en su color, el titular y el nombre de la publicación. Cuadrada (1080 × 1080, para
 * publicaciones) o vertical (1080 × 1920, para historias). Sin portada, el fondo es el color de la sección.
 */

export const SOCIAL_FORMATS = {
  square: { width: 1080, height: 1080, photo: 600, label: "Cuadrada (publicación)" },
  story: { width: 1080, height: 1920, photo: 1060, label: "Vertical (historia)" },
};

const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Parte un texto en líneas que entran en `width`; si no alcanzan `max` líneas, la última termina en "…". */
export function wrapLines(ctx, text, width, max) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= width || !current) current = next;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1];
  while (last && ctx.measureText(`${last}…`).width > width) last = last.replace(/\s*\S+$/, "");
  kept[max - 1] = `${last}…`;
  return kept;
}

/** Dibuja la foto llenando el recuadro (como object-fit: cover). */
function cover(ctx, image, x, y, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
}

/** Cuánto contraste tiene el blanco sobre un color: para elegir letras blancas u oscuras. */
function lightText(hex) {
  const value = String(hex || "").replace("#", "");
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255);
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance < 0.6;
}

export function drawSocialImage(canvas, { format = "square", photo = null, headline = "", subline = "", section = "", color = "#57606a", publication = "" }) {
  const size = SOCIAL_FORMATS[format] || SOCIAL_FORMATS.square;
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  const pad = 72;
  const textWidth = size.width - pad * 2;
  const photoHeight = photo ? size.photo : 0;
  const dark = !photo;
  // Fondo: papel con foto arriba, o el color de la sección entero.
  ctx.fillStyle = dark ? color : "#faf8f4";
  ctx.fillRect(0, 0, size.width, size.height);
  if (photo) {
    cover(ctx, photo, 0, 0, size.width, photoHeight);
    ctx.fillStyle = color;
    ctx.fillRect(0, photoHeight, size.width, 14);
  }
  const ink = dark ? (lightText(color) ? "#ffffff" : "#1c1b19") : "#1c1b19";
  const soft = dark ? (lightText(color) ? "rgba(255,255,255,.85)" : "rgba(28,27,25,.8)") : "#3d3a35";
  let y = photoHeight + (photo ? 92 : format === "story" ? 520 : 260);
  if (section) {
    ctx.font = `700 30px ${SANS}`;
    const label = section.toUpperCase();
    const width = ctx.measureText(label).width + 36;
    ctx.fillStyle = dark ? (lightText(color) ? "#ffffff" : "#1c1b19") : color;
    ctx.fillRect(pad, y - 34, width, 48);
    ctx.fillStyle = dark ? color : "#ffffff";
    ctx.fillText(label, pad + 18, y);
    y += 46;
  }
  const big = format === "story" ? 78 : photo ? 62 : 80;
  ctx.font = `700 ${big}px ${SERIF}`;
  ctx.fillStyle = ink;
  const titleLines = wrapLines(ctx, headline, textWidth, photo ? (format === "story" ? 5 : 3) : 5);
  for (const text of titleLines) {
    y += big * 1.12;
    ctx.fillText(text, pad, y);
  }
  if (subline) {
    const small = format === "story" ? 40 : 34;
    ctx.font = `400 ${small}px ${SANS}`;
    ctx.fillStyle = soft;
    y += 22;
    for (const text of wrapLines(ctx, subline, textWidth, 2)) {
      y += small * 1.3;
      ctx.fillText(text, pad, y);
    }
  }
  // Pie: el nombre de la publicación, con una raya arriba.
  const foot = size.height - (format === "story" ? 150 : 64);
  ctx.fillStyle = dark ? soft : "#1c1b19";
  ctx.fillRect(pad, foot - 62, textWidth, 3);
  ctx.font = `700 40px ${SERIF}`;
  ctx.fillStyle = ink;
  ctx.fillText(wrapLines(ctx, publication, textWidth, 1)[0] || "", pad, foot);
  return canvas;
}

export const loadImage = (url) =>
  new Promise((resolve) => {
    if (!url) return resolve(null);
    const image = new Image();
    // Las fotos guardadas en Cloudinary llegan por una redirección: sin esto, el lienzo no se puede descargar.
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });

export const canvasBlob = (canvas) => new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo armar la imagen."))), "image/jpeg", 0.9));

/** El link de la nota para cada red, con la etiqueta para saber de dónde llegó la gente. */
export function socialLink(url, channel) {
  try {
    const link = new URL(url);
    link.searchParams.set("utm_source", channel);
    link.searchParams.set("utm_medium", "social");
    return link.toString();
  } catch {
    return url;
  }
}

/** El texto listo para copiar: {link} cambiado por el link de la nota (o un aviso si todavía no está publicada). */
export const fillLink = (text, url, channel) => String(text || "").replaceAll("{link}", url ? socialLink(url, channel) : "[link de la nota: se completa al publicarla]");
