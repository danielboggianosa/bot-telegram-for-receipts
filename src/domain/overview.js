const { addDays, daysBetween } = require('./cycle');
const { forSpending } = require('./share');

// Pantalla de inicio: cuánto queda, a qué ritmo se gasta y qué falta resolver. Una moneda a la vez.

const sum = (list, field = 'amount') => list.reduce((total, item) => total + item[field], 0);
const isExpense = (t) => t.type === 'expense' && t.status === 'confirmed';

// Gasto acumulado día a día. Con `until`, los días posteriores quedan vacíos (aún no ocurren).
function cumulative(expenses, { start, end }, until = end) {
    const length = daysBetween(start, end) + 1;
    const byDate = new Map();
    for (const t of expenses) {
        if (t.date >= start && t.date <= end) byDate.set(t.date, (byDate.get(t.date) || 0) + t.amount);
    }
    let total = 0;
    return Array.from({ length }, (_, i) => {
        const date = addDays(start, i);
        total += byDate.get(date) || 0;
        return date <= until ? total : null;
    });
}

/**
 * @param {object} input
 * @param {{start: string, end: string}} input.window   Periodo o mes mostrado.
 * @param {{start: string, end: string}|null} input.previous  El anterior, para comparar.
 */
function buildOverview({ window, previous, today, currency, lines, transactions }) {
    const days = daysBetween(window.start, window.end) + 1;
    const elapsed = Math.max(1, Math.min(days, daysBetween(window.start, today) + 1));
    const daysLeft = Math.max(0, days - elapsed);
    const expenses = forSpending(transactions).filter((t) => isExpense(t) && t.currency === currency);
    const own = lines.filter((l) => l.currency === currency);

    const projected = sum(own, 'limit');
    const budgeted = sum(own, 'spent');
    const spent = sum(expenses.filter((t) => t.date >= window.start && t.date <= window.end));
    const available = projected - budgeted;

    const current = cumulative(expenses, window, today);
    // El anterior se alinea por número de día; si fue más corto, se mantiene su total final.
    const before = previous ? cumulative(expenses, previous) : [];
    const series = current.map((value, i) => ({
        day: i + 1, date: addDays(window.start, i), current: value,
        previous: before.length ? before[Math.min(i, before.length - 1)] : null,
    }));

    return {
        currency,
        window: { ...window, days, elapsed, daysLeft },
        projected,
        budgeted,
        spent,
        // Gastos de categorías sin presupuesto en este periodo.
        outside: Math.max(0, spent - budgeted),
        available,
        // Cuánto se puede gastar por día, contando hoy, para no pasarse.
        dailyAllowance: available > 0 ? Math.floor(available / (daysLeft + 1)) : 0,
        // Lo que se habría gastado a estas alturas si se gastara parejo.
        expectedByNow: Math.round((projected * elapsed) / days),
        // Al ritmo actual, con cuánto se cierra.
        projectedClose: Math.round((spent / elapsed) * days),
        previousSpent: before.length ? before.at(-1) : null,
        previousByNow: before.length ? before[Math.min(elapsed, before.length) - 1] : null,
        series,
        alerts: own.filter((l) => l.level !== 'ok')
            .map((l) => ({ categoryId: l.categoryId, level: l.level, spent: l.spent, limit: l.limit }))
            .sort((a, b) => (b.spent / b.limit) - (a.spent / a.limit)),
    };
}

module.exports = { buildOverview, cumulative };
