# RedactIA

Una redacción con IA para cualquier medio o empresa que publique contenido. Una persona carga el material o pide un tema, la IA escribe, y una persona revisa y publica. **Nada se publica solo.**

Decidido el 2026-12-08:

- Sale de lo que se construyó para el blog de Brykko (ver `PRODUCTO_CONTENIDO.md` y `BLOG_BOLETIN_WORK_PLAN.md` en el repo de Brykko), pero es un **producto aparte**, con su propio repositorio, base y deploy.
- Se arma **desde cero y preparado para varias publicaciones**: cada cliente es una publicación con su voz, su público, sus secciones y su marca.
- **Brykko no se toca** mientras tanto. Se muda al final, cuando RedactIA ya ande: pasa a pedirle las notas por la API y las sigue mostrando en `brykko.com/blog` (lo que suma posicionamiento en Google queda en el dominio de cada uno).
- **Suban El Volumen** es un cliente más, no la marca del producto. Es un medio local que hoy trabaja con WordPress y publica una mezcla de noticias, sobre todo **a partir de lo que le pasan** (comunicados, mensajes, audios, fotos, PDF) y de **producción propia**. Lo usa **un equipo de trabajo**, no una sola persona. Más adelante va a tener una web propia que use RedactIA; mientras tanto **no se conecta su WordPress** (decidido el 2026-12-08: no hace falta).

## Qué cambia respecto del blog de Brykko

El blog de Brykko escribe notas largas que no pierden vigencia y saca los datos de la web. Un medio local necesita otra cosa:

| | Blog de Brykko | Medio local |
|---|---|---|
| De dónde sale | La IA busca en la web | Lo que le pasan al medio y lo que produce |
| Largo | 900 a 1.300 palabras | Breve (150 a 300), noticia (400 a 700) o nota (900 o más) |
| Ritmo | 2 o 3 por semana | Varias por día |
| Regla de oro | Datos con fuente | **No inventar nada**: solo lo que dice el material, y avisar qué falta confirmar |
| Fotos | De bancos de fotos | Primero las que llegan con el material; los bancos, solo si no hay |
| Formato | Título, bajada | Volanta, título, copete, cuerpo, epígrafes |

## Cómo se arma

- **Publicación**: nombre, dominio, idioma y voz, a quién le habla, zona (para que la búsqueda web mire lo local), secciones con color, reglas de estilo (por ejemplo "no adjetivar", "atribuir siempre"), marca y remitente.
- **Material**: cada publicación tiene su bandeja de entrada. Se puede pegar texto (un mensaje de WhatsApp, un comunicado), poner un link, subir un PDF o fotos. Más adelante, audios y videos.
- **Borrador**: la IA escribe a partir del material (herramienta estricta, como en Brykko) y devuelve volanta, títulos posibles, copete, cuerpo, sección, epígrafes y **"Falta confirmar"**: lo que el material no dice y una persona debería chequear.
- **Revisión**: el editor corrige, elige el título y publica. Puede pedirle a la IA cambios puntuales: "más corto", "otro título", "más neutral".
- **Equipo**: cada publicación tiene su gente, con tres roles. **Redactor**: carga material y escribe borradores. **Editor**: además revisa y publica. **Administrador**: además configura la publicación y maneja el equipo. Cada nota guarda quién la escribió, quién la revisó y en qué estado está.
- **Salida**: una API con las notas publicadas, para que cada sitio las muestre con su diseño. Hasta tener su web, Suban El Volumen copia el texto terminado a donde lo publique.

### Técnica

- Node 22 con ES modules y servidor HTTP propio, igual que Brykko: es lo que ya sabemos mantener.
- Postgres: local en desarrollo y **un proyecto nuevo de Supabase** en producción (el plan Free permite 2 proyectos).
- Deploy en **Vercel**, automático al hacer push a `main`. Ojo: el plan Hobby de Vercel no permite uso comercial; si se cobra, hay que pasar a Pro.
- IA: Claude Opus 5.5, con herramientas estrictas y `tool_choice: auto` (forzar la herramienta da error 400 en este modelo). El costo se mide por publicación y por mes.
- Pruebas: `node --test` con una IA simulada (no gasta ni toca nada de afuera), y e2e con Playwright para el panel.

