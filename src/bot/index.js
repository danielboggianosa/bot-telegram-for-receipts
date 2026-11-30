const { randomUUID } = require('crypto');
const { Telegraf, Markup } = require('telegraf');
const { config } = require('../config');
const { Category, Account, Transaction, AiUsage } = require('../models');
const { normalizeReceipt } = require('../domain/receipt');
const { formatMoney } = require('../domain/money');
const { today } = require('../domain/dates');
const { ValidationError } = require('../domain/validation');
const { errorText } = require('../domain/redact');
const { readReceipt } = require('../services/vision');
const { saveImage } = require('../services/storage');
const { saveReceipt, findDuplicate, transactionFromReceipt } = require('../services/receipts');
const { updateTransaction, budgetStatusesFor } = require('../services/transactions');

async function budgetAlert(ctx, transaction) {
    for (const status of await budgetStatusesFor(transaction, today(config.timezone))) {
        if (status.level === 'ok') continue;
        const title = status.level === 'exceeded' ? '🚨 Presupuesto superado' : '⚠️ Presupuesto al 80 % o más';
        await ctx.reply(`${title}: ${status.category} (ciclo ${status.cycle.start} a ${status.cycle.end})\n` +
            `${formatMoney(status.spent, status.currency)} de ${formatMoney(status.limit, status.currency)}`);
    }
}

const button = (label, ...data) => Markup.button.callback(label, data.join(':'));
const grid = (buttons) => Markup.inlineKeyboard(buttons, { columns: 2 });

const accountsFor = (currency, excludeId) =>
    Account.find({ currency, archived: false, _id: { $ne: excludeId || null } }).lean();

// La medición nunca debe impedir que se registre un gasto.
const safely = (promise) => promise.catch((error) => {
    console.error('No se pudo guardar el consumo de tokens:', error.message);
    return null;
});

async function handlePhoto(ctx) {
    let usage = null;
    const track = (changes) => usage && safely(AiUsage.updateOne({ _id: usage._id }, changes).exec());
    try {
        const photo = ctx.message.photo.at(-1);
        const url = await ctx.telegram.getFileLink(photo.file_id);
        const response = await fetch(url);
        if (!response.ok) throw new Error(`No se pudo descargar la imagen (${response.status})`);
        const image = Buffer.from(await response.arrayBuffer());

        const categories = await Category.find({ kind: 'expense' }).lean();
        const raw = await readReceipt(image, ctx.message.caption, categories.map((c) => c.name), async (measured) => {
            usage = await safely(AiUsage.create({ ...measured, date: today(config.timezone) }));
        });
        if (!raw.success) {
            await track({ status: 'unreadable' });
            return await ctx.reply(raw.message || 'No se ha reconocido el texto en la imagen');
        }

        const data = normalizeReceipt(raw);
        const duplicate = await findDuplicate(data);
        if (duplicate) {
            // Sin receiptId: es un intento aparte y no debe sumarse al consumo del recibo original.
            await track({ status: 'duplicate', merchant: String(data.store?.name || '') });
            return await ctx.reply(`Este comprobante ya estaba registrado (ID: ${duplicate.id}).`);
        }

        data.image_key = await saveImage(`${randomUUID()}.jpg`, image);
        data.chat = { ...ctx.chat, id: ctx.chat.id };
        const receipt = await saveReceipt(data);

        let transaction;
        try {
            transaction = await transactionFromReceipt(receipt.toObject(), {
                fallbackDate: today(config.timezone), createdBy: ctx.from.id,
            });
        } catch (error) {
            // Sin movimiento no dejamos el recibo huérfano: así se puede reenviar la foto.
            await receipt.deleteOne();
            throw error;
        }

        await track({ status: 'saved', receiptId: receipt.id, merchant: String(data.store?.name || '') });

        const detail = String(raw.data_in_text || '').slice(0, 3000);
        if (!transaction) {
            return await ctx.reply(`ID: ${receipt.id}\n${detail}\n\nGuardé el recibo, pero no encontré un monto para registrar el gasto.`);
        }

        const summary = `ID: ${receipt.id}\n${detail}\n\n${formatMoney(transaction.amount, transaction.currency)}`;
        if (transaction.status === 'pending') {
            return await ctx.reply(`${summary}\n¿Es un gasto o una transferencia entre tus cuentas?`, grid([
                button('Es gasto', 'exp', transaction.id),
                button('Transferencia propia', 'trf', transaction.id),
            ]));
        }

        await ctx.reply(`${summary}\n✅ Gasto registrado.`);
        await budgetAlert(ctx, transaction);
        if (!transaction.accountId) await askAccount(ctx, transaction);
    } catch (error) {
        console.error(errorText(error));
        await ctx.reply('Ha ocurrido un error inesperado, por favor vuelve a intentar');
    }
}

