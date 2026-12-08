/**
 * La imagen para compartir una nota (etapa 3b, como en Brykko): la portada recortada a 1200 × 630, el tamaño que piden
 * WhatsApp, Facebook y LinkedIn, mirando dónde está lo importante de la foto para no cortarlo. Con sharp (se carga solo
 * cuando hace falta).
 */
export const SHARE_WIDTH = 1200;
export const SHARE_HEIGHT = 630;

let sharpModule = null;
const loadSharp = async () => (sharpModule ||= (await import("sharp")).default);

export async function shareImage(data) {
  const sharp = await loadSharp();
  return sharp(data, { failOn: "none" })
    .rotate()
    .resize(SHARE_WIDTH, SHARE_HEIGHT, { fit: "cover", position: sharp.strategy.attention })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
}

/** La dirección de la imagen para compartir: cambia si cambia la portada (así los sitios no muestran la vieja). */
export const shareImagePath = (article) => (article?.photos?.[0]?.fileId ? `/api/public/articles/${article.id}/compartir.jpg?v=${article.photos[0].fileId.slice(0, 8)}` : null);

/** Si la librería de imágenes carga en este servidor (para /api/health). */
export async function imagesReady() {
  try {
    await loadSharp();
    return true;
  } catch {
    return false;
  }
}
