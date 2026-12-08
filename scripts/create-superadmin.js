/**
 * Crea el superadmin de RedactIA (o le cambia la contraseña si ya existe).
 *
 *   npm run create-superadmin -- email@ejemplo.com "Nombre"
 *
 * La contraseña se pide por la variable REDACTIA_PASSWORD, para que no quede en el historial de la consola:
 *   PowerShell:  $env:REDACTIA_PASSWORD = "…"; npm run create-superadmin -- email@ejemplo.com "Nombre"
 */
import { closePool, createUser, ensureSchema, findUserByEmail, setSuperadmin, setUserPassword } from "../server/db.js";
import { hashPassword, passwordProblem } from "../server/auth.js";
import { cleanEmail, cleanName } from "../server/publications.js";

const [emailArg, nameArg = ""] = process.argv.slice(2);
const email = cleanEmail(emailArg);
const password = process.env.REDACTIA_PASSWORD || "";
if (!email) {
  console.error('Uso: npm run create-superadmin -- email@ejemplo.com "Nombre"  (con REDACTIA_PASSWORD puesta)');
  process.exit(1);
}
const problem = passwordProblem(password, [nameArg, email]);
if (problem) {
  console.error(`REDACTIA_PASSWORD: ${problem}`);
  process.exit(1);
}

await ensureSchema();
const existing = await findUserByEmail(email);
if (existing) {
  await setUserPassword(existing.id, await hashPassword(password));
  await setSuperadmin(existing.id, true);
  console.log(`Listo: ${email} ya existía; ahora es superadmin y tiene la contraseña nueva.`);
} else {
  await createUser({ email, name: cleanName(nameArg) || email.split("@")[0], passwordHash: await hashPassword(password), isSuperadmin: true });
  console.log(`Listo: ${email} es superadmin de RedactIA.`);
}
await closePool();