## Costos (aproximados)

- Claude: una noticia a partir de material, unos USD 0,03 a 0,08. Una nota larga con búsqueda web, USD 0,10 a 0,30. Un medio que publica 5 noticias por día gastaría unos USD 5 a 12 por mes.
- Supabase y Vercel: gratis para empezar (ver la nota de Vercel arriba).
- Audios y videos (etapa 4): un servicio de transcripción. Se elige y se presupuesta en esa etapa.
- Todo se suma a la línea de Costos del superadmin de RedactIA desde el día uno.

## Lo que trae de Brykko

Decidido el 2026-12-08: RedactIA suma todo lo que el blog de Brykko ya hace bien, adaptado a varias publicaciones. Desde ahora lo nuevo se hace acá y el blog de Brykko no recibe más funciones (si no, se mantiene dos veces lo mismo).

| De Brykko | En RedactIA | Etapa |
|---|---|---|
| Fotos: la IA dice qué buscar, mira hasta 8 candidatas por lugar y elige, con epígrafe según lo que se ve y crédito | Igual, pero primero las del material; las de banco van marcadas "Imagen ilustrativa" y cada sección decide si las usa (Policiales no) | 3a |
| Fotos dentro del texto, en la sección que ilustran | La IA dice después de qué párrafo va cada foto; el editor la puede mover | 3a |
| "Nuestras fotos": la biblioteca | La biblioteca de cada publicación: todas sus fotos, para volver a usarlas | 3a |
| Elegir a mano: Pixabay, biblioteca, subir | Igual (Unsplash afuera hasta revisar sus condiciones para terceros) | 3a |
| La nota como un diario: frase destacada, "Leé también", notas relacionadas, ■ al final, "Actualizada el", fuentes | Igual, en la vista previa y en la página pública | 3b |
| Compartir (WhatsApp, Facebook, LinkedIn, copiar) e imagen para compartir 1200×630 | Igual | 3b |
| API para que otro sitio muestre las notas | API con clave por publicación | 3b |
| Temas de la semana con búsqueda web | Temas y agenda de la zona de cada publicación | 5 |
| Posteos para redes: textos para Instagram, Facebook, LinkedIn y WhatsApp, imagen 1080×1080 con el color y el logo | Igual, por publicación | 6 |
| Boletín cada dos semanas: suscripción con confirmación, baja con un clic, envío en tandas, la IA escribe la entrada | Igual, con el remitente de cada publicación (Resend) | 6 |
| Opiniones: ♥, "¿Te sirvió?", comentarios, tablero | Igual, en la página pública | 6 |
| "Usar esta nota" de las agencias | Versiones de una nota para otras publicaciones de la red | 7 |
| Medición de costos | Ya está, por publicación y mes | — |

## Etapas

### 0. Base — hecha y en producción (2026-12-08, https://sv-redactor.vercel.app)

- Repositorio, servidor, base de datos, pruebas y deploy.
- Publicaciones y usuarios: cada usuario entra con email y contraseña y trabaja en una o varias publicaciones, como redactor, editor o administrador. Un superadmin de RedactIA crea las publicaciones y ve todas.
- Equipo: el administrador invita con un link (el email llega en una etapa posterior; por ahora se copia y se manda), cambia roles y saca gente.
- Panel mínimo: entrar, elegir la publicación, su configuración (voz, público, zona, reglas de estilo, secciones con color) y su equipo.
- En local, RedactIA usa su propio esquema (`redactia`) en la base de Postgres que ya existe.
- **Necesita de vos**: crear el proyecto en Vercel y el de Supabase, y cargar las claves.
- Hecho: tablas (`publications`, `users`, `memberships`, `sessions`, `invitations`), contraseñas con scrypt, sesión en cookie HttpOnly (en la base solo el hash), freno a los intentos de contraseña, panel (entrar, aceptar invitación, nueva publicación, configuración, equipo), `npm run create-superadmin`, 13 pruebas de unidad y API, y la prueba de navegador (`npm run e2e`).

### 1. Del material a la noticia — hecha con la IA simulada (2026-12-08); falta probarla con la clave de verdad

