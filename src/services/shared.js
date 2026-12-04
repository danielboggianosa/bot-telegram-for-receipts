const { Transaction } = require('../models');
const { check } = require('../domain/validation');
const { createTransaction } = require('./transactions');

// Cuando te devuelven un gasto compartido se registra el ingreso y el gasto queda saldado.
async function settleShared(id, { date, accountId = null, amount = null }) {
    const expense = await Transaction.findById(id);
    if (!expense) return null;
    check(expense.shared && !expense.shared.settledAt, 'Este gasto no tiene una deuda pendiente');
    const income = await createTransaction({
        type: 'income', date, amount: amount ?? expense.shared.amount, currency: expense.currency, accountId,
        merchant: `Devolución de ${expense.shared.with}`.slice(0, 200),
        note: `Por: ${expense.merchant || expense.note || 'gasto compartido'}`.slice(0, 500),
        sharedOf: expense._id,
    });
    expense.shared.settledAt = date;
    expense.shared.settlementId = income._id;
    await expense.save();
    return { expense, income };
}

module.exports = { settleShared };
