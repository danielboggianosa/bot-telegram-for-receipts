const { itemPrice } = require('./receiptInsights');
const { formatMoney } = require('./money');

// Aviso solo si la subida es notoria: al menos 5 % y 10 céntimos por unidad.
const MIN_PERCENT = 5;
const MIN_CENTS = 10;

/**
 * Productos del comprobante nuevo que cuestan más que la última vez que se compraron.
 * @param {Array} items  Líneas del comprobante nuevo.
 * @param {Array<{ items: Array, date: string, store: string }>} previous  Compras anteriores en la misma moneda.
 */
function priceIncreases(items, previous) {
    const last = new Map();
    for (const purchase of previous) {
        for (const price of (purchase.items || []).map(itemPrice).filter(Boolean)) {
            const seen = last.get(price.key);
            if (!seen || purchase.date > seen.date) last.set(price.key, { unit: price.unit, date: purchase.date, store: purchase.store });
        }
    }
    // Si el producto aparece dos veces en el comprobante, cuenta el precio más alto.
    const current = new Map();
    for (const price of (items || []).map(itemPrice).filter(Boolean)) {
        if (!current.has(price.key) || price.unit > current.get(price.key).unit) current.set(price.key, price);
    }
    return [...current.values()].flatMap(({ key, name, unit }) => {
        const before = last.get(key);
        if (!before) return [];
        const difference = unit - before.unit;
        const percent = Math.round((difference / before.unit) * 100);
        if (difference < MIN_CENTS || percent < MIN_PERCENT) return [];
        return [{ name, before: before.unit, now: unit, percent, store: before.store, date: before.date }];
    }).sort((a, b) => b.percent - a.percent);
}

const shortDay = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

function priceAlertText(alerts, currency) {
    if (!alerts.length) return '';
    const lines = alerts.slice(0, 10).map((a) => `• ${a.name}: ${formatMoney(a.before, currency)} → ${formatMoney(a.now, currency)} (+${a.percent} %)`
        + ` · antes en ${a.store || 'otra tienda'} el ${shortDay(a.date)}`);
    const more = alerts.length > 10 ? `\n…y ${alerts.length - 10} más.` : '';
    return `📈 Subieron de precio desde tu última compra:\n${lines.join('\n')}${more}`;
}

module.exports = { priceIncreases, priceAlertText };
