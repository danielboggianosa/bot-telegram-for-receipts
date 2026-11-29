const { randomUUID } = require('crypto');
const { Receipt, Category, Account, Transaction } = require('../models');
const { receiptTotalCents, isAmbiguousPayment, receiptDate, matchAccount } = require('../domain/receipt');
const { normalizeCurrency } = require('../domain/money');
const { createTransaction } = require('./transactions');

async function findDuplicate(receipt) {
    const number = receipt.invoice?.number;
    if (!number) return null;
    return Receipt.findOne({ 'invoice.number': number, 'store.name': receipt.store?.name || '' }).lean();
}

async function transactionFromReceipt(receipt, { fallbackDate, createdBy = null, forcePending = false }) {
    const amount = receiptTotalCents(receipt);
    if (amount <= 0) return null;
    const currency = normalizeCurrency(receipt.payment?.currency);
    const [accounts, categories] = await Promise.all([Account.find().lean(), Category.find({ kind: 'expense' }).lean()]);
    const wanted = String(receipt.category || '').toLowerCase();
    const category = categories.find((c) => c.name.toLowerCase() === wanted)
        || categories.find((c) => c.name === 'Otros');

    return createTransaction({
        type: 'expense',
        status: forcePending || isAmbiguousPayment(receipt) ? 'pending' : 'confirmed',
        date: receiptDate(receipt, fallbackDate),
        amount,
        currency,
        accountId: matchAccount(accounts, receipt.payment, currency)?._id || null,
        categoryId: category?._id || null,
        merchant: String(receipt.store?.name || '').slice(0, 200),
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
