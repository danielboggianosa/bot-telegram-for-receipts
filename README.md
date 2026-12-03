# Bot de recibos y finanzas

Bot de Telegram que lee fotos de comprobantes y panel web para cuentas, movimientos, presupuestos y análisis de gastos.

## Puesta en marcha (Docker, Node 26)

1. Copia `.env-example` a `.env` y complétalo. Genera `PANEL_TOKEN` con `openssl rand -hex 32`.
2. Inicia con tu MongoDB (Atlas u otro):

       docker compose up -d --build

   O con MongoDB local (`MONGODB_URI=mongodb://mongo:27017/finanzas`):

       docker compose --profile local up -d --build

3. Abre http://localhost:3000 e ingresa tu `PANEL_TOKEN`.
4. Envía `/start` al bot, copia tu ID en `ALLOWED_TELEGRAM_IDS` y vuelve a ejecutar el paso 2.

## Cómo funciona

- Todos los usuarios autorizados comparten las mismas cuentas y presupuestos.
- Los montos se guardan en céntimos. PEN y USD nunca se suman entre sí.
- Los pagos por Yape, Plin o transferencia quedan pendientes hasta que indiques si son un gasto o una transferencia propia.
- Solo los movimientos confirmados cuentan en saldos, presupuestos y análisis.
- Un gasto sin cuenta cuenta en presupuestos y análisis, pero no cambia ningún saldo.
- En una tarjeta de crédito se registran la línea y la deuda actual. Las compras reducen el disponible; el pago de la tarjeta se registra como transferencia desde otra cuenta.
- **Ajustar saldo** (en Cuentas) registra la diferencia con el saldo real. No cuenta como gasto ni ingreso, y se puede deshacer eliminando el ajuste en Movimientos.
- Al editar un gasto o ingreso se puede dividir entre varias categorías. Sigue siendo un solo movimiento; cada categoría y su presupuesto reciben solo su parte.
- **Tokens** muestra el consumo que informa OpenAI en cada llamada, por comprobante, por mes y global. Solo mide desde que existe esta función.
- En **Movimientos**, «Comprobante» muestra la foto, el texto extraído y sus tokens. El servidor lee la imagen de S3, así que el usuario IAM necesita `s3:GetObject` sobre `recibos/*` además de `s3:PutObject`.
- Los campos de monto de un movimiento aceptan operaciones: `3+4+5` queda en 12.00 (también `-`, `*` y `/`). En celular hay un botón **+**. Los decimales van con punto.
- **Recurrentes:** al guardar un gasto se marca la casilla «Gasto recurrente». Si el comercio coincide con un recurrente activo se vincula a él; si no, crea uno. Con «Cambiar» se elige otro. La sección muestra lo pagado y pendiente de cada mes y los últimos 6 meses. No genera gastos automáticamente. Un recibo del bot se vincula solo si el comercio coincide exactamente con el nombre de un único recurrente aún sin pago ese mes.
- En **Presupuestos**, lo proyectado de cada categoría es su presupuesto **más** los recurrentes activos ese mes (con su monto habitual); no incluyas los recurrentes en el monto del presupuesto. Las categorías que solo tienen recurrentes también suman. Los avisos del bot usan ese total y solo se envían en categorías con presupuesto propio.
- Cada presupuesto tiene un ciclo mensual que empieza el día de su fecha de inicio (del 15 de noviembre al 14 de diciembre, por ejemplo); sin fecha usa el mes calendario. En meses más cortos se usa el último día. La fecha de fin, opcional e incluida, detiene el ciclo. Cuenta solo lo gastado y los recurrentes cuyo día de cobro cae en el ciclo. En el mes en curso se muestra el ciclo vigente hoy; en otros meses, el que empieza en ese mes.
- Un cobro recurrente que ningún ciclo del presupuesto cubre (por ejemplo, antes de su fecha de inicio) aparece aparte como «fuera del ciclo»; en esa línea solo cuentan los pagos de esos recurrentes.
- Puede haber varios presupuestos para la misma categoría y moneda si sus fechas no se cruzan.
- El bot avisa al llegar al 80 % de un presupuesto y al superarlo.
- **Periodo por sueldo** (opcional, se activa en Presupuestos con «Ya me pagaron»): cada periodo va desde el día del pago hasta la víspera del siguiente. Mientras no confirmes el siguiente pago, el periodo sigue abierto, con un contador hasta la fecha estimada (el día habitual que indiques, al menos 15 días después del inicio). Entre dos pagos debe haber al menos 15 días.
- En ese modo, cada periodo guarda sus propios montos: el primero copia los presupuestos por fechas vigentes y cada pago copia los del periodo anterior, salvo los de «solo este periodo». Los presupuestos por fechas se conservan y vuelven si deshaces todos los periodos.
- Presupuestos usa los periodos; Resumen y Recurrentes también, con opción de verlos por mes calendario. Movimientos, los estados de cuenta, Tokens y el historial «Mes a mes» siguen por mes calendario.
- En un periodo se proyectan los recurrentes cuyo día de cobro cae en él, salvo los ya pagados antes de que empezara. Un pago cuenta para el cobro del mes de su fecha.
- Los recibos de la versión anterior se importan desde **Movimientos** como pendientes. Haz antes una copia de la base de datos.

El puerto solo se publica en `127.0.0.1`. Para acceder desde fuera, usa un proxy con HTTPS.

## Exportar y mudar tus datos

En **Datos** (en celular, el icono de base de datos del encabezado) se descarga un ZIP con los datos en JSON y CSV y las imágenes. No incluye `.env` ni claves. Revisa `manifest.json`: lista las imágenes que no se pudieron incluir.

**Importar desde el panel:** en **Datos**, elige el ZIP y pulsa «Revisar archivo»; eso no cambia nada. En una base vacía se restaura directamente. Si ya hay datos, hay que escribir `REEMPLAZAR`: se sustituye todo (no se combinan datos). Antes se guarda una copia sin imágenes en el volumen `backups`:

    docker compose cp recibos.bot:/app/backups ./backups

No envíes recibos al bot mientras importas. También puedes restaurar por consola, solo sobre una base vacía:

1. Configura `.env` y arranca la app. La base debe estar vacía. Para que no entren datos durante la restauración, deja `BOT_TOKEN` vacío hasta terminar.
2. Ejecuta, cambiando la ruta del archivo:

       docker compose run --rm -v /ruta/respaldo.zip:/tmp/respaldo.zip:ro recibos.bot node src/scripts/restore.js /tmp/respaldo.zip

   Añade `--images` al final para subir también las imágenes al bucket configurado (con las mismas rutas; el usuario IAM necesita `s3:PutObject` sobre esa carpeta). No lo uses si vas a seguir con el mismo bucket.

La restauración rechaza una base con datos. Para otra aplicación, usa los archivos de `csv/`.

## Pruebas

    docker run --rm -v "$PWD":/app -w /app node:26-alpine npm test

## Despliegue en la nube

Para usar Vercel, MongoDB Atlas y el bot con webhook, sigue [DESPLIEGUE-VERCEL.md](DESPLIEGUE-VERCEL.md).
