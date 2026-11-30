// Todos los montos se guardan como céntimos enteros.
const CURRENCIES = ['PEN', 'USD'];

function toCents(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(String(value).replace(/[^\d.-]/g, ''));
    return Number.isFinite(number) ? Math.round(number * 100) : null;
}

function normalizeCurrency(value) {
    const text = String(value || '').toUpperCase();
    return /USD|US\$|D[OÓ]LAR/.test(text) ? 'USD' : 'PEN';
}

function formatMoney(cents, currency) {
    return `${currency === 'USD' ? 'US$' : 'S/'} ${(cents / 100).toFixed(2)}`;
}

module.exports = { CURRENCIES, toCents, normalizeCurrency, formatMoney };
