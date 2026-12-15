const { Transaction, Receipt, Recurring, BotState, Category } = require('../models');
const { ValidationError } = require('../domain/validation');
const { parseText } = require('../domain/caption');
const { formatMoney } = require('../domain/money');
const { today } = require('../domain/dates');
const { config } = require('../config');
const { updateTransaction } = require('../services/transactions');
const { deleteImage } = require('../services/storage');
const { button, grid, editMenu, lookups, describe, budgetAlert } = require('./views');
const { showRegistered, askAccount, askCategory, allCategoryButtons, expenseCategories, accountsFor, isOthers } = require('./flows');
const { registerPayment } = require('./commands');
const { settleShared } = require('../services/shared');
const { sharesOf, equalShare } = require('../domain/share');

const ID = '(\\w{24})';
const STATE_MINUTES = 15;

async function existing(id) {
    const transaction = await Transaction.findById(id);
    if (!transaction) throw new ValidationError('Este movimiento ya no existe.');
    return transaction;
}

async function pending(id) {
    const transaction = await existing(id);
    if (transaction.status !== 'pending') throw new ValidationError('Este movimiento ya fue procesado.');
    return transaction;
}

const expectReply = (chatId, action, transactionId) => BotState.findByIdAndUpdate(chatId,
    { action, transactionId: String(transactionId), expiresAt: new Date(Date.now() + STATE_MINUTES * 60_000) },
    { upsert: true });

// Respuesta escrita que el bot está esperando, si no venció.
async function takeState(chatId) {
    const state = await BotState.findById(chatId).lean();
    return state && state.expiresAt > new Date() ? state : null;
}

const clearState = (chatId) => BotState.deleteOne({ _id: chatId });

// «30 alimentación, 20 limpieza». Lo que falte para el total queda en la categoría actual.
async function splitFromText(transaction, text) {
    const categories = await expenseCategories();
    const parts = text.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean).map((part) => {
        const parsed = parseText(part, { categories, today: today(config.timezone) });
        if (!parsed.amount || !parsed.category) throw new ValidationError(`No entendí «${part}». Escribe el monto y la categoría.`);
        return { categoryId: String(parsed.category._id), amount: parsed.amount };
    });
    const total = parts.reduce((s, p) => s + p.amount, 0);
    const missing = transaction.amount - total;
    const current = String(transaction.categoryId || '');
    if (missing > 0 && current && !parts.some((p) => p.categoryId === current)) parts.push({ categoryId: current, amount: missing });
    const assigned = parts.reduce((s, p) => s + p.amount, 0);
    if (assigned !== transaction.amount) {
        throw new ValidationError(`Las partes suman ${formatMoney(assigned, transaction.currency)} y el total es `
            + `${formatMoney(transaction.amount, transaction.currency)}. Vuelve a escribirlas o usa /cancelar.`);
    }
    return parts;
}

// Responde a lo que el bot pidió por escrito. Devuelve false si no esperaba nada.
async function handleReply(ctx, text) {
    const state = await takeState(ctx.chat.id);
    if (!state) return false;
    const transaction = await Transaction.findById(state.transactionId);
    if (!transaction) {
        await clearState(ctx.chat.id);
        return false;
    }
    if (state.action === 'note') {
        const updated = await updateTransaction(transaction.id, { note: text.slice(0, 500) });
        await clearState(ctx.chat.id);
        await ctx.reply(`📝 Nota guardada.\n${describe(updated, await lookups())}`, editMenu(updated.id));
        return true;
    }
    if (state.action === 'split') {
        const splits = await splitFromText(transaction, text);
        const updated = await updateTransaction(transaction.id, { splits, categoryId: null });
        await clearState(ctx.chat.id);
        await ctx.reply(`✂️ Gasto dividido.\n${describe(updated, await lookups())}`, editMenu(updated.id));
        await budgetAlert(ctx, updated);
        return true;
    }
    if (state.action === 'share') {
        const shares = sharesFromText(transaction, text);
        const updated = await updateTransaction(transaction.id, { shares });
        await clearState(ctx.chat.id);
        await ctx.reply(`👥 Anotado.\n${describe(updated, await lookups())}\n\nCuando te pague usa /deben.`, editMenu(updated.id));
        return true;
    }
    await clearState(ctx.chat.id);
    return false;
}

