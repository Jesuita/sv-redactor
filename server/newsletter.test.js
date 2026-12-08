/**
 * El boletín (etapa 6): links firmados, los emails, el envío por Resend; y, contra la base local con los emails en una
 * carpeta de prueba, suscribirse, confirmar, armar, mandar en tandas, seguir al otro día y darse de baja.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildConfirmEmail, buildNewsletterEmail, cleanEmail, defaultSubject, newsletterLink, newsletterToken, verifyNewsletterToken } from "./newsletter.js";
import { emailMissing, emailOutbox, emailReady, sendEmail, senderFor } from "./email.js";

const pub = { id: "p1", slug: "diario", name: "Diario <del> Valle", zone: "Alta Gracia", sections: [{ name: "Locales", color: "#d23a2f" }] };

test("signed links: only for that publication, email and action", () => {
  const token = newsletterToken("p1", "Ana@Mail.com", "confirm", "s");
  assert.ok(verifyNewsletterToken("p1", "ana@mail.com", "confirm", token, "s"));
  assert.ok(!verifyNewsletterToken("p2", "ana@mail.com", "confirm", token, "s"), "otra publicación");
  assert.ok(!verifyNewsletterToken("p1", "ana@mail.com", "unsubscribe", token, "s"), "otra acción");
  assert.ok(!verifyNewsletterToken("p1", "otro@mail.com", "confirm", token, "s"));
  assert.ok(!verifyNewsletterToken("p1", "ana@mail.com", "confirm", "corto", "s"));
  assert.match(newsletterLink("https://rx.app", "p1", "unsubscribe", "ana@mail.com", "s"), /^https:\/\/rx\.app\/api\/public\/newsletter\/unsubscribe\?p=p1&email=ana%40mail\.com&t=[\w-]{32}$/);
  assert.equal(cleanEmail(" ANA@mail.COM "), "ana@mail.com");
  assert.equal(cleanEmail("no-es-email"), "");
});

test("the emails: escaped, with the notes, one-click unsubscribe and plain text", () => {
  const articles = [{ id: "a", title: "Corte <de> luz", summary: "El martes.", section: "Locales", photos: [{ fileId: "f" }] }];
  const mail = buildNewsletterEmail({ pub, subject: defaultSubject(pub, articles), intro: "Hola:\n\nDos notas.", articles, link: (article) => `https://rx.app/s/diario/${article.id}`, photoUrl: (id) => `https://rx.app/api/public/files/${id}`, unsubscribeUrl: "https://rx.app/baja" });
  assert.equal(mail.subject, "Diario <del> Valle · Corte <de> luz");
  assert.match(mail.html, /Diario &lt;del&gt; Valle/);
  assert.match(mail.html, /Corte &lt;de&gt; luz/);
  assert.match(mail.html, /src="https:\/\/rx\.app\/api\/public\/files\/f"/);
  assert.match(mail.html, /color:#d23a2f">Locales/);
  assert.match(mail.html, /Darme de baja del boletín/);
  assert.deepEqual(mail.headers, { "List-Unsubscribe": "<https://rx.app/baja>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  assert.match(mail.text, /Hola:\n\nDos notas\.\n\nCorte <de> luz\nEl martes\.\nhttps:\/\/rx\.app\/s\/diario\/a/);
  assert.match(buildConfirmEmail({ pub, confirmUrl: "https://rx.app/c" }).html, /Confirmar mi suscripción/);
});

test("sending: by Resend with the publication as sender, or to a folder in local tests", async () => {
  assert.equal(emailReady({}), false);
  assert.match(emailMissing({}), /RESEND_API_KEY y EMAIL_FROM/);
  assert.equal(emailMissing({ RESEND_API_KEY: "k", EMAIL_FROM: "boletin@rx.com" }), "");
  assert.equal(emailOutbox({ EMAIL_TEST_OUTBOX: "x", VERCEL: "1" }), "", "en Vercel nunca a una carpeta");
  assert.equal(senderFor('Diario "X"\n', { EMAIL_FROM: "RedactIA <boletin@rx.com>" }), '"Diario X" <boletin@rx.com>');
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ id: "re_1" }), { status: 200 });
  };
  const env = { RESEND_API_KEY: "k", EMAIL_FROM: "boletin@rx.com" };
  assert.deepEqual(await sendEmail({ to: "ana@mail.com", subject: "S", html: "<p>h</p>", text: "t", fromName: "Diario", replyTo: "red@diario.com", headers: { "List-Unsubscribe": "<x>" } }, { env, fetchImpl }), { ok: true, id: "re_1" });
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.equal(calls[0].headers.authorization, "Bearer k");
  assert.deepEqual(calls[0].body.to, ["ana@mail.com"]);
  assert.equal(calls[0].body.from, '"Diario" <boletin@rx.com>');
  assert.equal(calls[0].body.reply_to, "red@diario.com");
  const failing = async () => new Response(JSON.stringify({ message: "domain is not verified" }), { status: 403 });
  assert.deepEqual(await sendEmail({ to: "a@b.co", subject: "S" }, { env, fetchImpl: failing }), { ok: false, error: "domain is not verified" });
  assert.equal((await sendEmail({ to: "a@b.co" }, { env: {} })).ok, false);
});

const URL_OK = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "");

test("newsletter by the API: subscribe, confirm, compose, send in batches, continue, unsubscribe", { skip: !URL_OK && "DATABASE_URL no es local" }, async (t) => {
  const outbox = await mkdtemp(path.join(tmpdir(), "rx-outbox-"));
  Object.assign(process.env, { DATABASE_SCHEMA: "redactia_test_newsletter", AI_TEST_CLIENT: "1", AI_TEST_DELAY_MS: "0", EMAIL_TEST_OUTBOX: outbox, NEWSLETTER_DAILY_LIMIT: "2", CRON_SECRET: "cron-de-prueba" });
  for (const name of ["ANTHROPIC_API_KEY", "VERCEL", "RESEND_API_KEY", "EMAIL_FROM", "PUBLIC_ORIGIN"]) delete process.env[name];
  const db = await import("./db.js");
  const { handleRequest } = await import("./app.js");
  const { hashPassword } = await import("./auth.js");
  await db.getPool().query("drop schema if exists redactia_test_newsletter cascade");
  await db.ensureSchema();
  const diario = await db.createPublication({ slug: "diario", name: "Diario", domain: "", language: "es-AR", voice: "", audience: "", zone: "Alta Gracia", styleRules: "", sections: [{ name: "Locales", color: "#d23a2f" }] });
  const editor = await db.createUser({ email: "ed@t.test", name: "Edi", passwordHash: await hashPassword("clave-larga-123") });
  await db.setMembership(diario.id, editor.id, "admin");
  const server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.close();
    await db.closePool();
    await rm(outbox, { recursive: true, force: true });
  });
  const response = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ed@t.test", password: "clave-larga-123" }) });
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const as = async (method, pathName, body) => {
    const res = await fetch(base + pathName, { method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const inbox = async () => Promise.all((await readdir(outbox)).sort().map(async (name) => JSON.parse(await readFile(path.join(outbox, name), "utf8"))));
  const P = `/api/publications/${diario.id}`;

  // Dos notas publicadas.
  for (const text of ["Corte de luz el martes.", "Abre la biblioteca."]) {
    const material = (await as("POST", `${P}/materials`, { text })).data.material;
    const article = (await as("POST", `${P}/materials/${material.id}/write`, {})).data.article;
    await as("POST", `${P}/articles/${article.id}/status`, { status: "published" });
  }

  // Suscribirse desde la página: llega el email para confirmar, con la publicación como remitente.
  const subscribe = (email, ip, extra = {}) => fetch(`${base}/api/public/newsletter/subscribe`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ publication: "diario", email, ...extra }) });
  assert.equal((await subscribe("no-es-email", "1.1.1.1")).status, 400);
  assert.deepEqual(await (await subscribe("Ana@Mail.com", "1.1.1.2")).json(), { ok: true, status: "pending" });
  await subscribe("ana@mail.com", "1.1.1.3");
  assert.equal((await inbox()).length, 1, "pedirlo dos veces seguidas no manda dos emails");
  assert.deepEqual(await (await subscribe("robot@spam.com", "1.1.1.4", { website: "x" })).json(), { ok: true });
  const [confirmMail] = await inbox();
  assert.deepEqual(confirmMail.to, ["ana@mail.com"]);
  assert.equal(confirmMail.from, '"Diario" <boletin@redactia.test>');
  assert.match(confirmMail.subject, /Confirmá tu suscripción al boletín de Diario/);
  const confirmUrl = confirmMail.text.match(/https?:\/\/\S+confirm\S+/)[0];
  assert.equal((await fetch(confirmUrl.replace(/t=[\w-]+/, "t=falso"))).status, 400);
  const confirmed = await fetch(confirmUrl);
  assert.equal(confirmed.status, 200);
  assert.match(await confirmed.text(), /¡Listo, ya estás suscripto!/);
  const welcome = (await inbox()).at(-1);
  assert.match(welcome.subject, /Bienvenido al boletín de Diario/);
  assert.match(welcome.html, /Abre la biblioteca/);
  await fetch(confirmUrl);
  assert.equal((await inbox()).length, 2, "confirmar de nuevo no repite la bienvenida");
  // Dos más, confirmadas directo, y la web de la publicación suma una con su clave.
  await db.askSubscription(diario.id, "beto@mail.com");
  await db.setSubscriberStatus(diario.id, "beto@mail.com", "active");
  const key = (await as("POST", `${P}/api-keys`, { name: "Web" })).data.key;
  const fromSite = await fetch(`${base}/api/v1/newsletter/subscribe`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ email: "carla@mail.com" }) });
  assert.equal((await fromSite.json()).status, "pending");
  await db.setSubscriberStatus(diario.id, "carla@mail.com", "active");

  // La pestaña Boletín: cuentas, notas para elegir, entrada con la IA, prueba.
  await as("PUT", `${P}/newsletter/settings`, { replyTo: "Redaccion@Diario.com" });
  const panel = (await as("GET", `${P}/newsletter`)).data;
  assert.deepEqual(panel.counts, { active: 3, pending: 0, unsubscribed: 0 });
  assert.equal(panel.candidates.length, 2);
  assert.equal(panel.replyTo, "redaccion@diario.com");
  assert.equal(panel.emailReady, true);
  const articleIds = panel.candidates.map((article) => article.id);
  const intro = await as("POST", `${P}/newsletter/intro`, { articleIds });
  assert.match(intro.data.intro, /2 notas/);
  assert.equal(intro.data.subject, "Lo que pasó estos días (prueba)");
  assert.equal((await as("POST", `${P}/newsletter/test`, { articleIds, intro: intro.data.intro })).data.to, "ed@t.test");
  const testMail = (await inbox()).at(-1);
  assert.match(testMail.subject, /^\[Prueba\] Diario · /);
  assert.equal(testMail.reply_to, "redaccion@diario.com");
  assert.equal((await as("POST", `${P}/newsletter/send`, { articleIds: [] })).status, 400);

  // Mandar: el límite diario es 2 (con la prueba, ya salió 0 del boletín: las pruebas no cuentan).
  const sent = await as("POST", `${P}/newsletter/send`, { articleIds, subject: "Número 1", intro: intro.data.intro });
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.data.batch, { sent: 2, failed: 0, remaining: 1, limitReached: true });
  assert.equal(sent.data.issue.status, "sending");
  const issueMail = (await inbox()).find((mail) => mail.subject === "Número 1");
  assert.match(issueMail.html, /\?utm_source=boletin&amp;utm_medium=email&amp;utm_campaign=\d{4}-\d{2}-\d{2}/);
  assert.equal(issueMail.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal((await as("POST", `${P}/newsletter/send`, { articleIds })).status, 409, "uno por vez");
  assert.deepEqual((await as("POST", `${P}/newsletter/issues/${sent.data.issue.id}/continue`, {})).data.batch, { sent: 0, failed: 0, remaining: 1, limitReached: true }, "hoy ya no sale más");

  // Al otro día, la tarea diaria sigue (con la clave de la tarea).
  assert.equal((await fetch(`${base}/api/cron/newsletter`)).status, 401);
  await db.query("update newsletter_deliveries set sent_at = now() - interval '25 hours'");
  const cron = await (await fetch(`${base}/api/cron/newsletter`, { headers: { authorization: "Bearer cron-de-prueba" } })).json();
  assert.deepEqual(cron.results.map((result) => [result.sent, result.remaining]), [[1, 0]]);
  const history = (await as("GET", `${P}/newsletter`)).data.issues;
  assert.deepEqual([history[0].status, history[0].sent, history[0].recipients], ["sent", 3, 3]);
  assert.equal((await as("GET", `${P}/newsletter`)).data.sinceLast, false, "después de mandarlo, no hay notas nuevas desde el último");

  // Darse de baja: con el link (GET) y con el "un clic" de Gmail (POST de formulario).
  const unsubscribeUrl = issueMail.headers["List-Unsubscribe"].slice(1, -1);
  const who = new URL(unsubscribeUrl).searchParams.get("email");
  const oneClick = await fetch(unsubscribeUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
  assert.equal(oneClick.status, 200);
  assert.equal((await db.findSubscriber(diario.id, who)).status, "unsubscribed");
  await as("POST", `${P}/newsletter/unsubscribe`, { email: "carla@mail.com" });
  assert.deepEqual((await as("GET", `${P}/newsletter`)).data.counts, { active: 1, pending: 0, unsubscribed: 2 });

  // La página pública tiene la caja del boletín.
  assert.match(await (await fetch(`${base}/s/diario`)).text(), /<section class="rx-newsletter" id="boletin" data-publication="diario">/);
});
