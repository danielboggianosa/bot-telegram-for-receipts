const { toCents } = require('./money');
const { forSpending } = require('./share');

// Análisis con lo que la IA leyó de los comprobantes: productos, formas de pago y precios por tienda.

const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Agrupa variantes del mismo producto: sin tildes, mayúsculas, signos ni espacios dobles.
const productKey = (name) => plain(name).replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/(\d) (ml|l|lt|g|gr|kg|un|und|oz)\b/g, '$1$2');
const cents = (value) => (value === null || value === undefined ? null : toCents(value.toString()));

// Precio de una línea del comprobante, en céntimos. null si no se puede leer.
function itemPrice(item) {
    const key = productKey(item?.description);
    if (!key) return null;
    const quantity = Number(item.quantity) || 1;
    const total = cents(item.total) ?? Math.round((cents(item.unit_price) || 0) * quantity);
    if (!total || total < 0) return null;
    return { key, name: String(item.description).trim(), quantity, total, unit: cents(item.unit_price) || Math.round(total / quantity) };
}

function paymentLabel(payment = {}) {
    const method = String(payment.method || '').trim();
    const card = String(payment.card || '').replace(/\D/g, '').slice(-4);
    if (!method && !card) return 'Sin dato';
    return [method || 'Tarjeta', card && `•••• ${card}`].filter(Boolean).join(' ');
}

/**
 * @param {Array} transactions  Gastos con receiptId.
 * @param {Map<string, object>} receipts  Recibos por id.
 */
function receiptInsights(transactions, receipts, { currency, from, to }) {
    const rows = forSpending(transactions)
        .filter((t) => t.type === 'expense' && t.currency === currency && t.date >= from && t.date <= to && t.receiptId)
        .map((t) => ({ t, r: receipts.get(t.receiptId) }))
        .filter(({ r }) => r);

    const products = new Map();
    const payments = new Map();
    let withItems = 0;
    for (const { t, r } of rows) {
        const store = String(r.store?.name || t.merchant || 'Sin comercio').trim();
        const label = paymentLabel(r.payment);
        const pay = payments.get(label) || { label, count: 0, total: 0 };
        pay.count += 1;
        pay.total += t.amount;
        payments.set(label, pay);

        if ((r.items || []).some((i) => productKey(i.description))) withItems += 1;
        for (const price of (r.items || []).map(itemPrice).filter(Boolean)) {
            const { key, quantity, total, unit } = price;
            const product = products.get(key) || { name: price.name, times: 0, quantity: 0, total: 0, stores: new Map(), last: '' };
            product.times += 1;
            product.quantity += quantity;
            product.total += total;
            if (t.date > product.last) product.last = t.date;
            const at = product.stores.get(store) || { store, min: unit, max: unit, last: unit, date: t.date };
            at.min = Math.min(at.min, unit);
            at.max = Math.max(at.max, unit);
            if (t.date >= at.date) { at.last = unit; at.date = t.date; }
            product.stores.set(store, at);
            products.set(key, product);
        }
    }

    const list = [...products.values()].map((p) => ({
        name: p.name, times: p.times, quantity: Math.round(p.quantity * 100) / 100, total: p.total,
        average: Math.round(p.total / p.quantity), last: p.last,
        stores: [...p.stores.values()].sort((a, b) => a.last - b.last),
    }));
    // Mismo producto en dos o más tiendas: cuánto cuesta de más en la más cara (último precio visto).
    const compare = list.filter((p) => p.stores.length > 1).map((p) => {
        const cheapest = p.stores[0];
        const priciest = p.stores.at(-1);
        return { name: p.name, cheapest, priciest, difference: priciest.last - cheapest.last };
    }).filter((p) => p.difference > 0).sort((a, b) => b.difference - a.difference);

    return {
        currency, from, to,
        receipts: rows.length,
        withItems,
        products: list.sort((a, b) => b.total - a.total).slice(0, 30),
        payments: [...payments.values()].sort((a, b) => b.total - a.total),
        compare: compare.slice(0, 20),
    };
}

module.exports = { receiptInsights, productKey, paymentLabel, itemPrice };
