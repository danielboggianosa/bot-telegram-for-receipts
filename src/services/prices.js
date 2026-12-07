const { Transaction, Receipt } = require('../models');
const { priceIncreases } = require('../domain/prices');
const { addMonths } = require('../domain/dates');

/**
 * Compara los productos de un comprobante recién registrado con las compras del último año
 * en la misma moneda. Nunca impide registrar el gasto: ante un error devuelve una lista vacía.
 */
async function priceAlertsFor(receipt, transaction) {
    try {
        if (!receipt?.items?.length || transaction?.type !== 'expense') return [];
        const since = `${addMonths(transaction.date.slice(0, 7), -12)}-01`;
        const earlier = await Transaction.find({
            type: 'expense', currency: transaction.currency, receiptId: { $nin: [null, receipt.id] },
            date: { $gte: since, $lte: transaction.date },
        }, { receiptId: 1, date: 1, merchant: 1 }).lean();
        if (!earlier.length) return [];
        const receipts = await Receipt.find({ id: { $in: earlier.map((t) => t.receiptId) }, 'items.0': { $exists: true } },
            { id: 1, items: 1, store: 1 }).lean();
        const byId = new Map(receipts.map((r) => [r.id, r]));
        const previous = earlier.filter((t) => byId.has(t.receiptId)).map((t) => {
            const r = byId.get(t.receiptId);
            return { date: t.date, store: String(r.store?.name || t.merchant || '').trim(), items: r.items };
        });
        return priceIncreases(receipt.items, previous);
    } catch (error) {
        console.error('No se pudieron comparar los precios:', error.message);
        return [];
    }
}

module.exports = { priceAlertsFor };