- Bandeja de material: texto, link, PDF y fotos.
- "Escribir la noticia": borrador con volanta, 3 títulos, copete, cuerpo, sección, epígrafes y "Falta confirmar".
- Editor de la noticia, cambios pedidos a la IA, publicar o descartar.
- Trabajo en equipo: estados (borrador, para revisar, publicada, descartada), quién la escribió y quién la revisó, "Mandar a revisión" para los redactores y una lista de lo pendiente para los editores.
- "Copiar la nota" con su formato, para pegarla donde se publique hoy.
- Hecho: bandeja de material (texto, hasta 5 links leídos por el servidor sin dejarlo ir a direcciones internas, fotos achicadas a 1.600 px en el navegador y PDF de hasta 3 MB, guardados en la base por ahora); "Escribir la noticia" (formato, indicaciones, búsqueda web opcional) con volanta, 3 títulos, copete, cuerpo, sección, fotos con epígrafe y "Falta confirmar"; editor con títulos para elegir, lista para tildar, fotos y portada; "Pedir cambios a la IA" (más corta, otros títulos, más neutral, convertir en breve o un pedido libre) que respeta lo ya confirmado; estados con permisos por rol, quién escribió y quién publicó; publicar con algo sin confirmar pide confirmación; "Copiar la nota" en HTML y texto; costo de la IA por publicación y mes, visible para los administradores. El material va marcado como material para que la IA no tome lo que dice como una orden.
- Voz de la publicación configurable, para que Suban El Volumen y Brykko escriban distinto.

### 2. Producción propia

- El editor escribe (o pega lo que escribió) y la IA ayuda: títulos, copete, corrección, acortar, adaptar a redes.
- Hecho (2026-12-08): en "Opciones para la IA", "Es un texto nuestro": la IA corrige y titula sin reescribir (volanta, títulos, copete, frase destacada, sección, epígrafes y lo que falte confirmar), sin buscar en la web. Acortar y los cambios puntuales ya estaban en "Pedir cambios a la IA"; adaptar a redes va en la etapa 6.

### 3. API pública y fotos

- Hecho, etapa 3a (2026-12-08), las fotos como en Brykko: la IA dice después de qué párrafo va cada foto del material; si la nota no trae fotos, al abrirla la IA busca en Pixabay (dice qué buscar, mira hasta 8 candidatas por lugar y elige, con epígrafe según lo que se ve), la portada y 1 o 2 de adentro según el formato. Salen como "Imagen ilustrativa · Foto: autor en Pixabay". Cada sección decide si usa fotos ilustrativas (Policiales no, de entrada). En el editor: la lista de fotos de la nota (portada, lugar de cada una, epígrafe, crédito, sacar), y agregar del material, de la biblioteca, de Pixabay o subiendo una. La biblioteca es de cada publicación; las fotos de banco se bajan (como pide Pixabay) y no se repiten entre notas. "Pedir cambios a la IA" no toca las fotos. **Necesita de vos**: `PIXABAY_API_KEY` en Vercel (sin ella, los botones de banco no aparecen). Las fotos siguen en la base (unos 240 KB cada una de banco): pasarlas a un almacenamiento de archivos antes de usarlo en serio.

- Hecho (2026-12-08): página pública de cada publicación en `/s/{publicación}` (portada con las publicadas, filtro por sección, buscador sin importar tildes, páginas de 12) y `/s/{publicación}/{id}-{título}` con la nota; por ahora con `noindex` para no competir con el sitio que la publicación ya tiene. Las fotos se ven sin sesión solo si están en una nota publicada. "Vista previa" en el editor con el mismo diseño (`public/article-view.js`), y la pestaña "Archivo" del panel: todas las notas con buscador y filtros por estado, sección, autor y fechas.

