/**
 * El panel dentro de otro sitio (como el modal "Escribir con RedactIA" de Brykko). El navegador solo deja abrirlo
 * adentro de los sitios que dice el encabezado Content-Security-Policy (frame-ancestors): los que cargó cada
 * publicación en Sitio y los que se conectaron con su clave (registraron su aviso, server/webhook.js). En la compu
 * propia (sin VERCEL), también localhost para probar.
 *
 * El panel (antes public/index.html) lo sirve el servidor para poder mandar ese encabezado armado con la base.
 */
export const MAX_EMBED_ORIGINS = 10;

/** Una dirección de sitio tal como la usa el navegador (https://www.brykko.com), o "" si no sirve. */
export function cleanOrigin(value) {
  let text = String(value || "").trim();
  if (!text) return "";
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return "";
  if (url.username || url.password || !url.hostname.includes(".") && !local) return "";
  return url.origin;
}

/** La lista que carga la publicación: una por renglón (o separadas por coma), sin repetidas. */
export function cleanOrigins(value) {
  const items = Array.isArray(value) ? value : String(value || "").split(/[\n,]+/);
  const origins = [];
  const invalid = [];
  for (const item of items.map((entry) => String(entry || "").trim()).filter(Boolean)) {
    const origin = cleanOrigin(item);
    if (!origin) invalid.push(item.slice(0, 80));
    else if (!origins.includes(origin)) origins.push(origin);
  }
  if (invalid.length) return { error: `Esta dirección no sirve: ${invalid[0]}. Tiene que ser como https://www.tusitio.com.` };
  if (origins.length > MAX_EMBED_ORIGINS) return { error: `Hasta ${MAX_EMBED_ORIGINS} sitios.` };
  return { origins };
}

export function frameAncestors(origins, env = process.env) {
  const local = env.VERCEL ? [] : ["http://localhost:*", "http://127.0.0.1:*"];
  return ["frame-ancestors 'self'", ...origins, ...local].join(" ");
}

export const PANEL_HTML = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>RedactIA</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/app.css">
  <link rel="stylesheet" href="/article.css">
</head>
<body>
  <div id="app" aria-live="polite"><p class="loading">Cargando…</p></div>
  <script type="module" src="/app.js"></script>
</body>
</html>
`;
