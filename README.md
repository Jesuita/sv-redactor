# RedactIA

Una redacción con IA para cualquier medio o empresa que publique contenido. El plan y las decisiones están en [REDACTIA_WORK_PLAN.md](REDACTIA_WORK_PLAN.md).

## En esta compu

1. Copiar `.env.example` a `.env` y completar `DATABASE_URL`. En local, RedactIA vive en su propio esquema (`DATABASE_SCHEMA=redactia`) dentro de una base que ya existe.
2. `npm install`
3. Crear el superadmin (la contraseña va en una variable para que no quede en el historial):
   ```powershell
   $env:REDACTIA_PASSWORD = "una-clave-larga"; npm run create-superadmin -- tu@email.com "Tu nombre"
   ```
4. Poner `ANTHROPIC_API_KEY` en `.env` (la clave propia de RedactIA). Sin clave, con `AI_TEST_CLIENT=1` escribe una IA simulada que no gasta.
5. `npm run dev` y abrir http://127.0.0.1:3020

## Pruebas

- `npm test`: unidades y la API de punta a punta (esquema `redactia_test`, solo con una base local).
- `npm run e2e`: Chrome de verdad recorriendo el panel y la redacción con la IA simulada (esquema `redactia_e2e`). Deja capturas en `e2e/out/`.

## Producción

Vercel (`vercel.json`): el panel sale de `public/` y la API de `api/index.js`. La base es un proyecto propio de Supabase, sin `DATABASE_SCHEMA`.
