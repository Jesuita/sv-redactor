/** La dirección con la que llegó el pedido (https://sv-redactor.vercel.app), para armar links completos. */
export const isSecure = (req) => String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";

export function publicOrigin(req, env = process.env) {
  if (env.PUBLIC_ORIGIN) return env.PUBLIC_ORIGIN.replace(/\/+$/, "");
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "localhost").split(",")[0].trim();
  return `${isSecure(req) ? "https" : "http"}://${host}`;
}
