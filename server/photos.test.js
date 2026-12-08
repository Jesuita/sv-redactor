import test from "node:test";
import assert from "node:assert/strict";
import { illustrate, mapPixabay, missingSlots, paragraphs, photoBank, pixabayBank, pixabayCredit, testBank, testPng } from "./photos.js";
import { createTestClient } from "./ai-test-client.js";
import { bodyHtml } from "../public/article-view.js";

process.env.AI_TEST_DELAY_MS = "0";

test("Pixabay: only wide photos of 1200+, with credit to the author's page", () => {
  const photos = mapPixabay({
    hits: [
      { id: 1, largeImageURL: "https://pixabay.com/get/a.jpg", webformatURL: "https://pixabay.com/get/a_640.jpg", imageWidth: 1920, imageHeight: 1280, user: "Ana", user_id: 7, tags: "power, lines" },
      { id: 2, largeImageURL: "https://pixabay.com/get/b.jpg", imageWidth: 800, imageHeight: 1200 },
      { id: 3, largeImageURL: "http://x/c.jpg", imageWidth: 1920, imageHeight: 1000 },
    ],
  });
  assert.deepEqual(photos.map((photo) => photo.id), ["1"]);
  assert.deepEqual(pixabayCredit(photos[0]), { credit: "Ana en Pixabay", creditUrl: "https://pixabay.com/users/Ana-7/" });
  assert.deepEqual(pixabayCredit({ author: "", authorUrl: "https://evil.com" }), { credit: "Pixabay", creditUrl: "https://pixabay.com/" });
});

test("Pixabay bank: caches searches, asks by id and never downloads from other hosts", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).startsWith("https://pixabay.com/api/")) {
      return new Response(JSON.stringify({ totalHits: 30, hits: [{ id: 5, largeImageURL: "https://cdn.pixabay.com/photo/5.jpg", webformatURL: "https://cdn.pixabay.com/photo/5_640.jpg", imageWidth: 1600, imageHeight: 900, user: "Beto", user_id: 2 }] }), { headers: { "content-type": "application/json" } });
    }
    return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), { headers: { "content-type": "image/jpeg" } });
  };
  const bank = pixabayBank({ apiKey: "k", fetchImpl });
  const first = await bank.search("tendido eléctrico");
  await bank.search("tendido eléctrico");
  assert.equal(calls.filter((url) => url.includes("/api/")).length, 1, "la misma búsqueda no se repite en 24 horas");
  assert.match(calls[0], /lang=es/);
  assert.equal(first.more, true);
  assert.equal((await bank.byId("5")).id, "5");
  assert.equal(await bank.byId("../x"), null);
  const downloaded = await bank.download(first.photos[0]);
  assert.equal(downloaded.mime, "image/jpeg");
  await assert.rejects(bank.download({ source: "https://169.254.169.254/latest" }), /no es de Pixabay/);
  await assert.rejects(bank.download({ source: "http://cdn.pixabay.com/a.jpg" }), /no es de Pixabay/);
});

test("which bank: Pixabay with a key, the test bank only locally with the simulated AI", () => {
  assert.equal(photoBank({ PIXABAY_API_KEY: "k" }).name, "Pixabay");
  assert.ok(photoBank({ AI_TEST_CLIENT: "1" }));
  assert.equal(photoBank({ AI_TEST_CLIENT: "1", VERCEL: "1" }), null);
  assert.equal(photoBank({}), null);
  assert.deepEqual([...testPng(4, 4, [1, 2, 3]).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test("missing slots follow the format: a cover if there is none, inner photos for noticia and nota", () => {
  assert.deepEqual(missingSlots({ format: "breve", photos: [] }).map((slot) => slot.key), ["cover"]);
  assert.deepEqual(missingSlots({ format: "noticia", photos: [] }).map((slot) => slot.key), ["cover", "inner:0"]);
  assert.deepEqual(missingSlots({ format: "nota", photos: [{ fileId: "a" }, { fileId: "b" }] }).map((slot) => slot.key), ["inner:0"]);
  assert.deepEqual(missingSlots({ format: "noticia", photos: [{ fileId: "a" }, { fileId: "b" }] }), []);
});

test("illustrate: the AI plans, looks at candidates, picks; photos are stored once, credited and placed", async () => {
  const stored = [];
  const article = { section: "Locales", kicker: "", title: "Corte de luz", summary: "El martes.", format: "nota", body: "Uno.\n\n## Sub\n\nDos.\n\nTres.", photos: [] };
  const result = await illustrate({
    publication: { name: "Diario", zone: "Alta Gracia" },
    article,
    slots: missingSlots(article),
    bank: testBank(),
    ai: { apiKey: "test", createClient: createTestClient },
    avoid: ["pixabay:1001"],
    store: async (photo, downloaded, caption) => {
      stored.push({ id: photo.id, mime: downloaded.mime, caption });
      return { id: `file-${photo.id}`, ...pixabayCredit(photo) };
    },
  });
  // La IA simulada elige la 2.ª candidata de cada lugar; la 1001 estaba usada y no aparece.
  assert.deepEqual(stored.map((item) => item.id), ["1002", "1003", "1004"]);
  assert.deepEqual(result.photos.map((photo) => [photo.slot, photo.after, photo.illustrative]), [["cover", null, true], ["inner:0", 2, true], ["inner:1", 3, true]]);
  assert.equal(result.photos[0].credit, "Fotógrafa 3 en Pixabay");
  assert.match(result.photos[0].caption, /portada \(prueba\)/);
  assert.ok(result.costUsd > 0);
  assert.deepEqual(paragraphs(article.body), ["Uno.", "Dos.", "Tres."]);
});

test("the page puts each photo after its paragraph, with the illustrative mark and credit", () => {
  const html = bodyHtml("Uno.\n\nDos.\n\nTres.", {
    photos: [{ fileId: "b", caption: "Calle", after: 3, credit: "Ana en Pixabay", creditUrl: "https://pixabay.com/users/ana-1/", illustrative: true }, { fileId: "a", caption: "Propia", after: 1 }, { fileId: "c", after: 9 }],
    photoUrl: (id) => `/f/${id}`,
  });
  const order = [...html.matchAll(/<p>([^<]+)<\/p>|src="\/f\/(\w)"/g)].map((match) => match[1] || match[2]);
  assert.deepEqual(order, ["Uno.", "a", "Dos.", "Tres.", "b", "c"]);
  assert.match(html, /Calle <span class="rx-credit">Imagen ilustrativa · Foto: <a href="https:\/\/pixabay\.com\/users\/ana-1\/" target="_blank" rel="nofollow noopener">Ana en Pixabay<\/a><\/span>/);
  assert.doesNotMatch(bodyHtml("Uno.", { photos: [{ fileId: "x", caption: "c", credit: "X", creditUrl: "javascript:alert(1)", after: 1 }] }), /javascript:/);
});
