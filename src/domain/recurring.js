const { lastMonths } = require('./dates');

const key = (value) => (value ? String(value) : null);

// `endMonth` es el último mes incluido; vacío significa que sigue activo.
const isActiveIn = (plan, month) => plan.startMonth <= month && (!plan.endMonth || month <= plan.endMonth);

// Estado de un recurrente en un mes según los gastos vinculados a él.
function monthStatus(plan, transactions, month) {
    const linked = transactions.filter((t) => key(t.recurringId) === String(plan._id) && t.date.startsWith(month));
    const confirmed = linked.filter((t) => t.status === 'confirmed');
    const paid = confirmed.reduce((sum, t) => sum + t.amount, 0);
    let status = 'due';
    if (confirmed.length) status = 'paid';
    else if (linked.length) status = 'review';
    return { month, status, paid, payments: confirmed.length, active: isActiveIn(plan, month) };
}

function recurringReport(plans, transactions, month, count = 6) {
    const months = lastMonths(month, count);
    const items = plans.filter((p) => isActiveIn(p, month))
        .map((p) => ({ id: String(p._id), ...monthStatus(p, transactions, month) }));
    const byId = new Map(plans.map((p) => [String(p._id), p]));

    const totals = [...new Set(items.map((i) => byId.get(i.id).currency))].sort().map((currency) => {
        const own = items.filter((i) => byId.get(i.id).currency === currency);
        const total = (list, amountOf) => list.reduce((sum, i) => sum + amountOf(i), 0);
        return {
            currency,
            count: own.length,
            paidCount: own.filter((i) => i.status === 'paid').length,
            expected: total(own, (i) => byId.get(i.id).amount),
            paid: total(own, (i) => i.paid),
            // Lo que falta se estima con el monto habitual de cada recurrente sin pagar.
            pending: total(own.filter((i) => i.status !== 'paid'), (i) => byId.get(i.id).amount),
        };
    });

    // Solo aparecen en el historial los que estuvieron activos o tuvieron pagos en el periodo.
    const history = plans.map((p) => ({ id: String(p._id), months: months.map((m) => monthStatus(p, transactions, m)) }))
        .filter((row) => row.months.some((m) => m.active || m.status !== 'due'));

    return { month, months, items, totals, history };
}

// Para los recibos del bot: vincula solo si hay una única coincidencia por comercio y aún no se pagó ese mes.
function matchRecurring(plans, transactions, { merchant, currency, date }) {
    const name = String(merchant || '').trim().toLowerCase();
    const month = date.slice(0, 7);
    if (!name) return null;
    const matches = plans.filter((p) => p.currency === currency && isActiveIn(p, month)
        && p.name.trim().toLowerCase() === name && monthStatus(p, transactions, month).status === 'due');
    return matches.length === 1 ? matches[0] : null;
}

module.exports = { isActiveIn, recurringReport, matchRecurring };
