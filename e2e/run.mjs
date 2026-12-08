/**
 * Prueba de navegador del panel (etapas 0 y 1): Chrome de verdad contra un servidor local con su propio esquema
 * (redactia_e2e), que se borra y se arma de nuevo en cada corrida, y con la IA simulada (server/ai-test-client.js).
 * Nunca contra una base de afuera ni contra la IA de verdad.
 *
 *   npm run e2e            (E2E_HEADED=1 para ver el navegador)
 *
 * Deja capturas en e2e/out/.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "e2e", "out");
const PORT = 3021;
const BASE = `http://127.0.0.1:${PORT}`;
const SCHEMA = "redactia_e2e";
fs.mkdirSync(OUT, { recursive: true });
// Los emails no se mandan: quedan como archivos en esta carpeta (server/email.js).
const OUTBOX = path.join(OUT, "outbox");
fs.rmSync(OUTBOX, { recursive: true, force: true });
const inbox = () => (fs.existsSync(OUTBOX) ? fs.readdirSync(OUTBOX).sort().map((name) => JSON.parse(fs.readFileSync(path.join(OUTBOX, name), "utf8"))) : []);

if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || "")) {
  console.error("DATABASE_URL no es local: las pruebas de navegador solo corren contra la base de esta compu.");
  process.exit(1);
}
const CHROME = [process.env.E2E_CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"]
  .filter(Boolean)
  .find((candidate) => fs.existsSync(candidate));
if (!CHROME) {
  console.error("No encontré Chrome. Indicá su ruta en E2E_CHROME.");
  process.exit(1);
}

// Base limpia, sin usuarios: el superadmin se crea desde la página con el código de instalación.
process.env.DATABASE_SCHEMA = SCHEMA;
const db = await import("../server/db.js");
await db.getPool().query(`drop schema if exists ${SCHEMA} cascade`);
await db.ensureSchema();
const SETUP_CODE = "codigo de la prueba";
const SUPER_PASSWORD = "nube faro queso tigre";

const server = spawn(process.execPath, ["server/dev.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATABASE_SCHEMA: SCHEMA, PUBLIC_ORIGIN: BASE, AI_TEST_CLIENT: "1", ANTHROPIC_API_KEY: "", PIXABAY_API_KEY: "", RESEND_API_KEY: "", EMAIL_FROM: "", EMAIL_TEST_OUTBOX: OUTBOX, CLOUDINARY_URL: "", SETUP_CODE }, stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve, reject) => {
  server.stdout.on("data", (chunk) => String(chunk).includes("RedactIA en") && resolve());
  server.on("exit", (code) => reject(new Error(`El servidor se cerró (${code}).`)));
});

let failures = 0;
const errors = [];
const check = (ok, label) => {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}`);
  if (!ok) failures += 1;
};
const watch = (page, tag) => {
  page.on("pageerror", (error) => errors.push(`${tag}: ${error.message}`));
  return page;
};
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: !process.env.E2E_HEADED });
try {
  // El superadmin entra y crea la publicación.
  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await adminCtx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = watch(await adminCtx.newPage(), "super");
  await page.goto(BASE);

  // Primer usuario: código, nombre, email y una contraseña que pase el indicador.
  await page.waitForSelector("#setup");
  check(true, "sin usuarios: muestra la pantalla para crear el primero");
  await page.fill("#code", "otro código");
  await page.fill("#name", "Súper");
  await page.fill("#email", "super@redactia.test");
  await page.fill("#password", "Super2026!!");
  check((await page.getAttribute(".pw-meter", "data-score")) === "0" && (await page.textContent(".pw-problems")).includes("nombre"), "el indicador marca muy débil una contraseña con el nombre");
  await page.click("#setup button[type=submit]");
  await page.waitForSelector(".notice.error");
  check((await page.textContent(".notice.error")).includes("todavía no alcanza"), "no deja mandar una contraseña débil");
  await page.fill("#password", SUPER_PASSWORD);
  check(Number(await page.getAttribute(".pw-meter", "data-score")) >= 3, "una frase larga marca buena o muy buena");
  check((await page.locator(".notice.error").count()) === 0, "el aviso de contraseña débil se va solo cuando ya alcanza");
  await shot(page, "00-primer-usuario");
  await page.click("[data-pw-toggle]");
  check((await page.getAttribute("#password", "type")) === "text", "el ojito deja ver la contraseña");
  await page.click("#setup button[type=submit]");
  await page.waitForSelector(".notice.error:has-text('código')");
  check(page.url().endsWith("/") && (await page.locator("#setup").count()) === 1, "código equivocado: avisa y no saca de la pantalla");
  await page.fill("#code", SETUP_CODE);
  await page.click("#setup button[type=submit]");
  await page.waitForSelector("text=Todavía no hay publicaciones");
  check(true, "con el código correcto crea el superadmin y entra");
  await page.click("#logout");
  await page.waitForSelector("#login");
  check(true, "después del primer usuario, la pantalla de instalación ya no aparece");

  await page.fill("#email", "super@redactia.test");
  await page.fill("#password", "equivocada");
  await page.click("button[type=submit]");
  await page.waitForSelector(".notice.error");
  check((await page.textContent(".notice.error")).includes("no coinciden"), "contraseña equivocada: avisa");
  await page.fill("#password", SUPER_PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForSelector("text=Todavía no hay publicaciones");
  check(true, "superadmin sin publicaciones: ve el aviso para crear la primera");
  await shot(page, "01-vacio");

  await page.click("text=Crear una publicación");
  await page.fill("#name", "Diario del Valle");
  check((await page.inputValue("#slug")) === "diario-del-valle", "la dirección corta se arma sola");
  await page.fill("#zone", "Alta Gracia, Córdoba");
  await page.fill("#audience", "Vecinos de la ciudad y la región.");
  await page.fill("#voice", "Directa y cercana.");
  await page.fill("#styleRules", "No adjetivar.\nAtribuir siempre.");
  await page.click("#addsection");
  await page.locator(".section-row").last().locator("[data-name]").fill("Turismo");
  // El color se puede pegar como código.
  await page.locator(".section-row").last().locator("[data-hex]").fill("c2410c");
  check((await page.locator(".section-row").last().locator("input[type=color]").inputValue()) === "#c2410c", "pegar el código del color cambia el cuadrito");
  await page.locator(".section-row").first().locator("[data-remove]").click();
  await page.click("button[type=submit]");
  await page.waitForURL(/\/p\/[0-9a-f-]{36}\/configuracion$/);
  check((await page.inputValue("#zone")) === "Alta Gracia, Córdoba", "creada: abre su configuración con lo cargado");
  const sections = await page.locator(".section-row [data-name]").evaluateAll((inputs) => inputs.map((input) => input.value));
  check(sections[0] === "Política" && sections.at(-1) === "Turismo" && sections.length === 8, "secciones: quitar y agregar");
  await shot(page, "02-configuracion");

  // Guardar con el botón girando mientras trabaja.
  await page.fill("#voice", "Directa, cercana y sin solemnidad.");
  const save = page.locator("#pubform button[type=submit]");
  await page.route("**/api/publications/*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await save.click();
  check((await save.getAttribute("aria-busy")) === "true", "el botón Guardar gira mientras guarda");
  await page.waitForSelector(".notice.ok");
  await page.unroute("**/api/publications/*");
  check((await page.textContent(".notice.ok")).includes("quedaron guardados"), "guardar: confirma");
  await page.fill("#name", "");
  await page.locator("#name").evaluate((input) => input.removeAttribute("required"));
  await page.click("#pubform button[type=submit]");
  await page.waitForSelector(".notice.error");
  check((await page.textContent(".notice.error")).includes("nombre"), "sin nombre: muestra el error");
  await page.reload();
  check((await page.inputValue("#voice")) === "Directa, cercana y sin solemnidad.", "lo guardado sigue después de recargar");

  // Tope de IA por mes: lo pone el superadmin (quien paga la IA).
  await page.waitForSelector("#ailimit #limitusd");
  await page.fill("#limitusd", "3");
  await page.click("#ailimit button[type=submit]");
  await page.waitForSelector("#limitmsg.ok");
  check((await page.textContent("#ailimit")).includes("hasta USD 3.00 por mes"), "tope de IA: el superadmin lo pone y se ve");
  await page.fill("#limitusd", "0");
  await page.click("#ailimit button[type=submit]");
  await page.waitForSelector("#ailimit >> text=no tiene tope");

  // La redacción, vacía.
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector("h2:has-text('Nuevo material')");
  check((await page.textContent("main")).includes("Nada para revisar."), "redacción: arranca vacía");

  // Invitar a una redactora.
  await page.click(".tabs >> text=Equipo");
  await page.waitForSelector("text=Invitar a alguien");
  await page.fill("#invemail", "carla@redactia.test");
  await page.selectOption("#invrole", "redactor");
  await page.click("#invite button[type=submit]");
  await page.waitForSelector("#link");
  const link = await page.inputValue("#link");
  check(link.startsWith(`${BASE}/aceptar?token=`), "la invitación da un link para mandar");
  const inviteMail = fs.readdirSync(OUTBOX).map((name) => JSON.parse(fs.readFileSync(path.join(OUTBOX, name), "utf8"))).find((mail) => mail.to[0] === "carla@redactia.test" && /invit/.test(mail.subject));
  check(Boolean(inviteMail?.text.includes(link)) && (await page.textContent("#invlink .notice")).includes("le mandamos la invitación por email"), "la invitación también sale por email, con el mismo link");
  const wa = await page.getAttribute("#wa", "href");
  check(wa.startsWith("https://wa.me/?text=") && decodeURIComponent(wa).includes(link), "botón de WhatsApp con el link escrito");
  await shot(page, "03b-invitacion");
  await page.click("#copy");
  const copied = await page.waitForSelector("#copy:has-text('¡Copiado!')", { timeout: 3000 }).then(() => true, () => false);
  check(copied && (await page.evaluate(() => navigator.clipboard.readText())) === link, "copiar el link");
  check((await page.locator("text=Invitaciones sin aceptar").count()) === 1, "queda en invitaciones sin aceptar");
  await shot(page, "03-equipo-invitacion");

  // Carla acepta desde otro navegador.
  const carlaCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const carla = watch(await carlaCtx.newPage(), "carla");
  await carla.goto(link);
  await carla.waitForSelector("text=Te invitaron a");
  check((await carla.textContent(".lead")).includes("Diario del Valle"), "la invitación dice a qué publicación");
  await shot(carla, "04-aceptar-celular");
  await carla.fill("#name", "Carla");
  await carla.fill("#password", "corta");
  await carla.click("button[type=submit]");
  await carla.waitForSelector(".notice.error");
  check((await carla.textContent(".notice.error")).includes("no alcanza") && (await carla.textContent(".pw-problems")).includes("llevás 5"), "contraseña corta: avisa cuántos caracteres faltan");
  await carla.fill("#password", "carla12345");
  check((await carla.getAttribute(".pw-meter", "data-score")) === "0", "el indicador marca débil una contraseña con su nombre");
  await carla.click("[data-pw-suggest]");
  const carlaPassword = await carla.inputValue("#password");
  check(/^([a-z]+-){5}\d{2}$/.test(carlaPassword) && (await carla.textContent(".pw-suggestion")).includes(carlaPassword), "Sugerir una contraseña la completa y la muestra para anotarla");
  check(Number(await carla.getAttribute(".pw-meter", "data-score")) >= 3, "la sugerida es fuerte");
  await shot(carla, "04b-aceptar-sugerida-celular");
  await carla.click("button[type=submit]");
  await carla.waitForSelector("h1:has-text('Diario del Valle')");
  check((await carla.locator("h2:has-text('Nuevo material')").count()) === 1, "Carla entra a la redacción");
  check((await carla.locator(".tabs a").allTextContents()).join(",") === "Redacción,Archivo", "una redactora ve Redacción y Archivo, no Configuración ni Equipo");
  check((await carla.locator(".usage").count()) === 0, "una redactora no ve los costos de la IA");
  const deskUrl = carla.url();
  await carla.goto(deskUrl.replace("/inicio", "/equipo"));
  await carla.waitForURL(/\/inicio$/);
  check(true, "entrar a /equipo a mano la devuelve a la redacción");

  // Carla carga material con una foto y un PDF, y la IA escribe la noticia.
  await carla.waitForSelector("#material");
  const photo = await page.screenshot({ type: "jpeg", quality: 70 });
  await carla.fill("#mtext", "Corte de luz el martes en barrio Sur\nLo informó la cooperativa: de 8 a 12.");
  await carla.setInputFiles("#mfiles", [
    { name: "cuadrilla.jpg", mimeType: "image/jpeg", buffer: photo },
    { name: "gacetilla.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") },
  ]);
  check((await carla.locator(".file-pill").count()) === 2, "los archivos elegidos se ven antes de mandar");
  await shot(carla, "05-material-celular");
  await carla.click("[data-write]");
  check((await carla.getAttribute("[data-write]", "aria-busy")) === "true", "Escribir la noticia gira mientras trabaja");
  const writing = await carla.waitForSelector("#writing:not([hidden]), #msg.error", { timeout: 15000 }).catch(async (error) => {
    await shot(carla, "debug-writing");
    console.log("URL:", carla.url(), "| main:", (await carla.textContent("main")).slice(0, 300).replace(/\s+/g, " "));
    throw error;
  });
  check((await writing.getAttribute("id")) === "writing", `avisa que la IA está escribiendo ${await carla.textContent("#msg").catch(() => "")}`);
  await carla.waitForURL(/\/nota\/[0-9a-f-]{36}$/, { timeout: 30000 });
  await carla.waitForSelector("#title");
  check((await carla.inputValue("#title")).includes("Corte de luz el martes en barrio Sur"), "la nota sale del material");
  check((await carla.textContent(".status")) === "Borrador", "la nota nueva es un borrador");
  check((await carla.locator("#checklist li").count()) === 2, "trae lo que falta confirmar");
  check((await carla.locator(".note-photo").count()) === 1 && (await carla.locator(".note-photo .badge:has-text('Portada')").count()) === 1, "la foto del material quedó como portada");
  check((await carla.locator("[data-status=published]").count()) === 0, "una redactora no puede publicar");
  await shot(carla, "06-nota-celular");

  // Corrige, confirma un dato y la manda a revisión.
  await carla.fill("#title", "Corte de luz el martes en barrio Sur, de 8 a 12");
  await carla.locator("#checklist input").first().check();
  await carla.locator(".note-photo [data-caption]").first().fill("La cuadrilla de la cooperativa.");
  await carla.click("#save");
  await carla.waitForSelector("text=la nota quedó guardada");
  check((await carla.inputValue("#title")) === "Corte de luz el martes en barrio Sur, de 8 a 12", "guardar la nota");
  check((await carla.locator("#checklist input:checked").count()) === 1, "lo confirmado queda tildado");
  await carla.click("[data-status=review]");
  await carla.waitForSelector(".status:has-text('Para revisar')");
  check(true, "mandar a revisión");
  const noteUrl = carla.url();

  // Material para después, y descartarlo.
  await carla.goto(deskUrl);
  await carla.waitForSelector("#material");
  await carla.fill("#mtext", "Rumor: cierra la panadería de la esquina");
  await carla.click("[data-save]");
  await carla.waitForSelector("text=quedó guardado para después");
  check((await carla.locator(".list-card:has-text('Material sin usar') .items li").count()) === 1, "el material guardado espera en la bandeja");
  await carla.click("text=Rumor: cierra la panadería");
  await carla.waitForSelector("#write");
  carla.once("dialog", (dialog) => dialog.accept());
  await carla.click("#discard");
  await carla.waitForSelector("#material");
  check((await carla.locator(".list-card:has-text('Material sin usar') .items li").count()) === 0, "descartar material");

  // El editor (el superadmin) la revisa: pide otros títulos y la publica.
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector(".list-card:has-text('Para revisar') .items li");
  check((await page.textContent(".usage")).includes("1 pedido"), "el administrador ve lo que gastó la IA");
  await page.click(".list-card:has-text('Para revisar') .items a");
  await page.waitForSelector("#revise");
  await page.click("[data-quick=titulos]");
  await page.waitForSelector("text=la IA hizo el cambio", { timeout: 30000 });
  check((await page.inputValue("#title")).startsWith("Otro título"), "la IA propone otros títulos");
  check((await page.locator(".title-options .option:has-text('de 8 a 12')").count()) === 1, "el título anterior queda para elegir");
  await page.click(".title-options .option:has-text('de 8 a 12')");
  check((await page.inputValue("#title")) === "Corte de luz el martes en barrio Sur, de 8 a 12", "elegir otro título con un toque");
  check((await page.locator("#checklist input:checked").count()) === 1, "lo confirmado sigue confirmado después de la IA");
  await page.fill("#newconfirm", "Chequear el horario con la cooperativa.");
  await page.click("#addconfirm");
  check((await page.locator("#checklist input:not(:checked)").count()) === 1, "agregar algo para confirmar");
  let asked = "";
  page.once("dialog", (dialog) => ((asked = dialog.message()), dialog.accept()));
  await page.click("[data-status=published]");
  await page.waitForSelector(".status:has-text('Publicada')");
  check(/sin confirmar/.test(asked), "publicar con datos sin confirmar pide confirmación");
  check((await page.inputValue("#title")) === "Corte de luz el martes en barrio Sur, de 8 a 12" && (await page.locator("#checklist li").count()) === 2, "publicar guarda los cambios pendientes");
  await page.click("#copy");
  await page.waitForSelector("#copy:has-text('¡Copiada!')");
  const copiedNote = await page.evaluate(() => navigator.clipboard.readText());
  check(copiedNote.includes("Corte de luz el martes en barrio Sur, de 8 a 12") && copiedNote.includes("Qué se sabe"), "copiar la nota");
  await shot(page, "07-nota-publicada");

  // Vista previa: la nota como en la página pública, con lo que está escrito en el editor.
  await page.fill("#kicker", "Servicios");
  await page.click("#preview");
  await page.waitForSelector(".preview-overlay .rx-title");
  check((await page.textContent(".preview-overlay .rx-title")) === "Corte de luz el martes en barrio Sur, de 8 a 12" && (await page.textContent(".preview-overlay .rx-kicker")) === "Servicios", "vista previa con lo que está en el editor");
  check((await page.locator(".preview-overlay .rx-cover img").count()) === 1 && (await page.locator(".preview-overlay .rx-body h2").count()) >= 1, "vista previa: portada y subtítulos");
  check((await page.textContent(".preview-overlay .rx-highlight")) === "Solo lo que dice el material: la IA no agrega datos" && (await page.locator(".preview-overlay .rx-end").count()) === 1, "vista previa: la frase destacada que propuso la IA y el ■ final");
  await shot(page, "07b-vista-previa");
  await page.keyboard.press("Escape");
  check((await page.locator(".preview-overlay").count()) === 0, "la vista previa se cierra con Escape");
  await page.click("#save");
  await page.waitForSelector("text=la nota quedó guardada");
  const publicUrl = await page.getAttribute(".public-link a", "href");
  check(/^\/s\/[a-z0-9-]+\/[0-9a-f-]{36}-corte-de-luz/.test(publicUrl || ""), "la nota publicada dice dónde verla");

  // Para redes (etapa 6): textos para cada red con el link de la nota, e imagen cuadrada o vertical.
  await page.click("#socialmake");
  await page.waitForSelector("text=los posteos están preparados", { timeout: 30000 });
  check((await page.$eval("#socialcanvas", (canvas) => [canvas.width, canvas.height].join("x"))) === "1080x1080", "la imagen para redes, cuadrada");
  await page.selectOption("#socialformat", "story");
  check((await page.$eval("#socialcanvas", (canvas) => canvas.height)) === 1920, "y vertical, para historias");
  await page.click("[data-channel=facebook]");
  await page.click("#socialcopy");
  const facebookText = await page.evaluate(() => navigator.clipboard.readText());
  check(facebookText.includes(`${BASE}${publicUrl}?utm_source=facebook&utm_medium=social`), "copiar el texto de Facebook trae el link a la nota");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#socialdownload")]);
  check(/-story\.jpg$/.test(download.suggestedFilename()), "descargar la imagen");
  await page.fill("[data-text=facebook]", "Texto propio {link}");
  await page.click("#socialsave");
  await page.waitForSelector("text=los textos quedaron guardados");
  await shot(page, "07c-para-redes");
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector(".list-card:has-text('Publicadas') .items li");
  check((await page.textContent(".list-card:has-text('Publicadas')")).includes("publicó Súper"), "la lista dice quién publicó");
  check((await page.textContent(".usage")).includes("3 pedidos"), "cada pedido a la IA se cuenta (escribir, otros títulos, posteos)");
  await shot(page, "08-redaccion");

  // El archivo: buscador y filtros.
  await page.click(".tabs >> text=Archivo");
  await page.waitForSelector(".archive-item");
  check((await page.locator(".archive-item").count()) === 1 && (await page.locator(".archive-item .archive-public").count()) === 1, "el archivo lista las notas y la publicada tiene su link");
  check(await page.locator("#more").isHidden(), "sin más notas no aparece «Ver más»");
  await page.fill("#aq", "LUZ martes");
  await page.click("#filters button[type=submit]");
  await page.waitForURL(/archivo\?q=LUZ/);
  await page.waitForSelector("#count:has-text('1 nota')");
  check(true, "buscar en el archivo (sin importar mayúsculas)");
  await page.selectOption("#aestado", "draft");
  await page.click("#filters button[type=submit]");
  await page.waitForSelector("#count:has-text('No hay notas')");
  check((await page.locator(".archive-item").count()) === 0, "filtrar por estado");
  await page.click("#clear");
  await page.waitForURL(/archivo$/);
  await page.waitForSelector(".archive-item");
  check((await page.inputValue("#aq")) === "", "limpiar los filtros");
  await shot(page, "08b-archivo");

  // La página pública, sin sesión: la portada, el buscador y la nota, con noindex.
  const visitor = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(), "lector");
  const home = await visitor.goto(BASE + publicUrl.split("/").slice(0, 3).join("/"));
  check(home.status() === 200 && (await home.headerValue("x-robots-tag")) === "noindex, nofollow", "la página pública responde, con noindex");
  await visitor.waitForSelector(".rx-card");
  check((await visitor.textContent(".rx-card-title")) === "Corte de luz el martes en barrio Sur, de 8 a 12", "la portada muestra la nota publicada");
  await shot(visitor, "09-pagina-publica");
  await visitor.fill(".rx-search input[name=q]", "panaderia");
  await visitor.click(".rx-search button");
  await visitor.waitForSelector(".rx-empty");
  check(true, "buscar en la página pública");
  await visitor.goto(BASE + publicUrl);
  await visitor.waitForSelector(".rx-title");
  check((await visitor.textContent(".rx-kicker")) === "Servicios", "la nota pública tiene lo último guardado");
  check(await visitor.$eval(".rx-cover img", (img) => img.complete && img.naturalWidth > 0), "la foto de portada se ve sin sesión");
  const ogImage = await visitor.getAttribute("meta[property='og:image']", "content");
  const shareImage = ogImage ? await fetch(ogImage) : null;
  check(shareImage?.status === 200 && shareImage.headers.get("content-type") === "image/jpeg", "la nota tiene su imagen para compartir (1200 × 630)");
  check((await visitor.getAttribute(".rx-share-whatsapp", "href")).startsWith("https://wa.me/?text=") && (await visitor.isVisible(".rx-share-copy")), "botones para compartir: WhatsApp, redes y copiar el link");
  check((await visitor.locator(".rx-highlight").count()) === 1, "la nota pública tiene su frase destacada");

  // Opiniones (etapa 6): el lector vota, da ♥ y deja un comentario, que espera a la redacción.
  await visitor.click("[data-react=yes]");
  await visitor.waitForSelector("[data-react=yes][aria-pressed=true]");
  await visitor.click("[data-react=like]");
  await visitor.waitForSelector("[data-react=like][aria-pressed=true]");
  check((await visitor.textContent("[data-count=yes]")) === "1" && (await visitor.textContent("[data-count=like]")) === "1", "el lector dice que le sirvió y da ♥");
  await visitor.fill(".rx-comment-form [name=name]", "Marta");
  await visitor.fill(".rx-comment-form [name=text]", "¿Hasta qué hora dura el corte?");
  await visitor.click(".rx-comment-form button");
  await visitor.waitForSelector(".rx-comment-msg.ok");
  check((await visitor.locator(".rx-comments li").count()) === 0, "el comentario queda esperando a la redacción");
  await shot(visitor, "10b-opiniones");

  // Boletín (etapa 6): el lector se suscribe desde la nota y confirma con el link del email.
  await visitor.fill(".rx-newsletter [name=email]", "marta@vecinos.test");
  await visitor.click(".rx-newsletter button");
  await visitor.waitForSelector(".rx-newsletter-msg.ok");
  check((await visitor.textContent(".rx-newsletter-msg")).includes("marta@vecinos.test"), "suscribirse al boletín: avisa que revise su email");
  const confirmMail = inbox().find((mail) => mail.to[0] === "marta@vecinos.test");
  check(Boolean(confirmMail) && confirmMail.from.startsWith('"Diario del Valle"'), "llega el email para confirmar, de la publicación");
  await visitor.goto(confirmMail.text.match(/https?:\/\/\S+confirm\S+/)[0]);
  await visitor.waitForSelector("text=ya estás suscripto");
  check(inbox().some((mail) => mail.to[0] === "marta@vecinos.test" && /Bienvenido/.test(mail.subject)), "al confirmar, llega la bienvenida");
  await shot(visitor, "10c-boletin-confirmado");
  await shot(visitor, "10-nota-publica");
  await visitor.context().close();

  // Fotos (etapa 3a): una noticia sin fotos en el material; la IA busca las ilustrativas sola al abrirla.
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector("#material");
  await page.fill("#mtext", "Reasfaltan la avenida principal desde el lunes.\nLo informó el municipio.");
  await page.click("summary:has-text('Opciones para la IA')");
  await page.selectOption("#mformat", "noticia");
  await page.click("[data-write]");
  await page.waitForSelector("text=la IA sumó 2 fotos ilustrativas", { timeout: 30000 });
  check((await page.locator(".note-photo").count()) === 2 && (await page.locator(".note-photo .rx-credit:has-text('Imagen ilustrativa')").count()) === 2, "sin fotos en el material, la IA suma la portada y una de adentro, marcadas como ilustrativas");
  check((await page.inputValue(".note-photo:nth-child(2) [data-after]")) === "2", "la foto de adentro va después del párrafo que eligió la IA");
  check(new URL(page.url()).search === "", "la dirección queda limpia (no vuelve a buscar al recargar)");
  // La biblioteca: una foto que ya tiene la publicación (la del corte de luz).
  await page.click("[data-picker=library]");
  await page.waitForSelector(".picker-grid .pick");
  const libraryCount = await page.locator(".picker-grid .pick").count();
  await page.locator(".picker-grid .pick:not(:has(.pick-tag))").first().click();
  await page.waitForSelector(".picker-overlay", { state: "detached" });
  check(libraryCount >= 3 && (await page.locator(".note-photo").count()) === 3, "agregar una foto de la biblioteca");
  // Pixabay (el banco de prueba): buscar y elegir.
  await page.click("[data-picker=bank]");
  await page.fill("#banksearch input", "asfalto");
  await page.click("#banksearch button");
  await page.waitForSelector(".picker-grid .pick[data-bank]");
  await page.locator(".picker-grid .pick[data-bank]").nth(5).click();
  await page.waitForSelector(".picker-overlay", { state: "detached" });
  check((await page.locator(".note-photo").count()) === 4 && (await page.locator(".note-photo:last-child .rx-credit").textContent()).includes("en Pixabay"), "elegir una foto de Pixabay: llega con su crédito");
  // La propia de portada, en otro lugar la ilustrativa; guardar.
  await page.click(".note-photo:nth-child(3) [data-cover]");
  check((await page.locator(".note-photo:first-child .rx-credit").count()) === 0, "una foto propia pasa a ser la portada");
  await page.selectOption(".note-photo:nth-child(2) [data-after]", "1");
  await page.click(".note-photo:last-child [data-remove]");
  await page.click("#save");
  await page.waitForSelector("text=la nota quedó guardada");
  check((await page.locator(".note-photo").count()) === 3 && (await page.inputValue(".note-photo:nth-child(2) [data-after]")) === "1", "guardar el orden, el lugar y lo que se sacó");
  await page.click("#preview");
  await page.waitForSelector(".preview-overlay .rx-title");
  const previewOrder = await page.$$eval(".preview-overlay .rx-body > *", (nodes) => nodes.map((node) => node.tagName));
  check(previewOrder[0] === "P" && previewOrder[1] === "FIGURE", "en la vista previa, la foto va después del párrafo elegido");
  check((await page.locator(".preview-overlay figcaption:has-text('Imagen ilustrativa')").count()) === 2, "la vista previa muestra la marca y el crédito");
  await shot(page, "11-fotos-vista-previa");
  await page.keyboard.press("Escape");
  await shot(page, "11b-fotos-editor");

  // Configuración: Policiales sin fotos ilustrativas.
  await page.click(".tabs >> text=Configuración");
  await page.waitForSelector("#sections");
  const stock = await page.$$eval(".section-row", (rows) => rows.map((row) => `${row.querySelector("[data-name]").value}:${row.querySelector("[data-stock]").checked}`));
  check(stock.includes("Policiales:false") && stock.includes("Política:true"), `Policiales no usa fotos ilustrativas; las demás sí (${stock.join(", ")})`);

  // Sitio (etapa 3b): la página pública y una clave de la API para la web de la publicación.
  await page.click(".tabs >> text=Sitio");
  await page.waitForSelector("#newkey");
  check((await page.locator("#nokeys").count()) === 1, "Sitio: arranca sin claves");
  await page.fill("#keyname", "La web nueva");
  await page.click("#newkey button[type=submit]");
  await page.waitForSelector("text=está creada");
  const apiKey = await page.inputValue("#newkeyvalue");
  check(/^rx_[A-Za-z0-9_-]{32}$/.test(apiKey) && (await page.locator(".api-keys li").count()) === 1, "crear una clave: se ve entera una sola vez y queda en la lista");
  const apiList = await fetch(`${BASE}/api/v1/articles`, { headers: { authorization: `Bearer ${apiKey}` } });
  const apiData = await apiList.json();
  check(apiList.status === 200 && apiData.total === 1 && apiData.items[0].title === "Corte de luz el martes en barrio Sur, de 8 a 12", "con la clave, la API devuelve las notas publicadas");
  await shot(page, "12-sitio-api");
  // Los sitios que pueden abrir RedactIA adentro: van al encabezado del panel.
  await page.fill("#embedorigins", "www.ejemplo-medio.com\nhttp://mal.com");
  await page.click("#embedform button[type=submit]");
  await page.waitForSelector("#embedmsg.error");
  await page.fill("#embedorigins", "www.ejemplo-medio.com");
  await page.click("#embedform button[type=submit]");
  await page.waitForSelector("#embedmsg.ok");
  const panelCsp = (await fetch(`${BASE}/p/x`)).headers.get("content-security-policy") || "";
  check(panelCsp.includes("https://www.ejemplo-medio.com"), "Sitio: el sitio cargado puede abrir el panel adentro", panelCsp);
  const help = await fetch(`${BASE}/ayuda-api.html`);
  check(help.ok && (await help.text()).includes("x-redactia-signature") && (await page.locator('a[href="/ayuda-api.html"]').count()) === 1, "Sitio: link a la ayuda de la API");
  await page.reload();
  await page.waitForSelector(".api-keys li");
  check(await page.locator("#newkeybox").isHidden(), "al volver, la clave entera ya no se muestra");
  page.once("dialog", (dialog) => dialog.accept());
  await page.click("[data-revoke]");
  await page.waitForSelector("text=quedó borrada");
  check((await fetch(`${BASE}/api/v1/articles`, { headers: { authorization: `Bearer ${apiKey}` } })).status === 401, "borrar la clave corta el acceso");

  // Temas y agenda (etapa 5): la IA propone temas de la zona; escribir uno abre la nota.
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector("#propose");
  await page.click("#propose");
  await page.waitForSelector("text=la IA propuso 3 temas", { timeout: 30000 });
  const kinds = await page.$$eval(".topic-kind", (items) => items.map((item) => item.textContent.split(" · ")[0]));
  check(kinds.join(",") === "Agenda,Actualidad,Servicio" && (await page.locator(".topic-kind:has-text('Agenda ·')").count()) === 1, "la IA propone temas: la agenda primero, con su fecha");
  await shot(page, "13-temas");
  await page.click(".topic:has-text('licencia') [data-topic-drop]");
  await page.waitForFunction(() => document.querySelectorAll(".topic").length === 2);
  check(true, "descartar un tema");
  await page.click(".topic:has-text('colectivo') [data-topic-write]");
  await page.waitForSelector("#title", { timeout: 30000 });
  check((await page.inputValue("#title")).includes("Tema propuesto"), "escribir un tema abre su nota");
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector("#topics");
  check((await page.locator(".topic").count()) === 1, "el tema escrito sale de la lista");

  // Lectores: la redacción publica el comentario y aparece en la nota.
  await page.click(".tabs >> text=Lectores");
  await page.waitForSelector("#pending .comment");
  check((await page.textContent("#pending .comment")).includes("¿Hasta qué hora dura el corte?") && (await page.textContent(".stats tbody")).includes("Corte de luz"), "Lectores: el comentario para revisar y lo que dijeron de cada nota");
  await shot(page, "14-lectores");
  await page.click("#pending [data-set=approved]");
  await page.waitForSelector("text=el comentario está publicado");
  const reader = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage(), "lector 2");
  await reader.goto(BASE + publicUrl);
  await reader.waitForSelector(".rx-comments li");
  check((await reader.textContent(".rx-comments li")).includes("Marta") && (await reader.textContent("[data-count=like]")) === "1", "el comentario publicado se ve en la nota, con el ♥ contado");
  await reader.context().close();

  // Boletín: la IA escribe la entrada, prueba y envío.
  await page.click(".tabs >> text=Boletín");
  await page.waitForSelector("#compose");
  check((await page.textContent(".stat b")) === "1" && (await page.locator("[data-note]:checked").count()) >= 1, "Boletín: un suscripto y las notas para elegir");
  await page.click("#writeintro");
  await page.waitForSelector("text=la IA escribió la entrada");
  check((await page.inputValue("#intro")).includes("Hola:") && (await page.inputValue("#subject")) !== "", "la IA escribe la entrada y propone el asunto");
  await page.click("#sendtest");
  await page.waitForSelector("text=la prueba salió a");
  page.once("dialog", (dialog) => dialog.accept());
  await page.click("#compose button[type=submit]");
  await page.waitForSelector("text=el boletín salió a 1 persona");
  const issue = inbox().find((mail) => mail.to[0] === "marta@vecinos.test" && !/Bienvenido|Confirmá/.test(mail.subject));
  check(Boolean(issue) && issue.html.includes("Corte de luz el martes en barrio Sur"), "el boletín le llega con las notas");
  check((await page.locator(".issue:has-text('Mandado')").count()) === 1, "queda en Mandados");
  await shot(page, "15-boletin");

  // La red (etapa 7): Diario del Valle entra a la red; una publicación nueva de la red escribe su versión de la nota.
  await page.click(".tabs >> text=Configuración");
  await page.waitForSelector("#inNetwork");
  await page.check("#inNetwork");
  await page.click("#pubform button[type=submit]");
  await page.waitForSelector("text=los cambios quedaron guardados");
  await page.click("text=+ Nueva publicación");
  await page.waitForSelector("#pubform");
  await page.fill("#name", "La Voz del Sur");
  await page.fill("#zone", "Anisacate");
  await page.check("#inNetwork");
  await page.click("#pubform button[type=submit]");
  await page.waitForSelector("h1:has-text('Configuración')");
  check((await page.isChecked("#inNetwork")), "una publicación nueva puede entrar a la red al crearla");
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector("#network");
  check((await page.textContent("#network")).includes("Corte de luz el martes en barrio Sur") && (await page.textContent("#network .topic-kind")).includes("Diario del Valle"), "De la red: la nota de Diario del Valle, con su nombre");
  await shot(page, "16-red");
  await page.click("[data-net-write]");
  await page.waitForSelector("#title");
  check((await page.inputValue("#title")).includes("Corte de luz el martes en barrio Sur"), "escribir nuestra versión abre el borrador nuevo");
  check((await page.locator(".note-photo").count()) === 1 && (await page.textContent(".note-photo .rx-credit")).includes("Diario del Valle"), "la versión trae la portada, con el crédito de Diario del Valle");
  await page.click("#preview");
  await page.waitForSelector(".preview-overlay .rx-sources");
  check((await page.textContent(".preview-overlay .rx-sources")).includes("Diario del Valle: Corte de luz"), "la original va en las fuentes de la versión");
  await page.click(".preview-overlay [data-close]");
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector("#network");
  check((await page.locator("#network a:has-text('Ver nuestra versión')").count()) === 1 && (await page.locator("[data-net-write]").count()) === 0, "una versión por nota: después se ve «Ver nuestra versión»");
  await page.goto(noteUrl);
  await page.waitForSelector("#title");

  // Publicada: la redactora ya no la puede cambiar.
  await carla.goto(noteUrl);
  await carla.waitForSelector(".status:has-text('Publicada')");
  check((await carla.locator("#save").count()) === 0 && (await carla.locator("#title").isDisabled()), "una nota publicada no la cambia una redactora");

  // El administrador la ve en el equipo y la pasa a editora.
  await page.click(".tabs >> text=Equipo");
  await page.waitForSelector("tr[data-user]");
  check((await page.locator("tr[data-user]").count()) === 1, "Carla aparece en el equipo");
  check((await page.locator("text=Invitaciones sin aceptar").count()) === 0, "la invitación aceptada sale de la lista");
  await page.selectOption("tr[data-user] select[data-role]", "editor");
  await page.waitForSelector(".notice.ok");
  check((await page.textContent(".notice.ok")).includes("cambió el rol"), "cambiar el rol: confirma");
  await carla.goto(noteUrl);
  await carla.waitForSelector(".status:has-text('Publicada')");
  check((await carla.locator("[data-status=draft]:has-text('Despublicar')").count()) === 1 && (await carla.locator("#save").count()) === 1, "Carla ya es editora: puede cambiar y despublicar");

  // Sacarla del equipo.
  page.once("dialog", (dialog) => dialog.accept());
  await page.click("[data-removeuser]");
  await page.waitForSelector("text=ya no es del equipo");
  check((await page.locator("tr[data-user]").count()) === 0, "sacar a alguien del equipo");
  await carla.reload();
  await carla.waitForSelector("text=Todavía no estás en ninguna publicación");
  check(true, "Carla ya no ve la publicación");

  // Mi cuenta: cambiar el nombre y la contraseña.
  await carla.click("a.who");
  await carla.waitForSelector("h1:has-text('Mi cuenta')");
  await carla.fill("#nameform #name", "Carla Gómez");
  await carla.click("#nameform button[type=submit]");
  await carla.waitForSelector("text=tu nombre quedó guardado");
  check((await carla.textContent("a.who")) === "Carla Gómez", "cambiar el nombre se ve arriba");
  await carla.fill("#current", "no-es-esta");
  await carla.fill("#pwform #password", "rio verde piano tren");
  await carla.click("#pwform button[type=submit]");
  await carla.waitForSelector(".notice.error");
  check((await carla.textContent(".notice.error")).includes("actual no coincide") && (await carla.locator("h1:has-text('Mi cuenta')").count()) === 1, "contraseña actual equivocada: avisa sin sacarla de la sesión");
  await carla.fill("#current", carlaPassword);
  await carla.click("#pwform button[type=submit]");
  await carla.waitForSelector("text=tu contraseña cambió");
  check((await carla.inputValue("#current")) === "" && (await carla.textContent(".pw-label")) === "", "cambiar la contraseña limpia el formulario");
  await shot(carla, "05c-mi-cuenta-celular");

  // Salir.
  await carla.click("#logout");
  await carla.waitForSelector("#login");
  check(true, "salir vuelve a la pantalla de entrar");
  await shot(carla, "06-entrar-celular");

  // Entra con la contraseña nueva.
  await carla.fill("#email", "carla@redactia.test");
  await carla.fill("#password", "rio verde piano tren");
  await carla.click("button[type=submit]");
  await carla.waitForSelector("text=Todavía no estás en ninguna publicación");
  check(true, "entra con la contraseña nueva");
  await carla.click("#logout");
  await carla.waitForSelector("#login");

  // Me olvidé la contraseña: el link llega por email, se elige una nueva y queda adentro.
  await carla.click("#forgot");
  await carla.fill("#email", "carla@redactia.test");
  await carla.click("#forgotform button[type=submit]");
  await carla.waitForSelector(".notice.ok");
  const resetMail = fs.readdirSync(OUTBOX).map((name) => JSON.parse(fs.readFileSync(path.join(OUTBOX, name), "utf8"))).find((mail) => mail.to[0] === "carla@redactia.test" && /contraseña/.test(mail.subject));
  const resetLink = resetMail?.text.match(/https?:\S+recuperar\?token=[A-Za-z0-9_-]+/)?.[0];
  check(Boolean(resetLink), "olvidé la contraseña: llega el email con el link");
  await carla.goto(resetLink);
  await carla.waitForSelector("#resetform");
  await carla.fill("#password", "luna azul campo faro");
  await carla.click("#resetform button[type=submit]");
  await carla.waitForSelector("text=Todavía no estás en ninguna publicación");
  check(true, "olvidé la contraseña: elige una nueva y queda adentro");
  await carla.goto(resetLink);
  await carla.waitForSelector(".notice.error");
  check((await carla.textContent(".notice.error")).includes("ya se usó"), "el link de la contraseña sirve una sola vez");
  await carla.goto(BASE);
  await carla.click("#logout");
  await carla.waitForSelector("#login");

  // Un link de invitación usado ya no sirve.
  await carla.goto(link);
  await carla.waitForSelector(".notice.error");
  check((await carla.textContent(".notice.error")).includes("ya se usó"), "un link usado avisa que no sirve");

  check(!errors.length, `sin errores de JavaScript ${errors.join(" | ")}`);
} finally {
  await browser.close();
  server.kill();
  await db.getPool().query(`drop schema if exists ${SCHEMA} cascade`);
  await db.closePool();
}
console.log(failures ? `\n${failures} pruebas fallaron.` : "\nTodo OK.");
process.exit(failures ? 1 : 0);
