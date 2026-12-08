import test from "node:test";
import assert from "node:assert/strict";
import { articleHtml, bodyHtml, cardHtml, escapeHtml, longDate } from "../public/article-view.js";

const pub = { sections: [{ name: "Locales", color: "#d23a2f" }] };

test("bodyHtml: paragraphs, subheadings, bold and photos between paragraphs", () => {
  const html = bodyHtml("Uno **dos**.\n\n## Sub <b>\n\nTres.\nCuatro.\n\nCinco.", { photos: [{ fileId: "f1", caption: "Foto & más" }, { fileId: "f2" }], photoUrl: (id) => `/x/${id}` });
  assert.match(html, /<p>Uno <strong>dos<\/strong>.<\/p>/);
  assert.match(html, /<h2>Sub &lt;b&gt;<\/h2>/);
  assert.match(html, /<p>Tres.<br>Cuatro.<\/p>\n<figure[^>]*><img src="\/x\/f1" alt="Foto &amp; más"/);
  assert.ok(html.trim().endsWith("</figure>"), "la foto que sobra va al final");
  assert.match(html, /\/x\/f2/);
});

test("articleHtml: everything escaped, cover first, section link optional", () => {
  const article = { section: "Locales", kicker: "Cortes", title: "Título <script>", summary: "Copete", body: "Texto.", author: "Ana", photos: [{ fileId: "c", caption: "Portada" }], publishedAt: "2026-12-08T15:00:00Z" };
  const html = articleHtml(article, { pub, photoUrl: (id) => `/p/${id}` });
  assert.match(html, /<h1 class="rx-title">Título &lt;script&gt;<\/h1>/);
  assert.match(html, /<span class="rx-section" style="--rx-section:#d23a2f">Locales<\/span>/);
  assert.match(html, /Por <b>Ana<\/b>/);
  assert.match(html, /8 de diciembre de 2026/);
  assert.ok(html.indexOf('class="rx-figure rx-cover"') < html.indexOf('class="rx-body"'));
  assert.match(articleHtml(article, { pub, sectionHref: (name) => `/s/d?seccion=${name}` }), /<a class="rx-section" href="\/s\/d\?seccion=Locales"/);
  assert.doesNotMatch(articleHtml({ ...article, author: "", photos: [] }, { pub }), /Por <b>|<figure/);
});

test("cardHtml and helpers", () => {
  const html = cardHtml({ title: "A & B", summary: "", section: "Otra", photos: [], publishedAt: null }, { pub, href: '/s/x/1"' });
  assert.match(html, /href="\/s\/x\/1&quot;"/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /--rx-section:#57606a/);
  assert.equal(escapeHtml(`<'">&`), "&lt;&#039;&quot;&gt;&amp;");
  assert.equal(longDate(""), "");
});
