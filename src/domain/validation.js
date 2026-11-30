const { CURRENCIES } = require('./money');
const { isDate } = require('./dates');

class ValidationError extends Error {}

const check = (condition, message) => {
    if (!condition) throw new ValidationError(message);
};

function validateSplits({ type, amount, splits }) {
    if (splits === undefined || splits === null) return;
    check(Array.isArray(splits), 'División no válida');
    if (!splits.length) return;
    check(type === 'expense' || type === 'income', 'Solo los gastos e ingresos se pueden dividir');
    check(splits.length >= 2, 'Una división necesita al menos dos categorías');
    check(splits.every((s) => s?.categoryId), 'Cada parte necesita una categoría');
    check(splits.every((s) => Number.isSafeInteger(s.amount) && s.amount > 0), 'Cada parte necesita un monto mayor que cero');
    check(new Set(splits.map((s) => String(s.categoryId))).size === splits.length, 'No repitas categorías en la división');
    check(splits.reduce((total, s) => total + s.amount, 0) === amount, 'Las partes deben sumar el monto total');
}

// Reglas de un movimiento. `accounts` es un Map id -> cuenta.
function validateTransaction(t, accounts) {
    check(['expense', 'income', 'transfer', 'adjustment'].includes(t.type), 'Tipo de movimiento no válido');
    check(['confirmed', 'pending'].includes(t.status), 'Estado no válido');
    check(isDate(t.date), 'Fecha no válida');
    if (t.type === 'adjustment') {
        check(Number.isSafeInteger(t.amount) && t.amount !== 0, 'El ajuste no puede ser cero');
        check(t.accountId, 'Un ajuste necesita una cuenta');
    } else {
        check(Number.isSafeInteger(t.amount) && t.amount > 0, 'El monto debe ser mayor que cero');
    }
    check(CURRENCIES.includes(t.currency), 'Moneda no válida');

    validateSplits(t);

    const account = t.accountId ? accounts.get(String(t.accountId)) : null;
    check(!t.accountId || account, 'La cuenta no existe');
    check(!account || account.currency === t.currency, 'La moneda no coincide con la de la cuenta');

    if (t.type !== 'transfer') return;
    const target = t.toAccountId ? accounts.get(String(t.toAccountId)) : null;
    check(account && target, 'Una transferencia necesita cuenta de origen y de destino');
    check(String(t.accountId) !== String(t.toAccountId), 'Las cuentas deben ser distintas');
    if (target.currency !== t.currency) {
        check(Number.isSafeInteger(t.toAmount) && t.toAmount > 0, 'Indica el monto recibido en la otra moneda');
    }
}

module.exports = { ValidationError, validateTransaction, check };
