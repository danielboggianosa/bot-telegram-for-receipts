const { Account, Category, Transaction, Budget } = require('../models');
const { validateTransaction, check } = require('../domain/validation');
const { budgetProgress } = require('../domain/finance');

const FIELDS = ['type', 'status', 'date', 'amount', 'currency', 'accountId', 'toAccountId', 'toAmount',
    'categoryId', 'splits', 'merchant', 'note'];

async function validate(data) {
    const accounts = await Account.find().lean();
    validateTransaction(data, new Map(accounts.map((a) => [String(a._id), a])));
    const kind = data.type;
    const ids = data.splits?.length ? data.splits.map((s) => s.categoryId) : [data.categoryId].filter(Boolean);
    if (!ids.length) return;
    const matching = await Category.countDocuments({ _id: { $in: ids.map(String) }, kind });
    check(matching === ids.length, 'La categoría no existe o no corresponde al tipo de movimiento');
}

// Solo gastos e ingresos llevan categoría o división; solo las transferencias llevan destino.
function clean(data) {
    const uncategorized = { categoryId: null, splits: [] };
    if (data.type === 'transfer') return { ...data, ...uncategorized };
    const base = { ...data, toAccountId: null, toAmount: null };
    if (data.type === 'adjustment') return { ...base, ...uncategorized };
    return data.splits?.length ? { ...base, categoryId: null } : base;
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

// Estado de los presupuestos afectados por un gasto (uno por cada categoría que toque).
async function budgetStatusesFor(transaction) {
    if (transaction.type !== 'expense' || transaction.status !== 'confirmed') return [];
    const ids = transaction.splits?.length
        ? transaction.splits.map((s) => s.categoryId)
        : [transaction.categoryId].filter(Boolean);
    const budgets = await Budget.find({ categoryId: { $in: ids }, currency: transaction.currency }).lean();
    if (!budgets.length) return [];

    const month = transaction.date.slice(0, 7);
    const [expenses, categories] = await Promise.all([
        Transaction.find({ type: 'expense', date: { $regex: `^${month}` } }).lean(),
        Category.find({ _id: { $in: ids } }).lean(),
    ]);
    const names = new Map(categories.map((c) => [String(c._id), c.name]));
    return budgetProgress(budgets, expenses, month)
        .map((status) => ({ ...status, month, category: names.get(status.categoryId) }));
}

module.exports = { createTransaction, updateTransaction, budgetStatusesFor, FIELDS };
