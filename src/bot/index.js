const { Telegraf } = require('telegraf');
const { config } = require('../config');
const { ValidationError } = require('../domain/validation');
const { errorText } = require('../domain/redact');
const { handlePhoto, handleExpenseText } = require('./flows');
const { registerActions, handleReply, clearState } = require('./actions');
const { registerCommands, HELP } = require('./commands');
const { publishCommands } = require('./menu');

// Un error conocido se explica al usuario; uno inesperado se registra sin datos sensibles.
const wrap = (handler) => async (ctx, ...rest) => {
    try {
        return await handler(ctx, ...rest);
    } catch (error) {
        if (!(error instanceof ValidationError)) console.error(errorText(error));
        const message = error instanceof ValidationError ? error.message : 'Ha ocurrido un error inesperado, por favor vuelve a intentar';
        return ctx.reply(message).catch(() => {});
    }
};

async function handleText(ctx) {
    const text = ctx.message.text.trim();
    // Un comando desconocido no se toma como gasto.
    if (text.startsWith('/')) return ctx.reply(`No conozco ese comando.\n\n${HELP}`);
    if (await handleReply(ctx, text)) return null;
    return handleExpenseText(ctx, text);
}

function createBot() {
    // El análisis con OpenAI puede superar el límite de 90 s que Telegraf usa por defecto.
    const bot = new Telegraf(config.botToken, { handlerTimeout: 180_000 });

    // Solo los usuarios autorizados pueden usar el bot.
    bot.use(async (ctx, next) => {
        const userId = String(ctx.from?.id || '');
        if (config.allowedTelegramIds.includes(userId) && ctx.chat?.type === 'private') return next();
        if (ctx.chat?.type === 'private' && ctx.message?.text?.startsWith('/start')) {
            return ctx.reply(`No tienes acceso. Pide que agreguen tu ID: ${userId}`);
        }
        return undefined;
    });

    bot.start((ctx) => ctx.reply(`Hola 👋\n\n${HELP}`));
    bot.command('cancelar', wrap(async (ctx) => {
        await clearState(ctx.chat.id);
        await ctx.reply('Listo, cancelado.');
    }));
    registerCommands(bot, wrap);
    registerActions(bot, wrap);
    bot.on('photo', wrap(handlePhoto));
    bot.on('text', wrap(handleText));
    bot.catch((error) => console.error(errorText(error)));
    return bot;
}

module.exports = { createBot, publishCommands };
