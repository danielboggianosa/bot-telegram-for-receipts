const { Account, Category, Transaction, Budget, Recurring } = require('../models');
const { owedTotal } = require('../domain/share');
const { validateTransaction, check } = require('../domain/validation');
const { addMonths } = require('../domain/dates');
const { budgetProgress, periodProgress } = require('../domain/finance');
const { findPeriod } = require('../domain/period');
const { loadViews } = require('./periods');
const { learnRule } = require('./rules');

const FIELDS = ['type', 'status', 'date', 'amount', 'currency', 'accountId', 'toAccountId', 'toAmount',
    'categoryId', 'splits', 'merchant', 'note', 'recurringId', 'shares', 'historical'];

async function validate(data) {
    const accounts = await Account.find().lean();
    validateTransaction(data, new Map(accounts.map((a) => [String(a._id), a])));
    if (data.recurringId) {
        check(await Recurring.exists({ _id: String(data.recurringId), currency: data.currency }),
            'El recurrente no existe o usa otra moneda');
    }
    if (data.shares?.length) {
        check(data.type === 'expense', 'Solo un gasto se puede compartir');
        check(data.shares.length <= 20, 'Comparte el gasto con 20 personas como máximo');
        for (const share of data.shares) {
            check(typeof share.with === 'string' && share.with.trim(), 'Indica con quién lo compartes');
            check(Number.isSafeInteger(share.amount) && share.amount > 0, `Lo que te debe ${share.with} debe ser mayor que cero`);
        }
        const names = data.shares.map((s) => s.with.trim().toLowerCase());
        check(new Set(names).size === names.length, 'Hay una persona repetida en el gasto compartido');
        check(owedTotal(data) <= data.amount, 'Entre todos no pueden deberte más que el gasto');
    }
    const kind = data.type;
    const ids = data.splits?.length ? data.splits.map((s) => s.categoryId) : [data.categoryId].filter(Boolean);
    if (!ids.length) return;
    const matching = await Category.countDocuments({ _id: { $in: ids.map(String) }, kind });
    check(matching === ids.length, 'La categoría no existe o no corresponde al tipo de movimiento');
}

// Solo gastos e ingresos llevan categoría o división; solo las transferencias llevan destino.
function clean(input) {
    const data = input.type === 'expense' ? input : { ...input, recurringId: null, shares: [] };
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

function keepSettled(current, next) {
    const settled = current.filter((s) => s.settledAt);
    const names = new Set(settled.map((s) => s.with.trim().toLowerCase()));
    const open = next.filter((s) => !s.settledAt && !names.has(String(s.with || '').trim().toLowerCase()))
        .map((s) => ({ with: String(s.with || '').trim(), amount: s.amount, settledAt: null, settlementId: null }));
    return [...settled, ...open];
}

async function createTransaction({ makeRecurring, ...input }) {
    return persist({ status: 'confirmed', ...input }, makeRecurring, (data) => Transaction.create(data));
}

async function updateTransaction(id, changes) {
    const current = await Transaction.findById(id);
    if (!current) return null;
    const allowed = Object.fromEntries(Object.entries(changes).filter(([k]) => FIELDS.includes(k)));
    // Lo que ya te devolvieron no se edita: queda igual aunque el cambio no lo incluya.
    if (allowed.shares) allowed.shares = keepSettled(current.toObject().shares || [], allowed.shares);
    const saved = await persist({ ...current.toObject(), ...allowed }, changes.makeRecurring === true, (data) => {
        current.set(data);
        return current.save();
    });
    // Aprender nunca debe impedir guardar.
    await learnRule(saved, allowed).catch((error) => console.error('No se pudo aprender la regla:', error.message));
    return saved;
}

// Estado de los presupuestos afectados por un gasto (uno por cada categoría que toque).
// `now` define el final del periodo de sueldo abierto.
async function budgetStatusesFor(transaction, now) {
    if (transaction.type !== 'expense' || transaction.status !== 'confirmed') return [];
    const ids = (transaction.splits?.length
        ? transaction.splits.map((s) => s.categoryId)
        : [transaction.categoryId].filter(Boolean)).map(String);
    if (!ids.length) return [];

    const month = transaction.date.slice(0, 7);
    // Si la fecha cae en un periodo de sueldo, mandan sus presupuestos; antes del primero, los de fechas.
    const period = findPeriod(await loadViews(now), transaction.date);
    const range = period
        ? { $gte: `${period.start.slice(0, 7)}-01` }
        : { $gte: `${addMonths(month, -1)}-01`, $lte: `${addMonths(month, 1)}-31` };
    const [expenses, categories, plans, budgets] = await Promise.all([
        Transaction.find({ type: 'expense', date: range }).lean(),
        Category.find({ _id: { $in: ids } }).lean(),
        Recurring.find({ currency: transaction.currency }).lean(),
        period ? [] : Budget.find({ categoryId: { $in: ids }, currency: transaction.currency }).lean(),
    ]);
    const names = new Map(categories.map((c) => [String(c._id), c.name]));
    // El aviso es solo para categorías con presupuesto propio; su límite incluye los recurrentes.
    // Sin periodo de sueldo se evalúa el ciclo que contiene la fecha del gasto.
    const lines = period
        ? periodProgress(period, expenses, plans)
        : budgetProgress(budgets, expenses, month, plans.filter((p) => ids.includes(String(p.categoryId))), transaction.date);
    return lines
        .filter((line) => line.id && line.currency === transaction.currency && ids.includes(line.categoryId))
        .map((line) => ({ ...line, category: names.get(line.categoryId) }));
}

module.exports = { createTransaction, updateTransaction, budgetStatusesFor, FIELDS };