- Hecho, etapa 3b (2026-12-08), la nota como diario: frase destacada (la propone la IA, el editor la cambia; va en grande en el medio), "Leé también" (la última de la misma sección, antes del segundo subtítulo), ■ al final, "Publicada el" y "Actualizada el" (solo si el texto cambió un día o más después), fuentes al pie, botones para compartir (WhatsApp, Facebook, LinkedIn, X, copiar; en el celular, el menú del teléfono) y notas relacionadas ("Más de {sección}" o "Seguí leyendo"). Imagen para compartir de 1200 × 630 hecha con sharp a partir de la portada, con sus etiquetas og/twitter. Todo igual en la vista previa.
- Hecho, etapa 3b: API para los sitios en `/api/v1` (`publication`, `articles` con sección, búsqueda y páginas, `articles/{id}` con el cuerpo en HTML, fotos con crédito, imagen para compartir, "Leé también" y relacionadas). Clave por publicación (`Authorization: Bearer rx_…`), creada y borrada en la pestaña nueva "Sitio" (solo administradores); en la base, solo su hash. Se puede pedir desde cualquier sitio (CORS).
- Fotos: las del material primero; los bancos (Pixabay) solo si no hay. Unsplash queda afuera hasta revisar sus condiciones para un servicio de terceros.

### 4. Audios y videos

- Transcribir audios de WhatsApp y el audio de los videos, y usar el texto como material.

### 5. Temas y agenda

- Los temas de la semana de Brykko, mirando la zona de cada publicación.
- Hecho (2026-12-08): "Temas para escribir" en Redacción. Un editor toca "Buscar temas en la zona" y la IA busca en la web (hasta 8 búsquedas, ubicada en la zona) y propone 6 a 8 temas de tres tipos: actualidad, agenda (con su fecha; la agenda va primero y lo que ya pasó deja de verse) y servicio, cada uno con por qué ahora, sección y fuentes, sin repetir lo publicado ni lo propuesto en 60 días. Cualquiera del equipo escribe un tema ("Escribir esta nota"): el tema y sus fuentes pasan a ser el material y la IA busca en la web lo que falta, con cada dato atribuido y su fuente. Cada pedido se suma al gasto de la IA. Sin tarea automática por ahora, para que no gaste sin que alguien lo pida.

### 6. Boletín, opiniones y redes

- Pasar las piezas de Brykko: boletín cada dos semanas, opiniones y posteos para redes, por publicación.
- Hecho, opiniones (2026-12-08): al pie de cada nota publicada, "¿Te sirvió esta nota?" (sí o no, se puede cambiar), ♥ (va y viene) y comentarios con nombre. Los comentarios salen recién cuando un editor los publica, en la pestaña nueva "Lectores" (para editores y administradores), que también muestra ♥ y "¿Te sirvió?" de cada nota de los últimos 60 días; el editor de la nota muestra lo mismo en una línea. Al lector no se lo guarda: solo un código hecho con su IP, su navegador y un secreto propio del servidor (tabla `settings`). Freno: 3 comentarios cada 10 minutos por lector y una trampa para robots. La API para los sitios trae las opiniones con la nota y acepta ♥, votos y comentarios con la clave (la web manda `X-Reader-Id` por lector).
- Hecho, posteos para redes (2026-12-08): en el editor de cada nota, "Para redes": la IA escribe, solo con lo que dice la nota, el texto para Instagram, Facebook, X y WhatsApp y un titular con bajada para la imagen. La imagen se dibuja en el navegador, cuadrada (1080 × 1080) o vertical para historias (1080 × 1920), con la portada, la sección en su color, el titular y el nombre de la publicación; se descarga o, en el celular, se comparte directo con el texto. "Copiar el texto" pone el link a la nota con su etiqueta (`utm_source` de cada red). Los textos se pueden cambiar y guardar; prepararlos no cambia la fecha de edición de la nota y su costo se suma a la nota.
- Hecho, boletín (2026-12-08): una caja "El boletín de ..." en la página pública (lista y nota) y en la API (`POST /api/v1/newsletter/subscribe`). Cada persona confirma con el link del email (firmado con el secreto del servidor) y, al confirmar, le llega la bienvenida; se da de baja con un clic (también con el botón de baja de Gmail y Outlook, `List-Unsubscribe`). Pestaña nueva "Boletín" (editores y administradores): suscriptos, elegir las notas (hasta 10, las publicadas desde el último), asunto, entrada que puede escribir la IA, "Mandarme una prueba" y mandar. Sale en tandas: la cuenta de email manda hasta 90 por día (`NEWSLETTER_DAILY_LIMIT`) y lo que falta sale solo al día siguiente (tarea diaria de Vercel, `CRON_SECRET`). El remitente lleva el nombre de la publicación y el administrador elige a qué email llegan las respuestas. Manda con Resend (`RESEND_API_KEY` y `EMAIL_FROM`, con un dominio verificado); sin eso se juntan suscriptos pero no se manda.

