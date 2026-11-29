const { CURRENCIES } = require('./money');
const { isDate } = require('./dates');

class ValidationError extends Error {}

const check = (condition, message) => {
    if (!condition) throw new ValidationError(message);
};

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
