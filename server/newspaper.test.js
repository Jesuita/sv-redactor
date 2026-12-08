import test from "node:test";
import assert from "node:assert/strict";
import { articleHtml, bodyHtml, extrasPlacement, shareHtml, shareLinks, sourcesHtml, updatedDate } from "../public/article-view.js";
import { articleFromDraft, cleanHighlight } from "./ai.js";
import { cleanArticle } from "./desk.js";
import { apiArticle, newApiKey, readApiKey } from "./public-api.js";

const pub = { slug: "diario", name: "Diario", sections: [{ name: "Locales", color: "#d23a2f" }] };

test("where the extras go: 'Leé también' before the 2nd subheading, the highlight in the middle, never together", () => {
  assert.deepEqual(extrasPlacement(6, [2, 4]), { readAlso: 4, highlight: 3 });
  assert.deepEqual(extrasPlacement(6, []), { readAlso: 3, highlight: 4 }, "sin dos subtítulos, después del 3.º; la destacada se corre");
  assert.deepEqual(extrasPlacement(4, [2]), { readAlso: 0, highlight: 2 }, "una noticia corta no lleva 'Leé también' en el medio");
  assert.deepEqual(extrasPlacement(1, []), { readAlso: 0, highlight: 0 }, "un breve de un párrafo no lleva destacada");
});

test("bodyHtml puts the highlight, 'Leé también' and the end mark in their place", () => {
  const body = "Uno.\n\n## A\n\nDos.\n\nTres.\n\n## B\n\nCuatro.\n\nCinco.\n\nSeis.";
  const html = bodyHtml(body, { highlight: 'El dato <fuerte>', readAlso: { id: "x", title: "Otra nota & más" }, articleHref: (item) => `/s/d/${item.id}`, endMark: true });
  const order = [...html.matchAll(/<p>(\w+)\.|class="rx-(highlight|readalso)"/g)].map((match) => match[1] || match[2]);
  assert.deepEqual(order, ["Uno", "Dos", "Tres", "readalso", "Cuatro", "highlight", "Cinco", "Seis"]);
  assert.match(html, /<blockquote class="rx-highlight"><p>El dato &lt;fuerte&gt;<\/p><\/blockquote>/);
  assert.match(html, /<a href="\/s\/d\/x">Otra nota &amp; más<\/a>/);
  assert.match(html, /<p>Seis\.<span class="rx-end" aria-hidden="true">■<\/span><\/p>/);
  assert.doesNotMatch(bodyHtml(body, { readAlso: { id: "x", title: "t" } }), /rx-readalso/, "sin cómo armar el link no va");
});

test("'Actualizada el' only a day or more after publishing; sources only http(s)", () => {
  assert.equal(updatedDate({ publishedAt: "2026-12-01T10:00:00Z", editedAt: "2026-12-01T20:00:00Z" }), "");
  assert.equal(updatedDate({ publishedAt: "2026-12-01T10:00:00Z", editedAt: "2026-12-03T10:00:00Z" }), "2026-12-03T10:00:00Z");
  assert.equal(updatedDate({ publishedAt: null, editedAt: "2026-12-03T10:00:00Z" }), "");
  const sources = sourcesHtml([{ title: "Muni", url: "https://muni.gob.ar/x" }, { title: "Mal", url: "javascript:alert(1)" }]);
  assert.match(sources, /<h2>Fuentes<\/h2>.*href="https:\/\/muni\.gob\.ar\/x" target="_blank" rel="nofollow noopener noreferrer">Muni/);
  assert.doesNotMatch(sources, /javascript/);
  assert.equal(sourcesHtml([]), "");
});

test("share buttons: WhatsApp with title and link, Facebook, LinkedIn, X, copy", () => {
  const links = shareLinks("https://x.app/s/d/1-a", "Corte & luz");
  assert.equal(links.whatsapp, "https://wa.me/?text=Corte%20%26%20luz%20https%3A%2F%2Fx.app%2Fs%2Fd%2F1-a");
  assert.match(links.facebook, /sharer\.php\?u=https%3A%2F%2Fx\.app/);
  assert.match(links.linkedin, /share-offsite\/\?url=/);
  const html = shareHtml({ url: "https://x.app/s/d/1-a", title: 'Un "título"' });
  assert.match(html, /data-title="Un &quot;título&quot;"/);
  assert.match(html, /rx-share-copy/);
});