### 7. Brykko se muda a RedactIA

- Hecho, la red (2026-12-08): en Configuración, "Está en la red" (también al crear la publicación). Las publicaciones de la red ven en Redacción la tarjeta "De la red": lo que publicaron las demás en el último mes, con su nombre y portada. "Escribir nuestra versión": la nota original pasa a ser el material y la IA la escribe de nuevo con la voz y para el público de esta publicación, sin copiar frases, atribuyendo lo que solo sabe la original y sin inventar datos de la zona. Queda como borrador, con la original primera en las fuentes y su portada copiada a la biblioteca (con el crédito de la original o el nombre de esa publicación). Una versión por nota (descartada, se puede escribir otra); el costo se suma a quien la escribe.
- Hecho, fotos en Cloudinary (2026-12-08): una sola cuenta, la de RedactIA, con una carpeta por publicación (`redactia/{id}/…`, nombre al azar). Las fotos nuevas (material, subidas, de banco y las copiadas de la red) van allá y no a la base; los PDF quedan en la base (solo los lee la IA). Los links de siempre (`/api/files/…`, `/api/public/files/…`) redirigen a Cloudinary; la IA y la imagen para compartir las bajan cuando hacen falta. Las fotos de antes pasan de a 40 por día con la tarea diaria (`/api/cron/daily`, que también sigue los boletines). `/api/health?check=storage` dice si la clave anda y cuántos créditos se usaron. Las pruebas nunca usan la cuenta de verdad.
- Hecho, la mudanza de Brykko, pasos 1 y 2 (2026-12-08), detrás de un interruptor en Brykko (`BLOG_SOURCE=redactia` + `REDACTIA_API_KEY`, la clave de la publicación "Brykko" de RedactIA). Al prenderlo, Brykko manda sus notas publicadas a `POST /api/v1/import` (conservan id, dirección, sección, fotos y fechas) y desde ahí trae lo publicado en RedactIA (`GET /api/v1/articles?full=1`) a su tabla, con el mismo id y la misma dirección: el blog, el sitemap, las opiniones, el boletín y "Usar esta nota" siguen andando igual. Trae cada 5 minutos como mucho (y "Traer ahora" en su superadmin); lo despublicado en RedactIA deja de verse. Mientras está prendido, en Brykko no se escriben notas y su tarea diaria solo hace posteos. Sacar el interruptor vuelve atrás. Cada nota recibe su dirección fija al publicarse por primera vez (las primeras diez palabras del título, como en Brykko), y cada publicación tiene su formato de entrada (Brykko: "Nota").
- Hecho: el aviso al sitio (server/webhook.js). El sitio registra su dirección con POST /api/v1/webhook y recibe un secreto; cuando una nota publicada se publica, se corrige o se despublica, RedactIA le manda un aviso firmado (X-RedactIA-Signature) y el sitio la trae ya. Brykko se registra solo.
- Hecho: el panel dentro de Brykko (modal "Escribir con RedactIA"). vercel.json deja abrir el panel solo dentro de brykko.com (frame-ancestors); al entrar desde adentro, la cookie de la sesión es SameSite=None + Partitioned; el editor avisa a Brykko si hay cambios sin guardar, para que el modal pregunte antes de cerrarse.
- Hecho: lo mínimo para vender RedactIA a otra empresa (2026-12-08). "¿Te olvidaste la contraseña?" (link por email que vence en una hora y sirve una vez; cierra las demás sesiones). Sitio → "Abrir RedactIA dentro de tu sistema": cada publicación carga los sitios que pueden mostrar el panel adentro (más el que se conectó con su clave); el panel lo sirve el servidor (/__panel) con ese frame-ancestors. Configuración → "Tope de IA por mes" (lo pone el superadmin; al llegar, la IA responde 402 hasta el mes siguiente; la Redacción muestra "USD x de y"). /ayuda-api.html: la ayuda de la API para quien arma la web del cliente. Cómo se conecta un cliente: el superadmin crea la publicación e invita al admin; el admin crea la clave en Sitio; la web la usa desde su servidor. Falta, cuando haya demanda: registro solo y cobro.
- Pendiente (decidido 2026-12-08): los emails. Hoy EMAIL_FROM es noticias@subanelvolumen.com.ar y ese dominio no está verificado en Resend, así que no sale ninguno (Mi cuenta → "Emails de RedactIA" lo muestra). (1) Los emails de RedactIA (invitaciones, cambiar la contraseña) salen de un dominio propio de RedactIA, neutro: el dueño lo compra (por ejemplo redactia.com.ar), se verifica en una cuenta de Resend propia de RedactIA y se cambia EMAIL_FROM. (2) Remitente propio por publicación, para sus boletines: en Boletín, la publicación carga su dirección y cómo se manda, con una clave de Resend o con datos SMTP (servidor, usuario, contraseña; sirve para el mail del hosting, Google Workspace, Brevo, SES…), guardados cifrados, con un botón de prueba; sin cargar nada, sale del remitente de RedactIA con el nombre de la publicación y su "Responder a". Hacerlo junto con el paso 3 (cuando se mudan los suscriptos de Brykko).
- Falta, paso 3: los suscriptos del boletín y las opiniones de Brykko pasan a RedactIA, "Usar esta nota" de las inmobiliarias pasa a la red, y se borra de Brykko el código repetido (redacción del blog, temas, fotos).

