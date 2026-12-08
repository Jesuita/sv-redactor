import { handleRequest } from "../server/app.js";

/**
 * La entrada de Vercel. La página pública (/s/…) llega reescrita como /api/index.js?__path=/s/… (vercel.json): se
 * devuelve la dirección original, sin __path ni la parte que Vercel agrega a la consulta, para que server/app.js la
 * atienda igual que en local.
 */
export default function handler(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const original = url.searchParams.get("__path");
  if (original && original.startsWith("/s/")) {
    url.searchParams.delete("__path");
    url.searchParams.delete("path");
    const query = url.searchParams.toString();
    req.url = `${original}${query ? `?${query}` : ""}`;
  }
  return handleRequest(req, res);
}
