# RedactIA

Una redacción con IA para cualquier medio o empresa que publique contenido. Una persona carga el material o pide un tema, la IA escribe, y una persona revisa y publica. **Nada se publica solo.**

Decidido el 2026-12-08:

- Sale de lo que se construyó para el blog de Brykko (ver `PRODUCTO_CONTENIDO.md` y `BLOG_BOLETIN_WORK_PLAN.md` en el repo de Brykko), pero es un **producto aparte**, con su propio repositorio, base y deploy.
- Se arma **desde cero y preparado para varias publicaciones**: cada cliente es una publicación con su voz, su público, sus secciones y su marca.
- **Brykko no se toca** mientras tanto. Se muda al final, cuando RedactIA ya ande: pasa a pedirle las notas por la API y las sigue mostrando en `brykko.com/blog` (lo que suma posicionamiento en Google queda en el dominio de cada uno).
- **Suban El Volumen** es un cliente más, no la marca del producto. Es un medio local que hoy trabaja con WordPress y publica una mezcla de noticias, sobre todo **a partir de lo que le pasan** (comunicados, mensajes, audios, fotos, PDF) y de **producción propia**. Más adelante va a tener una web propia que use RedactIA.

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
- **Salida**: una API con las notas publicadas, para que cada sitio las muestre con su diseño. Para Suban El Volumen, mientras siga en WordPress, la nota se manda como borrador a su WordPress.

### Técnica

- Node 22 con ES modules y servidor HTTP propio, igual que Brykko: es lo que ya sabemos mantener.
- Postgres: local en desarrollo y **un proyecto nuevo de Supabase** en producción (el plan Free permite 2 proyectos).
- Deploy en **Vercel**, automático al hacer push a `main`. Ojo: el plan Hobby de Vercel no permite uso comercial; si se cobra, hay que pasar a Pro.
- IA: Claude Opus 5.5, con herramientas estrictas y `tool_choice: auto` (forzar la herramienta da error 400 en este modelo). El costo se mide por publicación y por mes.
- Pruebas: `node --test` con una IA simulada (no gasta ni toca nada de afuera), y e2e con Playwright para el panel.

## Costos (aproximados)

- Claude: una noticia a partir de material, unos USD 0,03 a 0,08. Una nota larga con búsqueda web, USD 0,10 a 0,30. Un medio que publica 5 noticias por día gastaría unos USD 5 a 12 por mes.
- Supabase y Vercel: gratis para empezar (ver la nota de Vercel arriba).
- Audios y videos (etapa 5): un servicio de transcripción. Se elige y se presupuesta en esa etapa.
- Todo se suma a la línea de Costos del superadmin de RedactIA desde el día uno.

## Etapas

### 0. Base

- Repositorio, servidor, base de datos, pruebas y deploy.
- Publicaciones y usuarios: cada usuario entra con email y contraseña y trabaja en una o varias publicaciones (editor o administrador). Un superadmin de RedactIA ve todas.
- Panel mínimo: elegir la publicación, ver su configuración.
- **Necesita de vos**: crear el proyecto en Vercel y el de Supabase, y cargar las claves.

### 1. Del material a la noticia

- Bandeja de material: texto, link, PDF y fotos.
- "Escribir la noticia": borrador con volanta, 3 títulos, copete, cuerpo, sección, epígrafes y "Falta confirmar".
- Editor de la noticia, cambios pedidos a la IA, publicar o descartar.
- Voz de la publicación configurable, para que Suban El Volumen y Brykko escriban distinto.

### 2. Producción propia

- El editor escribe (o pega lo que escribió) y la IA ayuda: títulos, copete, corrección, acortar, adaptar a redes.

### 3. Salida a WordPress

- Conectar el WordPress de Suban El Volumen (con una contraseña de aplicación de WordPress, sin tocar su instalación).
- "Mandar a WordPress": la nota va como borrador, con categoría, foto destacada y epígrafes.

### 4. API pública y fotos

- API para los sitios: notas publicadas, una nota, secciones. Con clave por publicación.
- Fotos: las del material primero; los bancos (Pixabay) solo si no hay. Unsplash queda afuera hasta revisar sus condiciones para un servicio de terceros.

### 5. Audios y videos

- Transcribir audios de WhatsApp y el audio de los videos, y usar el texto como material.

### 6. Temas y agenda

- Los temas de la semana de Brykko, mirando la zona de cada publicación.

### 7. Boletín, opiniones y redes

- Pasar las piezas de Brykko: boletín cada dos semanas, opiniones y posteos para redes, por publicación.

### 8. Brykko se muda a RedactIA

- Copiar sus notas, que `brykko.com/blog` las pida a la API y borrar de Brykko el código duplicado.

### Después

- La web propia de Suban El Volumen, como proyecto aparte que usa la API.

## Preguntas abiertas

1. ¿Quién va a usar el panel en Suban El Volumen? ¿Solo vos o un equipo?
2. ¿Conectamos el WordPress actual en la etapa 3, o preferís esperar la web nueva?
3. Dominio: `redactia.ai`, `redactia.io` y `redactia.com.ar` parecían libres el 2026-12-08 (`redactia.com` es de un curso de redacción en francés).

## Registro

- 2026-12-08: plan inicial.
