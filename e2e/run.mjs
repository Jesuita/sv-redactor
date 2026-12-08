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

// Base limpia y un superadmin.
process.env.DATABASE_SCHEMA = SCHEMA;
const db = await import("../server/db.js");
const { hashPassword } = await import("../server/auth.js");
await db.getPool().query(`drop schema if exists ${SCHEMA} cascade`);
await db.ensureSchema();
await db.createUser({ email: "super@redactia.test", name: "Súper", passwordHash: await hashPassword("clave-super-123"), isSuperadmin: true });

const server = spawn(process.execPath, ["server/dev.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATABASE_SCHEMA: SCHEMA, PUBLIC_ORIGIN: BASE, AI_TEST_CLIENT: "1", ANTHROPIC_API_KEY: "" }, stdio: ["ignore", "pipe", "inherit"] });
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
  await page.fill("#email", "super@redactia.test");
  await page.fill("#password", "equivocada");
  await page.click("button[type=submit]");
  await page.waitForSelector(".notice.error");
  check((await page.textContent(".notice.error")).includes("no coinciden"), "contraseña equivocada: avisa");
  await page.fill("#password", "clave-super-123");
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
  await page.locator(".section-row").last().locator("input[type=text]").fill("Turismo");
  await page.locator(".section-row").first().locator("[data-remove]").click();
  await page.click("button[type=submit]");
  await page.waitForURL(/\/p\/[0-9a-f-]{36}\/configuracion$/);
  check((await page.inputValue("#zone")) === "Alta Gracia, Córdoba", "creada: abre su configuración con lo cargado");
  const sections = await page.locator(".section-row input[type=text]").evaluateAll((inputs) => inputs.map((input) => input.value));
  check(sections[0] === "Política" && sections.at(-1) === "Turismo" && sections.length === 8, "secciones: quitar y agregar");
  await shot(page, "02-configuracion");

  // Guardar con el botón girando mientras trabaja.
  await page.fill("#voice", "Directa, cercana y sin solemnidad.");
  const save = page.locator("button[type=submit]");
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
  await page.click("button[type=submit]");
  await page.waitForSelector(".notice.error");
  check((await page.textContent(".notice.error")).includes("nombre"), "sin nombre: muestra el error");
  await page.reload();
  check((await page.inputValue("#voice")) === "Directa, cercana y sin solemnidad.", "lo guardado sigue después de recargar");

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
  await carla.locator("#password").evaluate((input) => input.removeAttribute("minlength"));
  await carla.click("button[type=submit]");
  await carla.waitForSelector(".notice.error");
  check((await carla.textContent(".notice.error")).includes("10"), "contraseña corta: avisa");
  await carla.fill("#password", "clave-carla-1234");
  await carla.click("button[type=submit]");
  await carla.waitForSelector("h1:has-text('Diario del Valle')");
  check((await carla.locator("h2:has-text('Nuevo material')").count()) === 1, "Carla entra a la redacción");
  check((await carla.locator(".tabs a").count()) === 1, "una redactora no ve Configuración ni Equipo");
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
  check((await carla.locator(".photo.on").count()) === 1 && (await carla.locator(".badge:has-text('Portada')").count()) === 1, "la foto del material quedó como portada");
  check((await carla.locator("[data-status=published]").count()) === 0, "una redactora no puede publicar");
  await shot(carla, "06-nota-celular");

  // Corrige, confirma un dato y la manda a revisión.
  await carla.fill("#title", "Corte de luz el martes en barrio Sur, de 8 a 12");
  await carla.locator("#checklist input").first().check();
  await carla.locator(".photo [data-caption]").first().fill("La cuadrilla de la cooperativa.");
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
  await page.click(".tabs >> text=Redacción");
  await page.waitForSelector(".list-card:has-text('Publicadas') .items li");
  check((await page.textContent(".list-card:has-text('Publicadas')")).includes("publicó Súper"), "la lista dice quién publicó");
  check((await page.textContent(".usage")).includes("2 pedidos"), "cada pedido a la IA se cuenta");
  await shot(page, "08-redaccion");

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

  // Salir.
  await carla.click("#logout");
  await carla.waitForSelector("#login");
  check(true, "salir vuelve a la pantalla de entrar");
  await shot(carla, "06-entrar-celular");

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
