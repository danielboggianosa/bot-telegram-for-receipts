# Desplegar en Vercel con MongoDB Atlas

La web y la API van a Vercel, el bot usa webhook, los datos van a Atlas y las fotos siguen en S3.
La instalación local con Docker sigue funcionando; sigue estos pasos en orden para no usar las dos a la vez.

> Estado: el modo nube se probó en local con un S3 simulado y dos instancias. **Todavía no se ha probado en Vercel, en Atlas, con S3 real ni con Telegram.**

## 1. Respaldo
En el panel local, **Datos → Respaldo completo**. Guarda el ZIP en un lugar seguro.

## 2. Atlas (perfil personal)
Usa siempre `--profile personal`. Si no tienes proyecto, créalo primero en la web de Atlas.
Si hay varios, añade `--projectId`.

```bash
atlas clusters create finanzas --provider AWS --region US_EAST_1 --tier M0 --profile personal
```

El valor por defecto de `--tier` es FLEX, que se cobra: no quites `--tier M0`.

Crea un usuario que solo pueda usar la base `finanzas`. La contraseña se pide al ejecutarlo; usa una larga y aleatoria.

```bash
atlas dbusers create --username finanzas-app --role readWrite@finanzas --profile personal
```

Las funciones de Vercel no tienen IP fija, así que hay que permitir cualquier origen.
La base queda protegida solo por su usuario y contraseña.

```bash
atlas accessLists create 0.0.0.0/0 --type cidrBlock --profile personal
```

Obtén la dirección y arma `MONGODB_URI` así: `mongodb+srv://finanzas-app:CONTRASEÑA@HOST/finanzas?retryWrites=true&w=majority`.
Si la contraseña tiene símbolos, codifícalos para URL.

```bash
atlas clusters connectionStrings describe finanzas --profile personal
```

Atlas gratis **no hace copias de seguridad**: exporta desde Datos con regularidad.

## 3. S3
El usuario de la app necesita `s3:PutObject` y `s3:GetObject` sobre la carpeta indicada en `AWS_FOLDER`.
Los respaldos se guardan en `AWS_FOLDER/respaldos/`. Sustituye `TU-BUCKET`, `TU-CARPETA` y la dirección.
**Los dos comandos reemplazan la configuración que el bucket tenga**; revísala antes con
`get-bucket-cors` y `get-bucket-lifecycle-configuration`.

CORS, para que el navegador pueda subir el ZIP que vas a importar:

```bash
aws s3api put-bucket-cors --profile TU-PERFIL --bucket TU-BUCKET --cors-configuration '{"CORSRules":[{"AllowedOrigins":["https://TU-APP.vercel.app"],"AllowedMethods":["PUT"],"AllowedHeaders":["content-type"],"MaxAgeSeconds":3000}]}'
```

Borrado de los ZIP temporales después de un día. Las copias de `respaldos/seguridad/` se conservan.

```bash
aws s3api put-bucket-lifecycle-configuration --profile TU-PERFIL --bucket TU-BUCKET --lifecycle-configuration '{"Rules":[{"ID":"respaldos-temporales","Status":"Enabled","Filter":{"Prefix":"TU-CARPETA/respaldos/temporal/"},"Expiration":{"Days":1}}]}'
```

Si el bucket tiene versiones activadas, esa regla no elimina las versiones anteriores.

## 4. Vercel
Ejecuta esto en la carpeta del proyecto, en la rama que tenga estos cambios.

```bash
vercel link
```

Añade cada variable **solo en Production** (sustituye el nombre). El comando pide el valor, así no queda en el historial.

```bash
vercel env add NOMBRE production --sensitive
```

| Variable | Valor |
|---|---|
| `MONGODB_URI` | La de Atlas |
| `PANEL_TOKEN` | Clave nueva de al menos 32 caracteres (`openssl rand -hex 32`) |
| `BOT_TOKEN` | El del bot |
| `ALLOWED_TELEGRAM_IDS` | Tu ID |
| `TELEGRAM_WEBHOOK_SECRET` | Otro secreto: `openssl rand -hex 32` |
| `APP_TIMEZONE` | `America/Lima` |
| `AWS_API_KEY`, `AWS_API_SECRET`, `AWS_REGION`, `AWS_BUCKET`, `AWS_FOLDER` | Los de S3 |
| `OPENAI_SECRET`, `OPENAI_MODEL`, `OPENAI_MAX_TOKENS` | Los de OpenAI |

No añadas las variables a Preview ni a Development: los despliegues de prueba no deben tocar tus datos.

```bash
vercel deploy --prod
```

Si conectas el repositorio de GitHub, cada cambio en la rama de producción se publicará solo.

**Comprueba antes de continuar:** la dirección carga, puedes entrar con la clave y las secciones se ven (vacías).

## 5. Pasar los datos
1. No registres nada más en la app local desde que hiciste el respaldo del paso 1. Si lo hiciste, exporta otra vez.
2. En el panel de Vercel, **Datos → Importar un respaldo**. Si usas el mismo bucket, desmarca la subida de imágenes: ya están allí.
3. Compara las cantidades y los saldos con la app local.
4. Prueba una exportación y abre una foto de un recibo.

## 6. Mover el bot
**Primero quita el contenedor local.** Una versión anterior de la app borraría el webhook al reiniciarse.
Los datos locales se conservan en su volumen.

```bash
docker compose --profile local rm --stop --force recibos.bot
```

Añade a tu `.env` local `TELEGRAM_WEBHOOK_SECRET` (el mismo de Vercel) y `BOT_MODE=off`. Luego:

```bash
docker compose build recibos.bot
```

```bash
docker compose run --rm --no-deps recibos.bot node src/scripts/webhook.js set https://TU-APP.vercel.app
```

Envía `/start` al bot y luego una foto. Para ver errores, usa `... webhook.js info` y los registros de Vercel.

## Volver a la instalación local
Los datos registrados en la nube no regresan solos: exporta desde Vercel e importa en la app local.

```bash
docker compose run --rm --no-deps recibos.bot node src/scripts/webhook.js delete
```

Después quita `BOT_MODE=off` del `.env` y vuelve a levantar la app.

## Límites a tener en cuenta
- El plan Hobby es para uso personal no comercial. Revisa sus condiciones y límites vigentes.
- Cada petición dura como máximo 300 segundos. Si un análisis lo supera, no habrá respuesta en Telegram: revisa Movimientos antes de reenviar la foto.
- El bot confirma el mensaje a Telegram antes de analizarlo, así que Telegram no lo reintenta si el análisis se interrumpe.
- En la nube se importan archivos de hasta 400 MB. Un respaldo con muchas fotos podría superar el disco temporal, la memoria o los 300 segundos.
- Tras 20 claves incorrectas desde una IP, el panel la bloquea hasta 15 minutos.
