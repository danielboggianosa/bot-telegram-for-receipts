const { randomUUID } = require('crypto');
const { Category, Account, Transaction, Recurring, AiUsage } = require('../models');
const { normalizeReceipt } = require('../domain/receipt');
const { parseText, plain } = require('../domain/caption');
const { matchRecurring } = require('../domain/recurring');
const { today } = require('../domain/dates');
const { config } = require('../config');
const { readReceipt, classifyText } = require('../services/vision');
const { saveImage } = require('../services/storage');
const { saveReceipt, findDuplicate, transactionFromReceipt } = require('../services/receipts');
const { createTransaction } = require('../services/transactions');
const { findRule } = require('../services/rules');
const { button, grid, editMenu, lookups, describe, budgetAlert } = require('./views');

const now = () => today(config.timezone);

// La medición nunca debe impedir que se registre un gasto.
const safely = (promise) => promise.catch((error) => {
    console.error('No se pudo guardar el consumo de tokens:', error.message);
    return null;
});

const expenseCategories = () => Category.find({ kind: 'expense' }).sort('name').lean();
const accountsFor = (currency, excludeId) =>
    Account.find({ currency, archived: false, _id: { $ne: excludeId || null } }).sort('name').lean();

// Nombres de categoría devueltos por OpenAI -> ids existentes, sin repetir.
function categoryIds(names, categories) {
    const byName = new Map(categories.map((c) => [plain(c.name), String(c._id)]));
    return [...new Set((names || []).map((n) => byName.get(plain(n))).filter(Boolean))];
}

async function showRegistered(ctx, transaction, { title = '✅ Gasto registrado', detail = '' } = {}) {
    const text = `${detail ? `${detail}\n\n` : ''}${title}\n${describe(transaction, await lookups())}`;
    await ctx.reply(text.slice(0, 4000), editMenu(transaction.id));
    await budgetAlert(ctx, transaction);
}

async function askAccount(ctx, transaction) {
    const accounts = await accountsFor(transaction.currency);
    if (!accounts.length) return;
    await ctx.reply('¿Con qué cuenta pagaste?', grid(accounts.map((a) => button(a.name, 'acc', transaction.id, a._id))));
}

const allCategoryButtons = (categories, id) => categories.map((c) => button(c.name, 'cat', id, c._id));

// Pregunta la categoría con las opciones sugeridas; sin sugerencias, muestra todas.
async function askCategory(ctx, transaction, suggested = []) {
    const categories = await expenseCategories();
    const current = String(transaction.categoryId || '');
    const options = suggested.filter((id) => categories.some((c) => String(c._id) === id)).slice(0, 3);
    const currentName = categories.find((c) => String(c._id) === current)?.name;
    const question = currentName ? `No estoy seguro de la categoría (puse ${currentName}). ¿Cuál es?` : '¿Qué categoría es?';
    if (!options.length) return ctx.reply(question, grid(allCategoryButtons(categories, transaction.id)));
    const buttons = options.map((id) => {
        const name = categories.find((c) => String(c._id) === id).name;
        return button(id === current ? `✓ ${name}` : name, 'cat', transaction.id, id);
    });
    return ctx.reply(question, grid([...buttons, button('Otra…', 'cats', transaction.id)]));
}

const isOthers = (categoryId, categories) =>
    !categoryId || categories.find((c) => String(c._id) === String(categoryId))?.name === 'Otros';