// «Ana 25», «Ana mitad», «Ana» (la mitad) o varias personas: «Ana, Luis» (partes iguales contigo) o «Ana 25, Luis 30».
function sharesFromText(transaction, text) {
    const parts = text.split(/[,;\n]| y /i).map((p) => p.trim()).filter(Boolean);
    const people = parts.map((part) => {
        const half = /\bmitad\b/i.test(part);
        const parsed = parseText(part.replace(/\bmitad\b/i, ''), { today: today(config.timezone) });
        const name = parsed.description.replace(/\s+/g, ' ').trim().slice(0, 60);
        if (!name) throw new ValidationError('Escribe el nombre de cada persona, por ejemplo «Ana 25», «Ana mitad» o «Ana, Luis».');
        return { with: name, amount: half ? Math.round(transaction.amount / 2) : parsed.amount || null };
    });
    // Quienes no tienen monto se reparten en partes iguales lo que queda, contigo incluido.
    const fixed = people.reduce((total, p) => total + (p.amount || 0), 0);
    const open = people.filter((p) => !p.amount);
    const each = equalShare(Math.max(0, transaction.amount - fixed), open.length);
    const shares = people.map((p) => ({ with: p.with, amount: p.amount || each, settledAt: null, settlementId: null }));
    if (shares.reduce((total, s) => total + s.amount, 0) > transaction.amount) {
        throw new ValidationError(`Entre todos no pueden deberte más que el gasto (${formatMoney(transaction.amount, transaction.currency)}).`);
    }
    return shares;
}