test("articleHtml: dates, highlight, sources, share and related, all escaped", () => {
  const article = {
    id: "a1",
    section: "Locales",
    title: "Título",
    summary: "",
    body: "Uno.\n\nDos.\n\nTres.",
    highlight: "Una frase",
    author: "Ana",
    photos: [],
    sources: [{ title: "Fuente", url: "https://f.com" }],
    publishedAt: "2026-12-01T15:00:00Z",
    editedAt: "2026-12-05T15:00:00Z",
  };
  const extras = { readAlso: null, related: [{ id: "b", title: "Otra <b>", section: "Locales", photos: [], publishedAt: "2026-11-30T10:00:00Z" }], relatedTitle: "Más de Locales" };
  const html = articleHtml(article, { pub, extras, articleHref: (item) => `/s/diario/${item.id}`, share: { url: "https://x/s/diario/a1", title: "Título" } });
  assert.match(html, /Por <b>Ana<\/b> · Publicada el <time[^>]*>1 de diciembre de 2026<\/time> · Actualizada el <time[^>]*>5 de diciembre de 2026<\/time>/);
  assert.match(html, /rx-highlight/);
  assert.match(html, /rx-sources/);
  assert.match(html, /class="rx-share"/);
  assert.match(html, /<section class="rx-related"><h2>Más de Locales<\/h2>.*Otra &lt;b&gt;/s);
  assert.doesNotMatch(articleHtml(article, { pub, extras }), /rx-related|rx-share/, "sin links ni compartir (vista previa vieja), no van");
});

test("the AI's highlight: one line, without the outer quotes; the editor can change it", () => {
  assert.equal(cleanHighlight('  «Vamos a\nseguir»  '), "Vamos a seguir");
  assert.equal(cleanHighlight("x".repeat(300)).length, 200);
  const draft = articleFromDraft({ titulos: ["T"], copete: "C", destacado: "“El dato”", bloques: [{ subtitulo: "", parrafos: ["P"] }] }, { sections: [{ name: "Locales" }] });
  assert.equal(draft.highlight, "El dato");
  const current = { format: "noticia", section: "Locales", title: "T", highlight: "Vieja", photos: [], toConfirm: [] };
  assert.equal(cleanArticle({ highlight: ' "Nueva" ' }, current, { sections: pub.sections }).article.highlight, "Nueva");
  assert.equal(cleanArticle({}, current, { sections: pub.sections }).article.highlight, "Vieja");
});

test("API keys: random, recognizable by their start, read only from the headers", () => {
  const one = newApiKey();
  const two = newApiKey();
  assert.match(one.key, /^rx_[A-Za-z0-9_-]{32}$/);
  assert.notEqual(one.key, two.key);
  assert.ok(one.key.startsWith(one.prefix));
  assert.equal(one.hash.length, 64);
  assert.equal(readApiKey({ headers: { authorization: `Bearer ${one.key}` } }), one.key);
  assert.equal(readApiKey({ headers: { "x-api-key": one.key } }), one.key);
  assert.equal(readApiKey({ headers: { authorization: "Bearer otra-cosa" } }), null);
  assert.equal(readApiKey({ headers: {} }), null);
});

test("an article for the API: absolute photo links, the body in HTML, related apart", () => {
  const article = {
    id: "11111111-1111-1111-1111-111111111111",
    section: "Locales",
    kicker: "Obras",
    title: "Reasfaltan la avenida",
    summary: "Desde el lunes.",
    body: "Uno.\n\nDos.\n\nTres.",
    highlight: "Dos",
    format: "noticia",
    photos: [{ fileId: "22222222-2222-2222-2222-222222222222", caption: "La avenida", after: null }, { fileId: "33333333-3333-3333-3333-333333333333", caption: "Máquinas", after: 2, credit: "Ana en Pixabay", creditUrl: "https://pixabay.com/users/ana-1/", illustrative: true }],
    sources: [],
    author: "Ana",
    publishedAt: "2026-12-08T10:00:00Z",
    editedAt: null,
  };
  const out = apiArticle(article, { pub, origin: "https://rx.app", extras: { readAlso: null, related: [], relatedTitle: "Seguí leyendo" } });
  assert.equal(out.url, "https://rx.app/s/diario/11111111-1111-1111-1111-111111111111-reasfaltan-la-avenida");
  assert.equal(out.slug, "11111111-1111-1111-1111-111111111111-reasfaltan-la-avenida");
  assert.deepEqual(out.section, { name: "Locales", slug: "locales", color: "#d23a2f" });
  assert.equal(out.cover.url, "https://rx.app/api/public/files/22222222-2222-2222-2222-222222222222");
  assert.equal(out.photos[1].afterParagraph, 2);
  assert.equal(out.photos[1].illustrative, true);
  assert.equal(out.shareImage, "https://rx.app/api/public/articles/11111111-1111-1111-1111-111111111111/compartir.jpg?v=22222222");
  assert.match(out.html, /<p>Dos\.<\/p>\n<figure[^>]*><img src="https:\/\/rx\.app\/api\/public\/files\/3333/);
  assert.match(out.html, /rx-highlight/);
  assert.match(out.html, /rx-end/);
  assert.equal(out.words, 3);
  assert.equal(out.updatedAt, null);
  assert.deepEqual(out.related, { title: "Seguí leyendo", items: [] });
});
