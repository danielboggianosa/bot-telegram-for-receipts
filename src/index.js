const mongoose = require('mongoose');
const { config } = require('./config');
const { seedCategories } = require('./models');
const { createApp } = require('./api');
const { createBot } = require('./bot');

async function main() {
    await mongoose.connect(config.mongoUri);
    await seedCategories();
    console.log('Connected to MongoDB');

    createApp(config).listen(config.port, () => console.log(`Panel en el puerto ${config.port}`));
    if (!config.panelToken) console.warn('PANEL_TOKEN vacío: la API rechazará todas las peticiones.');

    if (!config.botToken) return console.warn('BOT_TOKEN vacío: el bot no se inicia.');
    if (!config.allowedTelegramIds.length) {
        console.warn('ALLOWED_TELEGRAM_IDS vacío: nadie puede usar el bot. Envía /start para ver tu ID.');
    }
    const bot = createBot();
    process.once('SIGINT', () => bot.stop('SIGINT'));
    process.once('SIGTERM', () => bot.stop('SIGTERM'));
    await bot.launch(() => console.log('Bot started'));
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
