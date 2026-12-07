const { randomUUID } = require('crypto');
const { Category, Account, AiUsage } = require('../models');
const { normalizeReceipt } = require('../domain/receipt');
const { parseText, plain } = require('../domain/caption');
const { readReceipt } = require('./vision');
const { saveImage } = require('./storage');
const { saveReceipt, findDuplicate, transactionFromReceipt } = require('./receipts');
const { findRule } = require('./rules');
const { priceAlertsFor } = require('./prices');

// La medición nunca debe impedir que se registre un gasto.
const safely = (promise) => promise.catch((error) => {
    console.error('No se pudo guardar el consumo de tokens:', error.message);
    return null;
});

// Nombres de categoría devueltos por OpenAI -> ids existentes, sin repetir.
function categoryIds(names, categories) {
    const byName = new Map(categories.map((c) => [plain(c.name), String(c._id)]));
    return [...new Set((names || []).map((n) => byName.get(plain(n))).filter(Boolean))];
}

/**
 * Lee un comprobante y registra el gasto. Lo usan el bot (foto de Telegram) y el panel web (subida).
 * Devuelve `{ status }`: unreadable, duplicate, noAmount o saved (con transaction, suggested, unsure y priceAlerts).
 */
async function processReceiptImage(image, { caption = '', today, createdBy = null, chat = null }) {
    let usage = null;
    const track = (changes) => usage && safely(AiUsage.updateOne({ _id: usage._id }, changes).exec());
    const [categories, accounts] = await Promise.all([
        Category.find({ kind: 'expense' }).sort('name').lean(), Account.find().lean(),
    ]);
    const written = caption ? parseText(caption, { categories, accounts, today }) : null;
    const overrides = written ? {
        amount: written.amount, currency: written.currency, date: written.date,
        account: written.account, category: written.category, note: written.description,
    } : {};

    let raw = await readReceipt(image, caption, categories.map((c) => c.name), async (measured) => {
        usage = await safely(AiUsage.create({ ...measured, date: today }));
    });
    if (!raw.success) {
        // Si el texto trae el monto, se registra con eso y se guarda la foto igual.
        if (!overrides.amount) {
            await track({ status: 'unreadable' });
            return { status: 'unreadable', message: raw.message || 'No se ha reconocido el texto en la imagen. Puedes escribir el monto junto a la foto.' };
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
        return { status: 'duplicate', duplicate, message: `Este comprobante ya estaba registrado (ID: ${duplicate.id}).` };
    }

    data.image_key = await saveImage(`${randomUUID()}.jpg`, image);
    // La respuesta completa de la IA, para no perder datos que el esquema no tiene.
    data.raw = raw;
    if (chat) data.chat = chat;
    if (caption) data.caption = caption.slice(0, 1000);
    const receipt = await saveReceipt(data);

    let transaction;
    try {
        transaction = await transactionFromReceipt(receipt.toObject(), { fallbackDate: today, createdBy, overrides });
    } catch (error) {
        // Sin movimiento no dejamos el recibo huérfano: así se puede reenviar la foto.
        await receipt.deleteOne();
        throw error;
    }
    await track({ status: 'saved', receiptId: receipt.id, merchant: String(data.store?.name || '') });

    const detail = String(raw.data_in_text || '').slice(0, 2500);
    if (!transaction) return { status: 'noAmount', receipt, detail };

    // Se pregunta si el usuario no la indicó, no es un recurrente y el modelo dudó o no eligió una válida.
    const suggested = categoryIds([raw.category, ...(raw.category_options || [])], categories);
    const unsure = !overrides.category && !transaction.recurringId
        && (raw.category_confidence !== 'alta' || !categoryIds([raw.category], categories).length);
    const priceAlerts = await priceAlertsFor(receipt.toObject(), transaction);
    return { status: 'saved', receipt, transaction, detail, suggested, unsure, priceAlerts };
}

module.exports = { processReceiptImage, categoryIds, safely };
