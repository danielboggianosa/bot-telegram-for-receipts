const { addDays, daysBetween } = require('./cycle');
const { forSpending, live } = require('./share');
const { dailySpending } = require('./finance');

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
function buildOverview({ window, previous, today, currency, lines, transactions, upcoming = [] }) {
    const days = daysBetween(window.start, window.end) + 1;
    const elapsed = Math.max(1, Math.min(days, daysBetween(window.start, today) + 1));
    const daysLeft = Math.max(0, days - elapsed);
    const expenses = forSpending(live(transactions)).filter((t) => isExpense(t) && t.currency === currency);
    const own = lines.filter((l) => l.currency === currency);

    const projected = sum(own, 'limit');
    const budgeted = sum(own, 'spent');
    const spent = sum(expenses.filter((t) => t.date >= window.start && t.date <= window.end));
    // Todo lo gastado descuenta, también lo de categorías sin presupuesto.
    const outside = Math.max(0, spent - budgeted);
    const available = projected - budgeted - outside;

    const current = cumulative(expenses, window, today);
    const inWindow = expenses.filter((t) => t.date >= window.start && t.date <= today);
    // Lo de hoy que cuenta contra el gasto diario: los pagos fijos (recurrentes) ya estaban reservados.
    const spentToday = sum(inWindow.filter((t) => t.date === today && !t.recurringId));
    // Los fijos (recurrentes) caen en su fecha; lo variable sigue el ritmo diario observado.
    const variable = sum(inWindow.filter((t) => !t.recurringId && t.date < today));
    const rate = elapsed > 1 ? variable / (elapsed - 1) : sum(inWindow.filter((t) => !t.recurringId));
    const pending = upcoming.filter((u) => u.date <= window.end);
    const fixedPending = sum(pending);
    // El gasto por día se fija al empezar el día (lo gastado hoy no lo recalcula) y deja aparte
    // los pagos fijos que aún faltan, para no gastarse el dinero del alquiler o los servicios.
    const freeAtDayStart = available - fixedPending + spentToday;
    const spentNow = current[elapsed - 1] ?? spent;
    let running = spentNow;
    const forecast = current.map((value, i) => {
        const date = addDays(window.start, i);
        if (date < today) return null;
        if (date === today) {
            // Lo vencido o de hoy aún sin pagar se cuenta hoy; hoy recibe la parte del día que falta del ritmo.
            running += sum(pending.filter((u) => u.date <= today)) + Math.max(0, rate - spentToday);
            return Math.round(running);
        }
        running += rate + sum(pending.filter((u) => u.date === date));
        return Math.round(running);
    });
    // El anterior se alinea por número de día; si fue más corto, se mantiene su total final.
    const before = previous ? cumulative(expenses, previous) : [];
    const series = current.map((value, i) => ({
        day: i + 1, date: addDays(window.start, i), current: value,
        previous: before.length ? before[Math.min(i, before.length - 1)] : null,
        forecast: forecast[i],
    }));

    return {
        currency,
        window: { ...window, days, elapsed, daysLeft },
        // Gasto de cada día del mes o periodo, en total y por categoría.
        daily: dailySpending(expenses, window),
        projected,
        budgeted,
        spent,
        // Gastos de categorías sin presupuesto en este periodo.
        outside,
        available,
        // Cuánto se puede gastar por día, contando hoy, para no pasarse.
        dailyAllowance: freeAtDayStart > 0 ? Math.floor(freeAtDayStart / (daysLeft + 1)) : 0,
        spentToday,
        // Lo que se habría gastado a estas alturas si se gastara parejo.
        expectedByNow: Math.round((projected * elapsed) / days),
        // Cierre estimado: lo gastado + fijos pendientes + el ritmo variable por los días que faltan.
        projectedClose: forecast.at(-1) ?? spent,
        fixedPending,
        variableRate: Math.round(rate),
        previousSpent: before.length ? before.at(-1) : null,
        previousByNow: before.length ? before[Math.min(elapsed, before.length) - 1] : null,
        series,
        alerts: own.filter((l) => l.level !== 'ok')
            .map((l) => ({ categoryId: l.categoryId, level: l.level, spent: l.spent, limit: l.limit }))
            .sort((a, b) => (b.spent / b.limit) - (a.spent / a.limit)),
        // Para filtrar el calendario por día.
        expenses: expenses.filter((t) => t.date >= window.start && t.date <= window.end)
            // Lo último registrado primero; la fecha del gasto solo desempata.
            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0) || b.date.localeCompare(a.date))
            .map((t) => ({ id: String(t._id || t.id || ''), date: t.date, amount: t.amount, merchant: t.merchant || '', note: t.note || '', categoryId: t.categoryId ? String(t.categoryId) : null, recurring: Boolean(t.recurringId) }))
    };
}

module.exports = { buildOverview, cumulative };
