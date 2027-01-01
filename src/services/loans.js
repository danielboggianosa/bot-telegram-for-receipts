const { Account, Category } = require('../models');
const { check } = require('../domain/validation');
const { isDate } = require('../domain/dates');
const { CURRENCIES } = require('../domain/money');
const { LOAN_START } = require('../domain/finance');
const { createTransaction } = require('./transactions');

// Un préstamo es una cuenta propia. El dinero entra o sale con transferencias, así no cuenta como
// ingreso ni como gasto (no toca presupuestos). Solo los intereses son gasto (o ingreso, si prestaste).

const cents = (value) => Number.isSafeInteger(value) && value > 0;
const sourceOf = async (accountId, currency) => {
    if (!accountId) return null;
    const account = await Account.findById(String(accountId)).lean();
    check(account && !account.archived && account.kind !== 'loan', 'Elige una cuenta activa');
    check(account.currency === currency, 'La cuenta debe estar en la misma moneda que el préstamo');
    return account;
};

/**
 * Crea el préstamo. Con `accountId`, registra el desembolso en esa cuenta en la fecha indicada.
 * Sin cuenta (un préstamo que ya tenías), `pending` es lo que falta pagar hoy.
 */
async function createLoan(input) {
    const { direction, with: other, currency, principal, date, accountId, installments, installmentAmount, dueDay } = input || {};
    check(['borrowed', 'lent'].includes(direction), 'Indica si te prestaron o si prestaste');
    check(typeof other === 'string' && other.trim(), direction === 'borrowed' ? 'Indica quién te prestó' : 'Indica a quién le prestaste');
    check(CURRENCIES.includes(currency), 'Moneda no válida');
    check(cents(principal), 'El monto del préstamo debe ser mayor que cero');
    check(isDate(date), 'Fecha no válida');
    for (const [value, message] of [[installments, 'Número de cuotas no válido'], [installmentAmount, 'Monto de la cuota no válido']]) {
        check(value === null || value === undefined || cents(value), message);
    }
    check(dueDay === null || dueDay === undefined || (Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31), 'El día de pago debe estar entre 1 y 31');
    const pending = input.pending ?? principal;
    check(Number.isSafeInteger(pending) && pending >= 0 && pending <= principal, 'Lo pendiente no puede ser mayor que el préstamo');
    const source = await sourceOf(accountId, currency);
    const sign = direction === 'borrowed' ? -1 : 1;
    const name = String(input.name || '').trim() || `${direction === 'borrowed' ? 'Préstamo de' : 'Préstamo a'} ${other.trim()}`;
    const loan = await Account.create({
        name: name.slice(0, 60), kind: 'loan', currency, initialBalance: source ? 0 : sign * pending,
        loan: { direction, with: other.trim(), principal, startDate: date, installments: installments || null,
            installmentAmount: installmentAmount || null, dueDay: dueDay || null },
    });
    if (source) {
        try {
            await createTransaction({
                type: 'transfer', date, amount: principal, currency,
                accountId: direction === 'borrowed' ? loan._id : source._id,
                toAccountId: direction === 'borrowed' ? source._id : loan._id,
                merchant: name.slice(0, 200), note: LOAN_START,
            });
        } catch (error) {
            await loan.deleteOne();
            throw error;
        }
    }
    return loan;
}

/**
 * Registra un pago (o una devolución, si prestaste). `amount` es lo que se pagó en total;
 * `interest`, la parte que fue interés: esa va como gasto (o ingreso) y el resto baja la deuda.
 */
async function payLoan(loanId, { amount, interest = 0, date, accountId }) {
    const loan = await Account.findById(String(loanId)).lean();
    check(loan && loan.kind === 'loan' && loan.loan, 'El préstamo no existe');
    check(cents(amount), 'El pago debe ser mayor que cero');
    check(Number.isSafeInteger(interest) && interest >= 0 && interest <= amount, 'El interés no puede ser mayor que el pago');
    check(isDate(date), 'Fecha no válida');
    const source = await sourceOf(accountId, loan.currency);
    const borrowed = loan.loan.direction === 'borrowed';
    const capital = amount - interest;
    check(source || capital === 0, borrowed ? 'Elige la cuenta desde la que pagaste' : 'Elige la cuenta donde entró el dinero');
    const created = [];
    if (capital > 0) {
        created.push(await createTransaction({
            type: 'transfer', date, amount: capital, currency: loan.currency,
            accountId: borrowed ? source._id : loan._id, toAccountId: borrowed ? loan._id : source._id,
            merchant: `${borrowed ? 'Pago de' : 'Devolución de'} ${loan.name}`.slice(0, 200), note: '',
        }));
    }
    if (interest > 0) {
        const kind = borrowed ? 'expense' : 'income';
        const category = await Category.findOne({ name: /^inter[eé]s(es)?$/i, kind }).lean();
        created.push(await createTransaction({
            type: kind, date, amount: interest, currency: loan.currency, accountId: source?._id || null,
            categoryId: category?._id || null, merchant: `Intereses de ${loan.name}`.slice(0, 200), note: '',
        }));
    }
    // El aplazamiento era para este pago: desde aquí vuelve el día habitual.
    if (loan.loan.nextPayment) await Account.updateOne({ _id: loan._id }, { 'loan.nextPayment': null });
    return created;
}

// Cambia cuándo toca pagar: el día habitual o solo el próximo pago (aplazamiento).
async function rescheduleLoan(loanId, { nextPayment = null, dueDay = null }) {
    const loan = await Account.findById(String(loanId)).lean();
    check(loan && loan.kind === 'loan' && loan.loan, 'El préstamo no existe');
    check(nextPayment === null || isDate(nextPayment), 'Fecha no válida');
    check(dueDay === null || (Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 31), 'El día de pago debe estar entre 1 y 31');
    return Account.findByIdAndUpdate(loan._id, { 'loan.nextPayment': nextPayment, 'loan.dueDay': dueDay }, { returnDocument: 'after', runValidators: true });
}

module.exports = { createLoan, payLoan, rescheduleLoan };
