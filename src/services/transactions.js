const { Account, Category, Transaction, Budget } = require('../models');
const { validateTransaction, check } = require('../domain/validation');
const { budgetProgress } = require('../domain/finance');

const FIELDS = ['type', 'status', 'date', 'amount', 'currency', 'accountId', 'toAccountId', 'toAmount',
    'categoryId', 'merchant', 'note'];

async function validate(data) {
    const accounts = await Account.find().lean();
    validateTransaction(data, new Map(accounts.map((a) => [String(a._id), a])));
    if (data.categoryId) check(await Category.exists({ _id: data.categoryId }), 'La categoría no existe');
}

// Solo gastos e ingresos llevan categoría; solo las transferencias llevan destino.
function clean(data) {
    if (data.type === 'transfer') return { ...data, categoryId: null };
    const base = { ...data, toAccountId: null, toAmount: null };
    return data.type === 'adjustment' ? { ...base, categoryId: null } : base;
}

async function createTransaction(input) {
    const data = clean({ status: 'confirmed', ...input });
    await validate(data);
    return Transaction.create(data);
}

async function updateTransaction(id, changes) {
    const current = await Transaction.findById(id);
    if (!current) return null;
    const allowed = Object.fromEntries(Object.entries(changes).filter(([k]) => FIELDS.includes(k)));
    const data = clean({ ...current.toObject(), ...allowed });
    await validate(data);
    current.set(data);
    return current.save();
}

async function budgetStatusFor(transaction) {
    if (transaction.type !== 'expense' || transaction.status !== 'confirmed' || !transaction.categoryId) return null;
    const month = transaction.date.slice(0, 7);
    const budget = await Budget.findOne({ categoryId: transaction.categoryId, currency: transaction.currency }).lean();
    if (!budget) return null;
    const expenses = await Transaction.find({ categoryId: budget.categoryId, date: { $regex: `^${month}` } }).lean();
    const category = await Category.findById(budget.categoryId).lean();
    return { ...budgetProgress([budget], expenses, month)[0], month, category: category?.name };
}

module.exports = { createTransaction, updateTransaction, budgetStatusFor, FIELDS };
