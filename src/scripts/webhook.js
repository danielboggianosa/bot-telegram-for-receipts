// Registra o quita el webhook del bot.
//   node src/scripts/webhook.js info
//   node src/scripts/webhook.js set https://tu-app.vercel.app
//   node src/scripts/webhook.js delete
const net = require('net');
const { setTimeout: sleep } = require('timers/promises');
const { Telegram } = require('telegraf');
const { config } = require('../config');
const { redact } = require('../domain/redact');
const { publishCommands } = require('../bot/menu');

// Node da 500 ms a cada dirección; desde Docker, sin IPv6, Telegram falla a veces por ese límite.
net.setDefaultAutoSelectFamilyAttemptTimeout(5000);

// Las operaciones del webhook se pueden repetir sin efectos extra: se reintentan si falla la red.
async function retry(task, attempts = 3) {
    for (let i = 1; ; i += 1) {
        try {
            return await task();
        } catch (error) {
            // Si Telegram respondió con un error, repetir no lo cambia.
            if (error.response || i >= attempts) throw error;
            await sleep(2000 * i);
        }
    }
}

async function main([command, address]) {
    if (!config.botToken) throw new Error('Falta BOT_TOKEN');
    const telegram = new Telegram(config.botToken);
    if (command === 'set') {
        const base = new URL(address || '');
        if (base.protocol !== 'https:') throw new Error('La dirección debe empezar con https://');
        if (config.webhookSecret.length < 32 || !/^[\w-]{32,256}$/.test(config.webhookSecret)) {
            throw new Error('TELEGRAM_WEBHOOK_SECRET debe tener de 32 a 256 letras, números, guiones o guiones bajos');
        }
        await retry(() => telegram.setWebhook(new URL('/api/telegram/webhook', base).href, {
            secret_token: config.webhookSecret,
            allowed_updates: ['message', 'callback_query'],
            max_connections: 5,
        }));
        await retry(() => publishCommands(telegram));
    } else if (command === 'delete') {
        await retry(() => telegram.deleteWebhook());
    } else if (command !== 'info') {
        throw new Error('Usa: info | set <https://dirección> | delete');
    }
    const info = await retry(() => telegram.getWebhookInfo());
    console.log(JSON.stringify({
        url: info.url || '(sin webhook)', pendientes: info.pending_update_count, ultimoError: info.last_error_message || null,
    }, null, 2));
}

main(process.argv.slice(2)).catch((error) => {
    console.error(redact(`${error.message} ${error.code || ''}`.trim()));
    process.exit(1);
});
