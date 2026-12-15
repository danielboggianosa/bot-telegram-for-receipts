const { Transaction } = require('../models');
const { check } = require('../domain/validation');
const { sharesOf } = require('../domain/share');
const { createTransaction } = require('./transactions');

// Cuando una persona te devuelve su parte se registra el ingreso y su parte queda saldada.
// `person` es la posición de la persona en el gasto (0 si solo hay una).
async function settleShared(id, { date, accountId = null, amount = null, person = 0 }) {
    const expense = await Transaction.findById(id);
    if (!expense) return null;
    const share = sharesOf(expense)[person];
    check(share && !share.settledAt, 'Esta persona no tiene una deuda pendiente en este gasto');
    const income = await createTransaction({
        type: 'income', date, amount: amount ?? share.amount, currency: expense.currency, accountId,
        merchant: `Devolución de ${share.with}`.slice(0, 200),
        note: `Por: ${expense.merchant || expense.note || 'gasto compartido'}`.slice(0, 500),
        sharedOf: expense._id,
    });
    expense.shares[person].settledAt = date;
    expense.shares[person].settlementId = income._id;
    await expense.save();
    return { expense, income, share: expense.shares[person] };
}

// Deudas pendientes a tu favor: una fila por persona y gasto.
async function openShared() {
    const expenses = await Transaction.find({ type: 'expense', shares: { $elemMatch: { settledAt: null } } }).sort({ date: -1 }).lean();
    return expenses.flatMap((t) => sharesOf(t).map((s, person) => ({ ...s, person, expense: t })).filter((s) => !s.settledAt))
        .map(({ person, with: name, amount, expense: t }) => ({
            _id: t._id, person, with: name, owed: amount, currency: t.currency, date: t.date, amount: t.amount,
            merchant: t.merchant || '', note: t.note || '', receiptId: t.receiptId || null, categoryId: t.categoryId || null,
            people: sharesOf(t).length,
        }));
}

module.exports = { settleShared, openShared };
