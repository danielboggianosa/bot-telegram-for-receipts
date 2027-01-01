const { Account, Transaction, Recurring, Budget, Category } = require('../models');
const { periodProgress, budgetProgress, outsideAmounts } = require('../domain/finance');
const { periodRecurring, recurringReport } = require('../domain/recurring');
const { findPeriod } = require('../domain/period');
const { addDays, dayOfMonth } = require('../domain/cycle');
const { addMonths } = require('../domain/dates');
const { buildOverview } = require('../domain/overview');
const { pocket, budgetsToday } = require('../domain/pocket');
const { loadViews } = require('./periods');

const monthWindow = (month) => ({ start: `${month}-01`, end: dayOfMonth(month, 31) });

// Periodo de sueldo vigente o, si no se usan, el mes en curso; con el anterior para comparar.
async function currentLines(date) {
    const [views, plans] = await Promise.all([loadViews(date), Recurring.find().lean()]);
    const view = findPeriod(views, date);
    if (view) {
        const before = views[views.indexOf(view) - 1];
        const previous = before ? { start: before.start, end: before.end } : { start: addDays(view.start, -view.days), end: addDays(view.start, -1) };
        const transactions = await Transaction.find({ date: { $gte: `${previous.start.slice(0, 7)}-01` } }).lean();
        return {
            view, window: { start: view.start, end: view.end }, previous, plans, transactions,
            lines: periodProgress(view, transactions, plans),
        };
    }
    const month = date.slice(0, 7);
    const [transactions, budgets] = await Promise.all([
        Transaction.find({ date: { $gte: `${addMonths(month, -1)}-01`, $lte: `${addMonths(month, 1)}-31` } }).lean(),
        Budget.find().lean(),
    ]);
    return {
        view: null, month, window: monthWindow(month), previous: monthWindow(addMonths(month, -1)), plans, transactions,
        lines: budgetProgress(budgets, transactions, month, plans, date),
    };
}

// Cobros recurrentes del periodo (o mes) con su estado. Lo pagado antes de empezar el periodo no se incluye.
function recurringItems({ view, month, plans, transactions }) {
    const byId = new Map(plans.map((p) => [String(p._id), p]));
    const items = view
        ? periodRecurring(plans, transactions, view).items.filter((i) => !i.paidBefore)
        : recurringReport(plans, transactions, month).items.filter((i) => i.active)
            .map((i) => ({ ...i, due: dayOfMonth(month, byId.get(i.id).day || 1) }));
    return items.map((i) => ({ ...i, plan: byId.get(i.id) }));
}

const unpaidRecurring = (state) => recurringItems(state).filter((i) => i.status !== 'paid');

// Gastos que el bot dejó a medias: por confirmar, sin cuenta o sin categoría clara.
async function reviewItems(date) {
    const since = addDays(date, -120);
    const others = await Category.findOne({ name: 'Otros', kind: 'expense' }).lean();
    const recent = { type: 'expense', status: 'confirmed', date: { $gte: since } };
    const [pending, noAccount, uncategorized] = await Promise.all([
        Transaction.find({ status: 'pending' }).sort({ createdAt: -1, date: -1 }).lean(),
        Transaction.find({ ...recent, accountId: null }).sort({ date: -1, createdAt: -1 }).lean(),
        Transaction.find({
            ...recent,
            $or: [{ categoryId: null, 'splits.0': { $exists: false } }, ...(others ? [{ categoryId: others._id }] : [])],
        }).sort({ date: -1, createdAt: -1 }).lean(),
    ]);
    return { since, pending, noAccount, uncategorized };
}

async function loadOverview(date, currency) {
    // Las consultas independientes van a la vez: cada viaje a la base cuenta.
    const [state, review, accounts, confirmed] = await Promise.all([
        currentLines(date), reviewItems(date), Account.find().lean(), Transaction.find({ status: 'confirmed' }).lean(),
    ]);
    const calendar = recurringItems(state).filter((i) => i.plan.currency === currency).map((i) => ({
        planId: i.id, categoryId: i.plan.categoryId ? String(i.plan.categoryId) : null, name: i.plan.name, accountId: i.plan.accountId || null, amount: i.status === 'paid' ? i.paid : i.plan.amount, date: i.due,
        status: i.status === 'paid' ? 'paid' : i.due < date ? 'overdue' : i.status,
    }));
    const upcoming = calendar.filter((c) => c.status !== 'paid' && c.status !== 'review')
        .map((c) => ({ date: c.date < date ? date : c.date, amount: c.amount, categoryId: c.categoryId }));
    const overview = buildOverview({ ...state, today: date, currency, upcoming });
    const at = { today: date, currency, daysLeft: overview.window.daysLeft };
    return {
        today: date,
        // Sin y con la deuda de tarjetas: en Inicio se elige con una casilla.
        ...Object.fromEntries([['pocket', false], ['pocketWithCards', true]].map(([name, countCards]) => [name,
            pocket({ ...at, countCards, accounts, transactions: confirmed, window: state.window, upcoming: upcoming.filter((u) => u.date <= state.window.end) })])),
        budgetsToday: budgetsToday({ ...at, lines: state.lines, transactions: state.transactions, upcoming: upcoming.filter((u) => u.date <= state.window.end) }),
        period: state.view && {
            id: state.view.id, start: state.view.start, end: state.view.end, expected: state.view.expected,
            countdown: state.view.countdown,
        },
        month: state.month || null,
        ...overview,
        calendar: calendar.sort((a, b) => a.date.localeCompare(b.date)),
        review: { pending: review.pending.length, noAccount: review.noAccount.length, uncategorized: review.uncategorized.length },
    };
}

/**
 * Marca en cada gasto `outside`: cuánto quedó fuera de lo proyectado en su periodo de sueldo (o su mes).
 * Sirve para filtrar los gastos extra en Movimientos.
 */
async function markOutside(list, date) {
    const expenses = list.filter((t) => t.type === 'expense' && t.status === 'confirmed' && !t.historical);
    if (!expenses.length) return list;
    const [views, plans, budgets] = await Promise.all([loadViews(date), Recurring.find().lean(), Budget.find().lean()]);
    const groups = new Map();
    for (const t of expenses) {
        const view = findPeriod(views, t.date);
        const id = view ? `p:${view.start}` : `m:${t.date.slice(0, 7)}`;
        if (!groups.has(id)) groups.set(id, { view, month: t.date.slice(0, 7), items: [] });
        groups.get(id).items.push(t);
    }
    const first = [...groups.values()].map((g) => (g.view ? g.view.start : `${g.month}-01`)).sort()[0];
    const transactions = await Transaction.find({ date: { $gte: `${addMonths(first.slice(0, 7), -1)}-01` } }).lean();
    const outside = new Map();
    for (const { view, month, items } of groups.values()) {
        const lines = view ? periodProgress(view, transactions, plans) : budgetProgress(budgets, transactions, month, plans, dayOfMonth(month, 31));
        for (const [id, value] of outsideAmounts(items, lines)) outside.set(id, value);
    }
    return list.map((t) => {
        const value = outside.get(String(t._id));
        return value ? { ...t, outside: value.amount, outsideParts: value.parts } : t;
    });
}

module.exports = { markOutside, currentLines, recurringItems, unpaidRecurring, reviewItems, loadOverview };