async function askAccount(ctx, transaction) {
    const accounts = await accountsFor(transaction.currency);
    if (!accounts.length) return;
    await ctx.reply('¿Con qué cuenta pagaste?',
        grid(accounts.map((a) => button(a.name, 'acc', transaction.id, a._id))));
}

// Botones: los datos de Telegram admiten 64 bytes, justo dos ObjectId y un prefijo.
function registerActions(bot) {
    const action = (pattern, handler) => bot.action(pattern, async (ctx) => {
        try {
            await ctx.answerCbQuery();
            await handler(ctx, ...ctx.match.slice(1));
        } catch (error) {
            if (!(error instanceof ValidationError)) console.error(errorText(error));
            await ctx.reply(error instanceof ValidationError ? error.message : 'No se pudo completar la acción.');
        }
    });

    const pending = async (id) => {
        const transaction = await Transaction.findById(id);
        if (!transaction || transaction.status !== 'pending') throw new ValidationError('Este movimiento ya fue procesado.');
        return transaction;
    };

    action(/^exp:(\w{24})$/, async (ctx, id) => {
        await pending(id);
        const transaction = await updateTransaction(id, { status: 'confirmed' });
        await ctx.editMessageReplyMarkup();
        await ctx.reply('✅ Gasto registrado.');
        await budgetAlert(ctx, transaction);
        if (!transaction.accountId) await askAccount(ctx, transaction);
    });

    action(/^acc:(\w{24}):(\w{24})$/, async (ctx, id, accountId) => {
        await updateTransaction(id, { accountId });
        await ctx.editMessageText('✅ Cuenta asignada.');
    });

    // Transferencia: primero la cuenta de origen (si falta) y luego la de destino.
    const askTarget = async (ctx, transaction, accountId) => {
        const targets = await accountsFor(transaction.currency, accountId);
        if (!targets.length) throw new ValidationError('Necesitas otra cuenta en la misma moneda. Créala en el panel.');
        await ctx.reply('¿A qué cuenta llegó el dinero?',
            grid(targets.map((a) => button(a.name, 'dst', transaction.id, a._id))));
    };

    action(/^trf:(\w{24})$/, async (ctx, id) => {
        const transaction = await pending(id);
        if (transaction.accountId) return askTarget(ctx, transaction, transaction.accountId);
        const sources = await accountsFor(transaction.currency);
        if (sources.length < 2) throw new ValidationError('Necesitas dos cuentas en la misma moneda. Créalas en el panel.');
        await ctx.reply('¿Desde qué cuenta salió?', grid(sources.map((a) => button(a.name, 'src', id, a._id))));
    });

    action(/^src:(\w{24}):(\w{24})$/, async (ctx, id, accountId) => {
        await pending(id);
        const transaction = await updateTransaction(id, { accountId });
        await ctx.editMessageText('Cuenta de origen elegida.');
        await askTarget(ctx, transaction, accountId);
    });

    action(/^dst:(\w{24}):(\w{24})$/, async (ctx, id, toAccountId) => {
        await pending(id);
        await updateTransaction(id, { type: 'transfer', toAccountId, status: 'confirmed' });
        await ctx.editMessageText('✅ Transferencia registrada.');
    });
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
    });

    bot.start((ctx) => ctx.reply('Envíame la foto de un comprobante para registrar el gasto.'));
    bot.on('photo', handlePhoto);
    registerActions(bot);
    bot.catch((error) => console.error(errorText(error)));
    return bot;
}

module.exports = { createBot };
