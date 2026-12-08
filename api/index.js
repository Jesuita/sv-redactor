import { handleRequest } from "../server/app.js";

/**
 * La entrada de Vercel. La página pública (/s/…) llega reescrita como /api/index.js?__path=/s/… (vercel.json): se
 * devuelve la dirección original, sin __path ni la parte que Vercel agrega a la consulta, para que server/app.js la
 * atienda igual que en local. Las direcciones del panel llegan como ?__panel=1 y se atienden como /__panel.
 */
export default function handler(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const original = url.searchParams.get("__path");
  // El panel (vercel.json: las direcciones sin archivo): lo arma el servidor, con los sitios que lo pueden abrir adentro.
  if (url.searchParams.has("__panel")) req.url = "/__panel";
  else if (original && original.startsWith("/s/")) {
    url.searchParams.delete("__path");
    url.searchParams.delete("path");
    const query = url.searchParams.toString();
    req.url = `${original}${query ? `?${query}` : ""}`;
  }
  return handleRequest(req, res);
}
