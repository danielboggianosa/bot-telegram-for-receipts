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
- El bot avisa al llegar al 80 % de un presupuesto y al superarlo.
- Los recibos de la versión anterior se importan desde **Movimientos** como pendientes. Haz antes una copia de la base de datos.

El puerto solo se publica en `127.0.0.1`. Para acceder desde fuera, usa un proxy con HTTPS.

## Pruebas

    docker run --rm -v "$PWD":/app -w /app node:26-alpine npm test
