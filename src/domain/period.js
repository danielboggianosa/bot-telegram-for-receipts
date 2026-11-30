const { addMonths } = require('./dates');
const { addDays, dayOfMonth, daysBetween, periodsOverlap } = require('./cycle');

// Periodos de sueldo a sueldo: cada uno empieza el día que se recibió el pago y termina la víspera del siguiente.
const MIN_DAYS = 15;
// El periodo abierto recibe todo lo posterior a su inicio hasta que se confirme el siguiente pago.
const OPEN_END = '9999-12-31';

// Primer día de pago habitual que quede al menos dos semanas después del inicio.
function nextExpected(start, payDay) {
    const earliest = addDays(start, MIN_DAYS);
    for (let i = 0; ; i += 1) {
        const date = dayOfMonth(addMonths(start.slice(0, 7), i), payDay);
        if (date >= earliest) return date;
    }
}

function countdown(expected, today) {
    if (today < expected) return { phase: 'current', daysLeft: daysBetween(today, expected) };
    if (today === expected) return { phase: 'due', daysLeft: 0 };
    return { phase: 'overdue', daysLeft: daysBetween(expected, today) };
}

// Calcula el final de cada periodo. `end` es el que se muestra y proyecta; `countEnd`, hasta dónde se cuenta lo real.
// Si pasa la fecha esperada sin confirmar el pago, el periodo abierto se alarga hasta hoy.
function periodViews(periods, today) {
    const sorted = [...periods].sort((a, b) => a.start.localeCompare(b.start));
    return sorted.map((period, i) => {
        const next = sorted[i + 1];
        const expected = next ? null : nextExpected(period.start, period.payDay);
        let end = addDays(next ? next.start : expected, -1);
        if (!next && today > end) end = today;
        return {
            ...period,
            id: String(period._id),
            open: !next,
            expected,
            end,
            countEnd: next ? end : OPEN_END,
            days: daysBetween(period.start, end) + 1,
            countdown: next ? { phase: 'closed', daysLeft: 0 } : countdown(expected, today),
        };
    });
}

const findPeriod = (views, date) => views.findLast((v) => v.start <= date) || null;

// Un pago no puede estar en el futuro ni a menos de dos semanas de otro. Devuelve el motivo o null.
function startError(periods, start, today, exceptId = null) {
    if (start > today) return 'La fecha de pago no puede estar en el futuro';
    const sorted = [...periods].sort((a, b) => a.start.localeCompare(b.start));
    const index = sorted.findIndex((p) => String(p._id) === exceptId);
    // Al corregir una fecha se compara con sus vecinos; al crear, con el último periodo.
    const previous = index < 0 ? sorted.at(-1) : sorted[index - 1];
    const next = index < 0 ? null : sorted[index + 1];
    if (previous && start < addDays(previous.start, MIN_DAYS)) {
        return `La fecha debe ser al menos ${MIN_DAYS} días posterior al pago del ${previous.start}`;
    }
    if (next && start > addDays(next.start, -MIN_DAYS)) {
        return `La fecha debe ser al menos ${MIN_DAYS} días anterior al pago del ${next.start}`;
    }
    return null;
}

// Presupuestos con los que arranca el primer periodo: por categoría y moneda, el más reciente vigente en él.
// Uno que ya tenía fin dentro del periodo no se repite en los siguientes.
function seedBudgets(budgets, { start, end }) {
    const chosen = new Map();
    const own = budgets.filter((b) => periodsOverlap(b, { startDate: start, endDate: end }))
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
    for (const b of own) chosen.set(`${b.categoryId}|${b.currency}`, b);
    return [...chosen.values()].map((b) => ({
        categoryId: b.categoryId, currency: b.currency, amount: b.amount, once: Boolean(b.endDate && b.endDate <= end),
    }));
}

// Al empezar un periodo se copian los presupuestos del anterior, salvo los de una sola vez.
const carryBudgets = (budgets) => budgets.filter((b) => !b.once)
    .map(({ categoryId, currency, amount }) => ({ categoryId, currency, amount, once: false }));

module.exports = { nextExpected, periodViews, findPeriod, startError, seedBudgets, carryBudgets };
