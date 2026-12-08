/**
 * El servidor local: la API (server/app.js) y los archivos del panel (public/). En Vercel, los archivos los sirve
 * Vercel y la API corre en api/index.js.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleRequest } from "./app.js";

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

const FRAME_ANCESTORS = "frame-ancestors 'self' https://www.brykko.com https://brykko.com http://localhost:*";

async function serveStatic(req, res) {
  const { pathname } = new URL(req.url || "/", "http://localhost");
  const clean = path.normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, "");
  let file = path.join(PUBLIC, clean);
  if (!file.startsWith(PUBLIC)) file = path.join(PUBLIC, "index.html");
  // Las direcciones del panel sin archivo (/aceptar, /p/…) muestran el panel, como en Vercel (vercel.json).
  if (!path.extname(file)) file = path.join(PUBLIC, "index.html");
  try {
    const data = await readFile(file);
    // Como en Vercel (vercel.json, headers): el panel se puede abrir dentro de Brykko y de nada más.
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache", "content-security-policy": FRAME_ANCESTORS });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("No existe.");
  }
}

const port = Number(process.env.PORT) || 3020;
createServer((req, res) => (/^\/(api|s)\//.test(String(req.url || "")) ? handleRequest(req, res) : serveStatic(req, res))).listen(port, "127.0.0.1", () => {
  console.log(`RedactIA en http://127.0.0.1:${port}`);
});
