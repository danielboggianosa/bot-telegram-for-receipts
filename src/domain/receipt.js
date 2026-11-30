const { toCents, normalizeCurrency } = require('./money');
const { isDate } = require('./dates');

const amount = (value) => {
    const cents = toCents(value);
    return cents === null ? 0 : cents / 100;
};

// Ajusta la respuesta del modelo al esquema que se guarda en MongoDB.
function normalizeReceipt(raw) {
    const items = Array.isArray(raw.items) ? raw.items : [];
    return {
        ...raw,
        items: items.map((item) => ({
            ...item,
            quantity: Number(item.quantity) || 0,
            unit_price: amount(item.unit_price),
            discount: amount(item.discount),
            total: amount(item.total),
        })),
        totals: Object.fromEntries(Object.entries(raw.totals || {}).map(([k, v]) => [k, amount(v)])),
        payment: {
            ...raw.payment,
            amount: amount(raw.payment?.amount),
            currency: normalizeCurrency(raw.payment?.currency),
        },
    };
}

const receiptTotalCents = (receipt) =>
    toCents(receipt.totals?.total_sale?.toString()) || toCents(receipt.payment?.amount?.toString()) || 0;

// Un Yape, Plin o transferencia puede ser un gasto o dinero entre cuentas propias.
const isAmbiguousPayment = (receipt) =>
    /yape|plin|transfer/i.test(`${receipt.payment?.method || ''} ${receipt.invoice?.invoice_type || ''}`);

function receiptDate(receipt, fallback) {
    const date = receipt.invoice?.issue_date;
    return isDate(date) ? date : fallback;
}

// Elige la cuenta solo cuando hay una única coincidencia.
function matchAccount(accounts, payment = {}, currency) {
    const candidates = accounts.filter((a) => a.currency === currency && !a.archived);
    const card = String(payment.card || '').replace(/\D/g, '').slice(-4);
    const method = String(payment.method || '').toLowerCase();
    const unique = (list) => (list.length === 1 ? list[0] : null);

    if (card.length === 4) {
        const byCard = unique(candidates.filter((a) => a.last4 === card));
        if (byCard) return byCard;
    }
    if (!method) return null;
    return unique(candidates.filter((a) => (a.paymentMethods || []).some((m) => m && method.includes(m.toLowerCase()))));
}

module.exports = { normalizeReceipt, receiptTotalCents, isAmbiguousPayment, receiptDate, matchAccount };