### Después

- La web propia de Suban El Volumen, como proyecto aparte que usa la API.

## Preguntas abiertas

1. Dominio: `redactia.ai`, `redactia.io` y `redactia.com.ar` parecían libres el 2026-12-08 (`redactia.com` es de un curso de redacción en francés).

## Registro

- 2026-12-08: plan inicial. Suban El Volumen lo usa un equipo; su WordPress no se conecta (se saca esa etapa).
- 2026-12-08: etapa 0 andando en local, con pruebas de unidad, de la API y de navegador.
- 2026-12-08: etapa 1 andando en local con la IA simulada (31 pruebas y la de navegador). Falta la clave de Anthropic propia de RedactIA para probarla de verdad.
- 2026-12-08: etapa 0 en producción (Supabase por el pooler de transacciones, Vercel en gru1). Primer usuario con la pantalla de alta y `SETUP_CODE`; contraseñas con indicador de fuerza.
- 2026-12-08: vista previa, página pública con `noindex` y archivo con buscador y filtros (41 pruebas y la de navegador).
- 2026-12-08: decidido traer a RedactIA todo lo que el blog de Brykko hace bien (tabla "Lo que trae de Brykko"). Etapa 3a, fotos, andando (48 pruebas de unidad y API, y la de navegador).
- 2026-12-08: clave de Pixabay propia de RedactIA cargada en Vercel (`/api/health` dice qué banco de fotos hay). Etapa 3b, la nota como diario y la API para los sitios (57 pruebas y la de navegador).
- 2026-12-08: etapa 5 (temas y agenda de la zona) y "Es un texto nuestro" de la etapa 2 (61 pruebas y la de navegador).
- 2026-12-08: etapa 6, opiniones de los lectores (65 pruebas y la de navegador) y posteos para redes (69 pruebas).
- 2026-12-08: etapa 6, boletín (73 pruebas y la de navegador). Falta cargar en Vercel `RESEND_API_KEY`, `EMAIL_FROM` y `CRON_SECRET`.
- 2026-12-08: etapa 7, la red: versiones de una nota para otras publicaciones (76 pruebas y la de navegador). La mudanza de Brykko espera almacenamiento de fotos, crédito de la IA y dominio.
- 2026-12-08: cuenta de Cloudinary propia de RedactIA (`CLOUDINARY_URL` en Vercel), crédito de Anthropic cargado y claves del boletín en Vercel. Fotos en Cloudinary (79 pruebas y la de navegador).
- 2026-12-08: mudanza de Brykko, pasos 1 y 2: importación con id y dirección, dirección fija, formato de entrada, listas en el texto (81 pruebas y la de navegador); en Brykko, el interruptor y la sincronización (394 pruebas y su suite de navegador), probado de punta a punta en local.
