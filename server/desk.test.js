import test from "node:test";
import assert from "node:assert/strict";
import { canEdit, canTransition, cleanArticle, cleanUpload, words } from "./desk.js";

const sections = [{ name: "Locales", color: "#d23a2f" }, { name: "Deportes", color: "#1f6feb" }];
const current = { format: "noticia", section: "Locales", kicker: "", title: "Viejo", titleOptions: ["Viejo", "Opción"], summary: "", body: "Texto", photos: [{ fileId: "f1", caption: "Uno" }], toConfirm: [{ text: "A", done: false }] };

test("who can move a note between states", () => {
  assert.equal(canTransition({ role: "redactor", from: "draft", to: "review" }), true);
  assert.equal(canTransition({ role: "redactor", from: "review", to: "published" }), false);
  assert.equal(canTransition({ role: "editor", from: "review", to: "published" }), true);
  assert.equal(canTransition({ role: "redactor", from: "draft", to: "discarded" }), false);
  assert.equal(canTransition({ role: "redactor", from: "draft", to: "discarded", isAuthor: true }), true, "the author can discard their own note");
  assert.equal(canTransition({ role: "editor", from: "published", to: "review" }), false);
  assert.equal(canTransition({ role: "admin", from: "discarded", to: "draft" }), true);
});

test("who can edit a note", () => {
  assert.equal(canEdit("redactor", "draft"), true);
  assert.equal(canEdit("redactor", "published"), false);
  assert.equal(canEdit("editor", "published"), true);
  assert.equal(canEdit("admin", "discarded"), false);
});

test("an edit keeps what does not come, and the chosen title stays among the options", () => {
  const { article } = cleanArticle({ title: "  Nuevo   título ", body: "Otro\r\ntexto" }, current, { sections, files: [{ id: "f1" }] });
  assert.equal(article.title, "Nuevo título");
  assert.deepEqual(article.titleOptions, ["Nuevo título", "Viejo", "Opción"]);
  assert.equal(article.body, "Otro\ntexto");
  assert.equal(article.section, "Locales");
});

test("photos only from the publication, no repeats, credit from the server; bad input is rejected", () => {
  const { article } = cleanArticle({ photos: [{ fileId: "f2", caption: "Dos" }, { fileId: "ajena", caption: "x" }, { fileId: "f2", caption: "otra" }] }, current, { sections, files: [{ id: "f1" }, { id: "f2", credit: "Ana en Pixabay", creditUrl: "https://pixabay.com/users/ana-1/", illustrative: true }] });
  assert.deepEqual(article.photos, [{ fileId: "f2", caption: "Dos", after: null, credit: "Ana en Pixabay", creditUrl: "https://pixabay.com/users/ana-1/", illustrative: true }], "el crédito lo pone el servidor");
  const forged = cleanArticle({ photos: [{ fileId: "f1", caption: "Uno" }, { fileId: "f2", caption: "Dos", after: "3", illustrative: false, credit: "Yo" }] }, current, { sections, files: [{ id: "f1" }, { id: "f2", credit: "Ana en Pixabay", illustrative: true }] }).article;
  assert.deepEqual(forged.photos[1], { fileId: "f2", caption: "Dos", after: 3, credit: "Ana en Pixabay", creditUrl: "", illustrative: true }, "no se puede borrar la marca de ilustrativa ni cambiar el crédito");
  assert.match(cleanArticle({ title: "" }, current, { sections }).error, /título/);
  assert.match(cleanArticle({ section: "Inventada" }, current, { sections }).error, /sección/);
  assert.match(cleanArticle({ format: "poema" }, current, { sections }).error, /formato/);
  assert.deepEqual(cleanArticle({ toConfirm: [{ text: "A", done: 1 }, { text: "" }] }, current, { sections }).article.toConfirm, [{ text: "A", done: true }]);
});

test("uploads: only real photos and PDFs, up to 3 MB", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString("base64");
  const ok = cleanUpload({ mime: "image/jpeg", data: jpeg, name: "foto.jpg", width: 1600, height: 900 });
  assert.equal(ok.mime, "image/jpeg");
  assert.equal(ok.width, 1600);
  assert.match(cleanUpload({ mime: "image/jpeg", data: Buffer.from("%PDF-1.7").toString("base64") }).error, /no es lo que dice/);
  assert.match(cleanUpload({ mime: "text/html", data: jpeg }).error, /Solo fotos/);
  assert.match(cleanUpload({ mime: "application/pdf", data: Buffer.alloc(3_100_000, 0x25).toString("base64") }).error, /3 MB/);
  assert.match(cleanUpload({ mime: "application/pdf", data: "" }).error, /vacío/);
});

test("words skip subtitles", () => {
  assert.equal(words("Uno dos tres.\n\n## Un subtítulo largo\n\nCuatro."), 4);
});