async function handlePhoto(ctx) {
    let usage = null;
    const track = (changes) => usage && safely(AiUsage.updateOne({ _id: usage._id }, changes).exec());
    const photo = ctx.message.photo.at(-1);
    const url = await ctx.telegram.getFileLink(photo.file_id);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`No se pudo descargar la imagen (${response.status})`);
    const image = Buffer.from(await response.arrayBuffer());

    const [categories, accounts] = await Promise.all([expenseCategories(), Account.find().lean()]);
    const caption = ctx.message.caption || '';
    const written = caption ? parseText(caption, { categories, accounts, today: now() }) : null;
    const overrides = written ? {
        amount: written.amount, currency: written.currency, date: written.date,
        account: written.account, category: written.category, note: written.description,
    } : {};

    let raw = await readReceipt(image, caption, categories.map((c) => c.name), async (measured) => {
        usage = await safely(AiUsage.create({ ...measured, date: now() }));
    });
    if (!raw.success) {
        // Si el texto trae el monto, se registra con eso y se guarda la foto igual.
        if (!overrides.amount) {
            await track({ status: 'unreadable' });
            return ctx.reply(raw.message || 'No se ha reconocido el texto en la imagen. Puedes escribir el monto junto a la foto.');
        }
        raw = { success: true, data_in_text: '' };
    }

    const data = normalizeReceipt(raw);
    // Lo aprendido de correcciones anteriores manda sobre la lectura de la IA, pero no sobre lo escrito.
    const rule = await findRule(data.store?.name);
    if (rule?.categoryId && !overrides.category) overrides.category = categories.find((c) => String(c._id) === String(rule.categoryId)) || null;
    if (rule?.accountId && !overrides.account) overrides.account = accounts.find((a) => String(a._id) === String(rule.accountId) && !a.archived) || null;
    const duplicate = await findDuplicate(data);
    if (duplicate) {
        // Sin receiptId: es un intento aparte y no debe sumarse al consumo del recibo original.
        await track({ status: 'duplicate', merchant: String(data.store?.name || '') });
        return ctx.reply(`Este comprobante ya estaba registrado (ID: ${duplicate.id}).`);
    }

    data.image_key = await saveImage(`${randomUUID()}.jpg`, image);
    data.chat = { ...ctx.chat, id: ctx.chat.id };
    const receipt = await saveReceipt(data);

    let transaction;
    try {
        transaction = await transactionFromReceipt(receipt.toObject(), {
            fallbackDate: now(), createdBy: ctx.from.id, overrides,
        });
    } catch (error) {
        // Sin movimiento no dejamos el recibo huérfano: así se puede reenviar la foto.
        await receipt.deleteOne();
        throw error;
    }

    await track({ status: 'saved', receiptId: receipt.id, merchant: String(data.store?.name || '') });

    const detail = String(raw.data_in_text || '').slice(0, 2500);
    if (!transaction) {
        return ctx.reply(`${detail}\n\nGuardé el recibo, pero no encontré un monto. Reenvía la foto escribiendo el monto.`.trim());
    }

    // Se pregunta si el usuario no la indicó, no es un recurrente y el modelo dudó o no eligió una válida.
    const suggested = categoryIds([raw.category, ...(raw.category_options || [])], categories);
    const unsure = !overrides.category && !transaction.recurringId
        && (raw.category_confidence !== 'alta' || !categoryIds([raw.category], categories).length);

    if (transaction.status === 'pending') {
        return ctx.reply(`${detail}\n\n${describe(transaction, await lookups())}\n\n¿Es un gasto o una transferencia entre tus cuentas?`.trim(), grid([
            button('Es gasto', 'exp', transaction.id),
            button('Transferencia propia', 'trf', transaction.id),
        ]));
    }

    await showRegistered(ctx, transaction, { detail });
    if (unsure) await askCategory(ctx, transaction, suggested);
    if (!transaction.accountId) await askAccount(ctx, transaction);
}

// Sugerencia de categoría para un gasto escrito. Si OpenAI falla, se pregunta con todas.
async function suggestCategory(description, categories) {
    if (!description) return { categoryId: null, options: [] };
    try {
        const answer = await classifyText(description, categories.map((c) => c.name), (measured) =>
            safely(AiUsage.create({ ...measured, status: 'text', merchant: description.slice(0, 100), date: now() })));
        const [chosen] = categoryIds([answer.category], categories);
        const options = categoryIds([answer.category, ...(answer.options || [])], categories);
        return { categoryId: answer.confidence === 'alta' ? chosen || null : null, options };
    } catch (error) {
        console.error('No se pudo sugerir la categoría:', error.message);
        return { categoryId: null, options: [] };
    }
}

const TEXT_HELP = 'Para registrar un gasto escribe el monto y una descripción, por ejemplo:\n'
    + '• 25 taxi\n• 35.50 almuerzo restaurantes BCP\n• 20+15.5 supermercado ayer\n• 150 farmacia 3/12\n\n'
    + 'O envía la foto del comprobante. Usa /ayuda para ver los comandos.';

// «25 taxi»: crea el gasto y pregunta lo que falte.
async function handleExpenseText(ctx, text) {
    const [categories, accounts] = await Promise.all([expenseCategories(), Account.find().lean()]);
    const parsed = parseText(text, { categories, accounts, today: now() });
    if (!parsed.amount) return ctx.reply(`No encontré un monto. ${TEXT_HELP}`);

    const actives = accounts.filter((a) => !a.archived);
    const currencies = [...new Set(actives.map((a) => a.currency))];
    // Sin moneda escrita: la de la cuenta indicada o, si todas usan la misma, esa.
    const currency = parsed.currency || parsed.account?.currency || (currencies.length === 1 ? currencies[0] : 'PEN');
    const learned = await findRule(parsed.description);
    const ruleAccount = learned?.accountId && actives.find((a) => String(a._id) === String(learned.accountId));
    const account = parsed.account?.currency === currency ? parsed.account : ruleAccount?.currency === currency ? ruleAccount : null;
    const date = parsed.date || now();
    const description = parsed.description.slice(0, 200);

    const [plans, monthExpenses] = await Promise.all([
        Recurring.find().lean(), Transaction.find({ date: { $regex: `^${date.slice(0, 7)}` } }).lean(),
    ]);
    const plan = matchRecurring(plans, monthExpenses, { merchant: description, currency, date });

    let categoryId = parsed.category?._id || plan?.categoryId || learned?.categoryId || null;
    let options = [];
    if (!categoryId) ({ categoryId, options } = await suggestCategory(description, categories));

    const transaction = await createTransaction({
        type: 'expense', date, amount: parsed.amount, currency, accountId: account?._id || null,
        categoryId: categoryId || categories.find((c) => c.name === 'Otros')?._id || null,
        merchant: description, recurringId: plan?._id || null, createdBy: ctx.from.id,
    });

    await showRegistered(ctx, transaction);
    if (!categoryId) await askCategory(ctx, transaction, options);
    if (!transaction.accountId) await askAccount(ctx, transaction);
}

module.exports = {
    handlePhoto, handleExpenseText, showRegistered, askAccount, askCategory, allCategoryButtons,
    expenseCategories, accountsFor, isOthers, TEXT_HELP,
};
