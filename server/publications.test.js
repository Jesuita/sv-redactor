import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SECTIONS, can, cleanDomain, cleanEmail, cleanPublication, cleanSections, slugify } from "./publications.js";

test("each role can do what the one before can, plus its own", () => {
  assert.equal(can("redactor", "write"), true);
  assert.equal(can("redactor", "publish"), false);
  assert.equal(can("editor", "publish"), true);
  assert.equal(can("editor", "configure"), false);
  assert.equal(can("admin", "team"), true);
  assert.equal(can("intruso", "write"), false);
  assert.equal(can("admin", "inventada"), false);
});

test("slugify drops accents and symbols", () => {
  assert.equal(slugify("Suban El Volumen!"), "suban-el-volumen");
  assert.equal(slugify("  Política & Economía "), "politica-economia");
});

test("sections: no repeats, valid colors, at most 20", () => {
  const sections = cleanSections([{ name: "Locales", color: "#AABBCC" }, { name: "locales" }, { name: "Deportes", color: "rojo" }, { name: "" }]);
  assert.deepEqual(sections.map((item) => item.name), ["Locales", "Deportes"]);
  assert.equal(sections[0].color, "#aabbcc");
  assert.match(sections[1].color, /^#[0-9a-f]{6}$/);
  assert.equal(cleanSections(Array.from({ length: 30 }, (_, i) => ({ name: `S${i}` }))).length, 20);
});

test("domain keeps only the host", () => {
  assert.equal(cleanDomain("https://www.MiMedio.com/notas?x=1"), "www.mimedio.com");
  assert.equal(cleanDomain("no es un dominio"), "");
});

test("a new publication gets a slug and the default sections", () => {
  const { publication } = cleanPublication({ name: "Suban El Volumen" });
  assert.equal(publication.slug, "suban-el-volumen");
  assert.deepEqual(publication.sections, DEFAULT_SECTIONS);
  assert.equal(publication.language, "es-AR");
});

test("an update keeps what does not come and rejects bad input", () => {
  const { publication: current } = cleanPublication({ name: "Medio", zone: "Alta Gracia" });
  assert.equal(cleanPublication({ voice: "Directa" }, current).publication.zone, "Alta Gracia");
  assert.match(cleanPublication({ name: "  " }).error, /nombre/);
  assert.match(cleanPublication({ name: "X", domain: "mal dominio" }).error, /dominio/);
  assert.match(cleanPublication({ name: "X", language: "klingon" }).error, /idioma/);
  assert.match(cleanPublication({ name: "X", sections: [] }).error, /sección/);
});

test("emails are lowercased and checked", () => {
  assert.equal(cleanEmail(" Ana@Medio.COM "), "ana@medio.com");
  assert.equal(cleanEmail("ana@medio"), "");
});
