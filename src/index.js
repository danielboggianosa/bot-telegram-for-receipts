const net = require('net');
const { setTimeout: sleep } = require('timers/promises');
const mongoose = require('mongoose');
const { config } = require('./config');
const { seedCategories, migrate } = require('./models');
const { createApp } = require('./api');
const { createBot } = require('./bot');

// Node da 500 ms a cada dirección; con redes lentas y sin IPv6 (Docker) Telegram falla con ETIMEDOUT.
net.setDefaultAutoSelectFamilyAttemptTimeout(5000);

// Si Telegram falla, el panel sigue disponible y el bot reintenta.
async function runBot() {
    let bot;
    let stopping = false;
    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () => {
            stopping = true;
            try {
                bot.stop(signal);
            } catch {
                // El bot no estaba en marcha.
            }
            process.exit(0);
        });
    }
    while (!stopping) {
        try {
            bot = createBot();
            await bot.launch(() => console.log('Bot started'));
        } catch (error) {
            // Solo el mensaje: el objeto completo puede incluir datos de la petición.
            const message = String(error.message).replace(/bot\d+:[\w-]+/g, 'bot[TOKEN]');
            console.error(`El bot se detuvo (${error.code || 'error'}): ${message}. Reintento en 15 s.`);
            await sleep(15_000);
        }
    }
}

async function main() {
    await mongoose.connect(config.mongoUri);
    await migrate();
    await seedCategories();
    console.log('Connected to MongoDB');

    createApp(config).listen(config.port, () => console.log(`Panel en el puerto ${config.port}`));
    if (!config.panelToken) console.warn('PANEL_TOKEN vacío: la API rechazará todas las peticiones.');

    if (!config.botToken) return console.warn('BOT_TOKEN vacío: el bot no se inicia.');
    if (!config.allowedTelegramIds.length) {
        console.warn('ALLOWED_TELEGRAM_IDS vacío: nadie puede usar el bot. Envía /start para ver tu ID.');
    }
    await runBot();
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
