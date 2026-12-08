import { createHash, randomBytes } from "node:crypto";

/**
 * Dónde se guardan las fotos: en la cuenta de Cloudinary de RedactIA, una carpeta por publicación
 * (`redactia/{id de la publicación}/…`). Sin Cloudinary configurado (las pruebas, o antes de cargar la clave), quedan en
 * la base como siempre. Los PDF quedan en la base: solo los lee la IA y Cloudinary no entrega PDF en las cuentas nuevas.
 *
 * Los links de siempre (/api/files/… y /api/public/files/…) siguen andando: si la foto está en Cloudinary, redirigen.
 * El nombre en Cloudinary es al azar, así que una foto que todavía no se publicó no se encuentra adivinando.
 *
 * Se configura con CLOUDINARY_URL (cloudinary://API_KEY:API_SECRET@CLOUD_NAME, como lo da el panel de Cloudinary).
 */

export function cloudinaryConfig(env = process.env) {
  const match = String(env.CLOUDINARY_URL || "").trim().match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
  return match ? { apiKey: match[1], apiSecret: match[2], cloudName: match[3] } : null;
}

/** Firma de Cloudinary: los parámetros ordenados por nombre, `clave=valor` unidos con &, más el secreto, en SHA-1. */
export function signParams(params, apiSecret) {
  const text = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== "")
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha1").update(text + apiSecret).digest("hex");
}

/** Las fotos van a Cloudinary (los PDF no). */
export const storable = (mime) => /^image\//.test(String(mime || ""));

const signed = (params, config) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...params, api_key: config.apiKey, signature: signParams(params, config.apiSecret) })) form.append(key, String(value));
  return form;
};

/** Sube una foto: { url, publicId }. Tira error si Cloudinary no la toma. */
export async function uploadPhoto({ publicationId, data, mime }, { env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const config = cloudinaryConfig(env);
  if (!config) throw new Error("Falta CLOUDINARY_URL.");
  const params = { folder: `redactia/${publicationId}`, public_id: randomBytes(12).toString("hex"), timestamp: Math.floor(now / 1000) };
  const form = signed(params, config);
  form.append("file", `data:${mime};base64,${Buffer.from(data).toString("base64")}`);
  const response = await fetchImpl(`https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`, { method: "POST", body: form, signal: AbortSignal.timeout(30_000) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.secure_url) throw new Error(`Cloudinary no guardó la foto${result.error?.message ? `: ${result.error.message}` : ""}.`);
  return { url: result.secure_url, publicId: result.public_id };
}

/** Borra una foto de Cloudinary. No tira error: si falla, queda una foto suelta en la cuenta. */
export async function destroyPhoto(publicId, { env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const config = cloudinaryConfig(env);
  if (!config || !publicId) return false;
  try {
    const response = await fetchImpl(`https://api.cloudinary.com/v1_1/${config.cloudName}/image/destroy`, { method: "POST", body: signed({ public_id: publicId, timestamp: Math.floor(now / 1000) }, config), signal: AbortSignal.timeout(15_000) });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Lo que se guarda de un archivo: si es una foto y hay Cloudinary, la sube y no guarda los bytes en la base.
 * Devuelve el archivo con `storageUrl` y `storageId` (y `data` en null), o igual que llegó.
 */
export async function placeFile(publicationId, file, options = {}) {
  if (file.storageUrl || !storable(file.mime) || !cloudinaryConfig(options.env)) return file;
  const { url, publicId } = await uploadPhoto({ publicationId, data: file.data, mime: file.mime }, options);
  return { ...file, size: file.data.length, data: null, storageUrl: url, storageId: publicId };
}

let lastCheck = null;

/**
 * ¿Anda la clave? Le pregunta a Cloudinary cuánto se usó (Admin API). Para /api/health?check=storage; se guarda 10
 * minutos para no gastar pedidos. Devuelve { ok, credits?, limit?, error? } o null si no hay Cloudinary.
 */
export async function checkStorage({ env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const config = cloudinaryConfig(env);
  if (!config) return null;
  if (lastCheck && now - lastCheck.at < 600_000) return lastCheck.result;
  let result;
  try {
    const auth = Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString("base64");
    const response = await fetchImpl(`https://api.cloudinary.com/v1_1/${config.cloudName}/usage`, { headers: { authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(10_000) });
    const data = await response.json().catch(() => ({}));
    result = response.ok ? { ok: true, credits: data.credits?.usage ?? null, limit: data.credits?.limit ?? null } : { ok: false, error: `Cloudinary respondió ${response.status}` };
  } catch (error) {
    result = { ok: false, error: error.message };
  }
  lastCheck = { at: now, result };
  return result;
}

/** Los bytes de un archivo, estén en la base o en Cloudinary (para la IA y la imagen para compartir). */
export async function fileBytes(file, { fetchImpl = fetch } = {}) {
  if (file?.data) return file.data;
  if (!file?.storageUrl) return null;
  const response = await fetchImpl(file.storageUrl, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error("No se pudo leer la foto guardada.");
  return Buffer.from(await response.arrayBuffer());
}

/** Varios archivos con sus bytes (los de Cloudinary se bajan a la vez). */
export const withBytes = (files, options) => Promise.all(files.map(async (file) => ({ ...file, data: await fileBytes(file, options) })));
