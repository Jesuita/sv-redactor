import test from "node:test";
import assert from "node:assert/strict";
import { cleanLinks, pageText, privateAddress, readLink } from "./links.js";

test("internal addresses are blocked", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.0.10", "172.20.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "no-es-ip"]) {
    assert.equal(privateAddress(address), true, address);
  }
  for (const address of ["8.8.8.8", "200.45.1.1", "2800:3f0:4002::1"]) assert.equal(privateAddress(address), false, address);
});

test("links: only http(s), no repeats, at most 5", () => {
  assert.deepEqual(cleanLinks("https://a.com/x#frag  javascript:alert(1) http://a.com/x ftp://b.com https://a.com/x"), ["https://a.com/x", "http://a.com/x"]);
  assert.equal(cleanLinks(Array.from({ length: 8 }, (_, i) => `https://a.com/${i}`)).length, 5);
  assert.deepEqual(cleanLinks(["https://user:pass@a.com/"]), []);
});

test("page text: title, description and the article, without menus or scripts", () => {
  const html = `<html><head><title>Viejo título</title><meta property="og:title" content="Título &amp; más"><meta name="description" content="La bajada."></head>
    <body><nav>Menú Inicio Contacto</nav><script>alert(1)</script><article><h1>Gran noticia</h1><p>Primer párrafo con&nbsp;espacio.</p><p>Segundo &#233;xito.</p></article><footer>Pie</footer></body></html>`;
  const page = pageText(html);
  assert.equal(page.title, "Título & más");
  assert.equal(page.text, "La bajada.\n\nGran noticia\nPrimer párrafo con espacio.\nSegundo éxito.");
  assert.doesNotMatch(page.text, /Menú|alert|Pie/);
});

const response = (status, body = "", headers = {}) => new Response(body, { status, headers });
const publicLookup = async () => [{ address: "93.184.216.34" }];

test("reading a link returns its text, and never goes to an internal address", async () => {
  const ok = await readLink("https://diario.com/nota", { lookup: publicLookup, fetchImpl: async () => response(200, "<title>Nota</title><body><p>Texto de la nota.</p></body>", { "content-type": "text/html; charset=utf-8" }) });
  assert.deepEqual(ok, { url: "https://diario.com/nota", title: "Nota", text: "Texto de la nota." });

  let fetched = 0;
  const internal = await readLink("http://intranet.municipio/", { lookup: async () => [{ address: "10.0.0.5" }], fetchImpl: async () => (fetched += 1, response(200)) });
  assert.equal(internal.error, "es una dirección interna");
  assert.equal(fetched, 0);
  assert.equal((await readLink("http://localhost:3020/api/me", { lookup: publicLookup })).error, "es una dirección interna");
  assert.equal((await readLink("http://169.254.169.254/latest/meta-data", { lookup: publicLookup })).error, "es una dirección interna");
});

test("redirects are checked again, PDFs and errors are explained", async () => {
  const lookup = async (host) => [{ address: host === "evil.com" ? "127.0.0.1" : "93.184.216.34" }];
  const redirect = await readLink("https://a.com/", { lookup, fetchImpl: async () => response(302, "", { location: "https://evil.com/" }) });
  assert.equal(redirect.error, "es una dirección interna");
  const pdf = await readLink("https://a.com/doc", { lookup, fetchImpl: async () => response(200, "%PDF", { "content-type": "application/pdf" }) });
  assert.match(pdf.error, /PDF/);
  const missing = await readLink("https://a.com/x", { lookup, fetchImpl: async () => response(404, "no", { "content-type": "text/html" }) });
  assert.equal(missing.error, "la página respondió 404");
  assert.equal((await readLink("no es un link")).error, "no es un link válido");
});
