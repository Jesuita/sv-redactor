/**
 * Prueba de navegador del panel (etapa 0): Chrome de verdad contra un servidor local con su propio esquema
 * (redactia_e2e), que se borra y se arma de nuevo en cada corrida. Nunca contra una base de afuera.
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

const server = spawn(process.execPath, ["server/dev.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATABASE_SCHEMA: SCHEMA, PUBLIC_ORIGIN: BASE }, stdio: ["ignore", "pipe", "inherit"] });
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

  // Inicio muestra las secciones.
  await page.click(".tabs >> text=Inicio");
  await page.waitForSelector("h1:has-text('Diario del Valle')");
  check((await page.locator(".chip").count()) === 8, "inicio: muestra las 8 secciones");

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
  check((await carla.textContent("main")).includes("Como redactor"), "Carla entra como redactora");
  check((await carla.locator(".tabs a").count()) === 1, "una redactora no ve Configuración ni Equipo");
  await carla.goto(carla.url().replace("/inicio", "/equipo"));
  await carla.waitForURL(/\/inicio$/);
  check(true, "entrar a /equipo a mano la devuelve a Inicio");
  await shot(carla, "05-inicio-redactora-celular");

  // El administrador la ve en el equipo y la pasa a editora.
  await page.reload();
  await page.waitForSelector("tr[data-user]");
  check((await page.locator("tr[data-user]").count()) === 1, "Carla aparece en el equipo");
  check((await page.locator("text=Invitaciones sin aceptar").count()) === 0, "la invitación aceptada sale de la lista");
  await page.selectOption("tr[data-user] select[data-role]", "editor");
  await page.waitForSelector(".notice.ok");
  check((await page.textContent(".notice.ok")).includes("cambió el rol"), "cambiar el rol: confirma");
  await carla.reload();
  await carla.waitForSelector("h1");
  check((await carla.textContent("main")).includes("Como editor"), "Carla ya es editora");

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
