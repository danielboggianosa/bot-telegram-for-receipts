const { Account, Category, Transaction, Budget, Recurring } = require('../models');
const { validateTransaction, check } = require('../domain/validation');
const { budgetProgress } = require('../domain/finance');
const { addMonths } = require('../domain/dates');

const FIELDS = ['type', 'status', 'date', 'amount', 'currency', 'accountId', 'toAccountId', 'toAmount',
    'categoryId', 'splits', 'merchant', 'note', 'recurringId'];

async function validate(data) {
    const accounts = await Account.find().lean();
    validateTransaction(data, new Map(accounts.map((a) => [String(a._id), a])));
    if (data.recurringId) {
        check(await Recurring.exists({ _id: String(data.recurringId), currency: data.currency }),
            'El recurrente no existe o usa otra moneda');
    }
    const kind = data.type;
    const ids = data.splits?.length ? data.splits.map((s) => s.categoryId) : [data.categoryId].filter(Boolean);
    if (!ids.length) return;
    const matching = await Category.countDocuments({ _id: { $in: ids.map(String) }, kind });
    check(matching === ids.length, 'La categoría no existe o no corresponde al tipo de movimiento');
}

// Solo gastos e ingresos llevan categoría o división; solo las transferencias llevan destino.
function clean(input) {
    const data = input.type === 'expense' ? input : { ...input, recurringId: null };
    const uncategorized = { categoryId: null, splits: [] };
    if (data.type === 'transfer') return { ...data, ...uncategorized };
    const base = { ...data, toAccountId: null, toAmount: null };
    if (data.type === 'adjustment') return { ...base, ...uncategorized };
    return data.splits?.length ? { ...base, categoryId: null } : base;
}

// Crea el recurrente a partir de un gasto marcado como tal.
async function createRecurringFrom(data) {
    check(data.type === 'expense', 'Solo un gasto puede ser recurrente');
    return Recurring.create({
        name: (data.merchant || data.note || 'Gasto recurrente').slice(0, 100),
        amount: data.amount,
        currency: data.currency,
        categoryId: data.categoryId || null,
        accountId: data.accountId || null,
        day: Number(data.date.slice(8, 10)),
        startMonth: data.date.slice(0, 7),
    });
}

// Un pago anterior al inicio adelanta el inicio del recurrente.
const coverMonth = (recurringId, date) =>
    Recurring.updateOne({ _id: recurringId, startMonth: { $gt: date.slice(0, 7) } }, { startMonth: date.slice(0, 7) });

// Valida, crea el recurrente si se pidió y guarda. Si el guardado falla, no deja el recurrente suelto.
async function persist(data, makeRecurring, save) {
    const clear = clean(makeRecurring ? { ...data, recurringId: null } : data);
    await validate(clear);
    const plan = makeRecurring ? await createRecurringFrom(clear) : null;
    try {
        const saved = await save(plan ? { ...clear, recurringId: plan._id } : clear);
        if (saved.recurringId) await coverMonth(saved.recurringId, saved.date);
        return saved;
    } catch (error) {
        await plan?.deleteOne();
        throw error;
    }
}

async function createTransaction({ makeRecurring, ...input }) {
    return persist({ status: 'confirmed', ...input }, makeRecurring, (data) => Transaction.create(data));
}

async function updateTransaction(id, changes) {
    const current = await Transaction.findById(id);
    if (!current) return null;
    const allowed = Object.fromEntries(Object.entries(changes).filter(([k]) => FIELDS.includes(k)));
    return persist({ ...current.toObject(), ...allowed }, changes.makeRecurring === true, (data) => {
        current.set(data);
        return current.save();
    });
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
    const [expenses, categories, plans] = await Promise.all([
        Transaction.find({
            type: 'expense', date: { $gte: `${addMonths(month, -1)}-01`, $lte: `${addMonths(month, 1)}-31` },
        }).lean(),
        Category.find({ _id: { $in: ids } }).lean(),
        Recurring.find({ categoryId: { $in: ids }, currency: transaction.currency }).lean(),
    ]);
    const names = new Map(categories.map((c) => [String(c._id), c.name]));
    // El aviso es solo para categorías con presupuesto propio; su límite incluye los recurrentes.
    // Se evalúa el ciclo que contiene la fecha del gasto.
    return budgetProgress(budgets, expenses, month, plans, transaction.date)
        .filter((status) => status.id)
        .map((status) => ({ ...status, category: names.get(status.categoryId) }));
}

module.exports = { createTransaction, updateTransaction, budgetStatusesFor, FIELDS };
