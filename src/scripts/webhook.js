// Registra o quita el webhook del bot.
//   node src/scripts/webhook.js info
//   node src/scripts/webhook.js set https://tu-app.vercel.app
//   node src/scripts/webhook.js delete
const { Telegram } = require('telegraf');
const { config } = require('../config');
const { redact } = require('../domain/redact');

async function main([command, address]) {
    if (!config.botToken) throw new Error('Falta BOT_TOKEN');
    const telegram = new Telegram(config.botToken);
    if (command === 'set') {
        const base = new URL(address || '');
        if (base.protocol !== 'https:') throw new Error('La dirección debe empezar con https://');
        if (config.webhookSecret.length < 32 || !/^[\w-]{32,256}$/.test(config.webhookSecret)) {
            throw new Error('TELEGRAM_WEBHOOK_SECRET debe tener de 32 a 256 letras, números, guiones o guiones bajos');
        }
        await telegram.setWebhook(new URL('/api/telegram/webhook', base).href, {
            secret_token: config.webhookSecret,
            allowed_updates: ['message', 'callback_query'],
            max_connections: 5,
        });
    } else if (command === 'delete') {
        await telegram.deleteWebhook();
    } else if (command !== 'info') {
        throw new Error('Usa: info | set <https://dirección> | delete');
    }
    const info = await telegram.getWebhookInfo();
    console.log(JSON.stringify({
        url: info.url || '(sin webhook)', pendientes: info.pending_update_count, ultimoError: info.last_error_message || null,
    }, null, 2));
}

main(process.argv.slice(2)).catch((error) => {
    console.error(redact(error.message));
    process.exit(1);
});