function registerActions(bot, wrap) {
    const action = (pattern, handler) => bot.action(pattern, wrap(async (ctx) => {
        await ctx.answerCbQuery().catch(() => {});
        await handler(ctx, ...ctx.match.slice(1));
    }));
    // Quita los botones del mensaje y deja un texto final; si no se puede editar, responde aparte.
    const settle = (ctx, text) => ctx.editMessageText(text).catch(() => ctx.reply(text));

    // Gasto o transferencia (Yape, Plin, transferencias).
    action(new RegExp(`^exp:${ID}$`), async (ctx, id) => {
        await pending(id);
        const transaction = await updateTransaction(id, { status: 'confirmed' });
        await ctx.editMessageReplyMarkup().catch(() => {});
        await showRegistered(ctx, transaction);
        if (isOthers(transaction.categoryId, await expenseCategories())) await askCategory(ctx, transaction);
        if (!transaction.accountId) await askAccount(ctx, transaction);
    });

    action(new RegExp(`^acc:${ID}:${ID}$`), async (ctx, id, accountId) => {
        const transaction = await updateTransaction(id, { accountId });
        if (!transaction) throw new ValidationError('Este movimiento ya no existe.');
        const names = await lookups();
        await settle(ctx, `✅ Cuenta: ${names.account.get(accountId)}`);
    });

    action(new RegExp(`^cat:${ID}:${ID}$`), async (ctx, id, categoryId) => {
        const transaction = await updateTransaction(id, { categoryId, splits: [] });
        if (!transaction) throw new ValidationError('Este movimiento ya no existe.');
        const category = await Category.findById(categoryId).lean();
        await settle(ctx, `✅ Categoría: ${category?.name || '?'}`);
        await budgetAlert(ctx, transaction);
    });

    // «Otra…»: cambia las sugerencias por la lista completa.
    action(new RegExp(`^cats:${ID}$`), async (ctx, id) => {
        await existing(id);
        await ctx.editMessageReplyMarkup(grid(allCategoryButtons(await expenseCategories(), id)).reply_markup);
    });

    // Menú de corrección.
    action(new RegExp(`^ecat:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        if (transaction.type !== 'expense') throw new ValidationError('Solo los gastos tienen categoría desde el bot.');
        await ctx.reply('¿Qué categoría es?', grid(allCategoryButtons(await expenseCategories(), id)));
    });

    action(new RegExp(`^eacc:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        const accounts = await accountsFor(transaction.currency);
        if (!accounts.length) throw new ValidationError(`No tienes cuentas en ${transaction.currency}. Créalas en el panel.`);
        await ctx.reply('¿Con qué cuenta pagaste?', grid(accounts.map((a) => button(a.name, 'acc', id, a._id))));
    });

    action(new RegExp(`^note:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        await expectReply(ctx.chat.id, 'note', id);
        const current = transaction.note ? `\nNota actual: ${transaction.note}` : '';
        await ctx.reply(`Escribe la nota para este gasto.${current}\n(/cancelar para no cambiarla)`);
    });

    action(new RegExp(`^split:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        if (transaction.type !== 'expense') throw new ValidationError('Solo los gastos se pueden dividir desde el bot.');
        await expectReply(ctx.chat.id, 'split', id);
        await ctx.reply(`Escribe las partes de ${formatMoney(transaction.amount, transaction.currency)} separadas por comas, `
            + 'por ejemplo «30 alimentación, 20 hogar». Lo que falte queda en la categoría actual.\n(/cancelar para no dividir)');
    });

    action(new RegExp(`^shr:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        if (transaction.type !== 'expense') throw new ValidationError('Solo un gasto se puede compartir.');
        await expectReply(ctx.chat.id, 'share', id);
        await ctx.reply(`¿Con quién lo compartiste y cuánto te debe cada uno? Ej.: «Ana 25», «Ana mitad» `
            + `(${formatMoney(Math.round(transaction.amount / 2), transaction.currency)}) o «Ana, Luis» para partes iguales contigo.\n(/cancelar para no cambiarlo)`);
    });

    // Te devolvieron un gasto compartido: elige la cuenta donde entró el dinero.
    // Los botones antiguos no traen la persona: es la primera.
    action(new RegExp(`^own:${ID}(?::(\\d+))?$`), async (ctx, id, person = '0') => {
        const transaction = await existing(id);
        const share = sharesOf(transaction)[Number(person)];
        if (!share || share.settledAt) throw new ValidationError('Esa parte ya está saldada.');
        const accounts = await accountsFor(transaction.currency);
        await ctx.reply(`¿A qué cuenta entró lo que te devolvió ${share.with}?`,
            grid([...accounts.map((a) => button(a.name, 'owa', id, person, a._id)), button('Efectivo / sin cuenta', 'owa', id, person, '0'.repeat(24))]));
    });
    action(new RegExp(`^owa:${ID}:(?:(\\d+):)?${ID}$`), async (ctx, id, person = '0', accountId) => {
        const result = await settleShared(id, { date: today(config.timezone), accountId: /^0+$/.test(accountId) ? null : accountId, person: Number(person) });
        if (!result) throw new ValidationError('Este movimiento ya no existe.');
        await settle(ctx, `✅ ${result.share.with} te devolvió ${formatMoney(result.income.amount, result.income.currency)}. Lo registré como ingreso.`);
    });

    action(new RegExp(`^del:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        await ctx.reply(`¿Eliminar este movimiento?\n${describe(transaction, await lookups())}`,
            grid([button('🗑️ Sí, eliminar', 'delok', id), button('No', 'delno', id)]));
    });

    action(new RegExp(`^delno:${ID}$`), (ctx) => settle(ctx, 'Se mantiene el movimiento.'));

    // Borra también el comprobante y su foto, así se puede volver a enviar.
    action(new RegExp(`^delok:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        await transaction.deleteOne();
        if (transaction.receiptId) {
            const receipt = await Receipt.findOneAndDelete({ id: transaction.receiptId }).lean();
            if (receipt?.image_key) {
                await deleteImage(receipt.image_key).catch((error) => console.error('No se pudo borrar la foto:', error.name));
            }
        }
        await clearState(ctx.chat.id);
        await settle(ctx, '🗑️ Movimiento eliminado.');
    });

    // Desde /ultimos y /pendientes.
    action(new RegExp(`^ed:${ID}$`), async (ctx, id) => {
        const transaction = await existing(id);
        await ctx.reply(describe(transaction, await lookups()), editMenu(id));
    });

    action(new RegExp(`^rev:${ID}$`), async (ctx, id) => {
        const transaction = await pending(id);
        await ctx.reply(`${describe(transaction, await lookups())}\n\n¿Es un gasto o una transferencia entre tus cuentas?`, grid([
            button('Es gasto', 'exp', id), button('Transferencia propia', 'trf', id),
        ]));
    });

    const plan = async (id) => {
        const found = await Recurring.findById(id).lean();
        if (!found) throw new ValidationError('Ese recurrente ya no existe.');
        return found;
    };
    action(new RegExp(`^pay:${ID}$`), async (ctx, id) => {
        await ctx.editMessageReplyMarkup().catch(() => {});
        await registerPayment(ctx, await plan(id));
    });
    action(new RegExp(`^payok:${ID}$`), async (ctx, id) => {
        await ctx.editMessageReplyMarkup().catch(() => {});
        await registerPayment(ctx, await plan(id), { force: true });
    });

    // Transferencia: primero la cuenta de origen (si falta) y luego la de destino.
    const askTarget = async (ctx, transaction, accountId) => {
        const targets = await accountsFor(transaction.currency, accountId);
        if (!targets.length) throw new ValidationError('Necesitas otra cuenta en la misma moneda. Créala en el panel.');
        await ctx.reply('¿A qué cuenta llegó el dinero?', grid(targets.map((a) => button(a.name, 'dst', transaction.id, a._id))));
    };

    action(new RegExp(`^trf:${ID}$`), async (ctx, id) => {
        const transaction = await pending(id);
        await ctx.editMessageReplyMarkup().catch(() => {});
        if (transaction.accountId) return askTarget(ctx, transaction, transaction.accountId);
        const sources = await accountsFor(transaction.currency);
        if (sources.length < 2) throw new ValidationError('Necesitas dos cuentas en la misma moneda. Créalas en el panel.');
        return ctx.reply('¿Desde qué cuenta salió?', grid(sources.map((a) => button(a.name, 'src', id, a._id))));
    });

    action(new RegExp(`^src:${ID}:${ID}$`), async (ctx, id, accountId) => {
        await pending(id);
        const transaction = await updateTransaction(id, { accountId });
        await settle(ctx, 'Cuenta de origen elegida.');
        await askTarget(ctx, transaction, accountId);
    });

    action(new RegExp(`^dst:${ID}:${ID}$`), async (ctx, id, toAccountId) => {
        await pending(id);
        const transaction = await updateTransaction(id, { type: 'transfer', toAccountId, status: 'confirmed' });
        await settle(ctx, `✅ Transferencia registrada.\n${describe(transaction, await lookups())}`);
    });
}

module.exports = { registerActions, handleReply, clearState, splitFromText, sharesFromText };
