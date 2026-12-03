const { randomUUID } = require('crypto');
const { Receipt, Category, Account, Transaction, Recurring } = require('../models');
const { matchRecurring } = require('../domain/recurring');
const { receiptTotalCents, isAmbiguousPayment, receiptDate, matchAccount } = require('../domain/receipt');
const { normalizeCurrency } = require('../domain/money');
const { createTransaction } = require('./transactions');

async function findDuplicate(receipt) {
    const number = receipt.invoice?.number;
    if (!number) return null;
    return Receipt.findOne({ 'invoice.number': number, 'store.name': receipt.store?.name || '' }).lean();
}

// `overrides` trae lo que el usuario escribió junto a la foto: manda sobre lo leído en la imagen.
async function transactionFromReceipt(receipt, { fallbackDate, createdBy = null, forcePending = false, overrides = {} }) {
    const amount = overrides.amount || receiptTotalCents(receipt);
    if (amount <= 0) return null;
    const currency = overrides.currency || normalizeCurrency(receipt.payment?.currency);
    const [accounts, categories] = await Promise.all([Account.find().lean(), Category.find({ kind: 'expense' }).lean()]);
    const wanted = String(receipt.category || '').toLowerCase();
    const category = categories.find((c) => c.name.toLowerCase() === wanted)
        || categories.find((c) => c.name === 'Otros');

    const date = overrides.date || receiptDate(receipt, fallbackDate);
    const merchant = String(receipt.store?.name || '').slice(0, 200);
    const [plans, monthExpenses] = await Promise.all([
        Recurring.find().lean(), Transaction.find({ date: { $regex: `^${date.slice(0, 7)}` } }).lean(),
    ]);

    const plan = matchRecurring(plans, monthExpenses, { merchant, currency, date });

    return createTransaction({
        recurringId: plan?._id || null,
        type: 'expense',
        status: forcePending || isAmbiguousPayment(receipt) ? 'pending' : 'confirmed',
        date,
        amount,
        currency,
        // Una cuenta escrita en otra moneda no sirve: se preguntará después.
        accountId: (overrides.account?.currency === currency ? overrides.account._id : null)
            || matchAccount(accounts, receipt.payment, currency)?._id || null,
        // Un pago recurrente usa la categoría del recurrente, donde está proyectado, salvo que el usuario elija otra.
        categoryId: overrides.category?._id || plan?.categoryId || category?._id || null,
        merchant,
        note: String(overrides.note || '').slice(0, 500),
        receiptId: receipt.id,
        createdBy,
    });
}

// Crea movimientos pendientes para los recibos guardados que todavía no tienen uno.
async function importExistingReceipts(fallbackDate) {
    const linked = new Set(await Transaction.distinct('receiptId'));
    const result = { created: 0, skipped: 0 };
    for await (const receipt of Receipt.find().lean().cursor()) {
        if (linked.has(receipt.id)) continue;
        const created = receipt.createdAt?.toISOString().slice(0, 10);
        const transaction = await transactionFromReceipt(receipt, {
            fallbackDate: created || fallbackDate, forcePending: true,
        });
        result[transaction ? 'created' : 'skipped'] += 1;
    }
    return result;
}

async function saveReceipt(data) {
    return Receipt.create({ ...data, id: randomUUID() });
}

module.exports = { findDuplicate, transactionFromReceipt, importExistingReceipts, saveReceipt };
