const { lastMonths, addMonths } = require('./dates');
const { dayOfMonth } = require('./cycle');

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
    const lastPaid = confirmed.map((t) => t.date).sort().at(-1) || null;
    return { month, status, paid, payments: confirmed.length, lastPaid, active: isActiveIn(plan, month) };
}

// Cobros dentro del intervalo: uno por cada fecha de cobro vigente que caiga en él.
function recurringCharges(plans, { start, end }) {
    const months = [];
    for (let m = start.slice(0, 7); m <= end.slice(0, 7); m = addMonths(m, 1)) months.push(m);
    return plans.flatMap((plan) => months
        .filter((m) => isActiveIn(plan, m))
        .map((m) => ({ plan, date: dayOfMonth(m, plan.day || 1) }))
        .filter(({ date }) => date >= start && date <= end));
}

// Cobros de un periodo de sueldo. Un pago cuenta para el cobro del mes en que se hizo;
// `paidBefore` indica que ese cobro se pagó entero antes de empezar el periodo.
function periodCharges(plans, transactions, { start, end }) {
    return recurringCharges(plans, { start, end }).map(({ plan, date }) => {
        const state = monthStatus(plan, transactions, date.slice(0, 7));
        return { ...state, plan, date, paidBefore: state.status === 'paid' && state.lastPaid < start };
    });
}

// Totales por moneda de una lista de cobros con su estado.
function chargeTotals(items) {
    return [...new Set(items.map((i) => i.currency))].sort().map((currency) => {
        const own = items.filter((i) => i.currency === currency);
        const total = (list, key) => list.reduce((sum, i) => sum + i[key], 0);
        return {
            currency,
            count: own.length,
            paidCount: own.filter((i) => i.status === 'paid').length,
            expected: total(own, 'amount'),
            paid: total(own, 'paid'),
            // Lo que falta se estima con el monto habitual de cada recurrente sin pagar.
            pending: total(own.filter((i) => i.status !== 'paid'), 'amount'),
        };
    });
}

// Recurrentes de un periodo de sueldo. Lo pagado antes de empezar se muestra, pero no suma en sus totales.
function periodRecurring(plans, transactions, view) {
    const items = periodCharges(plans, transactions, view)
        .map(({ plan, date, ...state }) => ({ ...state, id: String(plan._id), due: date }))
        .sort((a, b) => a.due.localeCompare(b.due));
    const byId = new Map(plans.map((p) => [String(p._id), p]));
    const totals = chargeTotals(items.filter((i) => !i.paidBefore)
        .map((i) => ({ ...i, currency: byId.get(i.id).currency, amount: byId.get(i.id).amount })));
    return { items, totals };
}

function recurringReport(plans, transactions, month, count = 6) {
    const months = lastMonths(month, count);
    const items = plans.filter((p) => isActiveIn(p, month))
        .map((p) => ({ id: String(p._id), ...monthStatus(p, transactions, month) }));
    const byId = new Map(plans.map((p) => [String(p._id), p]));
    const totals = chargeTotals(items.map((i) => ({ ...i, currency: byId.get(i.id).currency, amount: byId.get(i.id).amount })));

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

module.exports = { isActiveIn, recurringCharges, periodCharges, periodRecurring, recurringReport, matchRecurring };
