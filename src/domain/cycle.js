const { addMonths } = require('./dates');

// Ciclos mensuales de un presupuesto. Todas las fechas son YYYY-MM-DD.
const DAY = 86_400_000;
const time = (date) => Date.parse(`${date}T00:00:00Z`);
const addDays = (date, days) => new Date(time(date) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((time(to) - time(from)) / DAY);

// El día `day` de un mes; si el mes es más corto, su último día.
function dayOfMonth(month, day) {
    const [year, number] = month.split('-').map(Number);
    const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
    return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

// El ciclo empieza el mismo día que la fecha de inicio. Sin fecha, sigue el mes calendario.
const anchorDay = (budget) => (budget.startDate ? Number(budget.startDate.slice(8, 10)) : 1);

function cycleStartingIn(month, day) {
    const start = dayOfMonth(month, day);
    const nextStart = dayOfMonth(addMonths(month, 1), day);
    return { start, nextStart, end: addDays(nextStart, -1) };
}

function cycleContaining(date, day) {
    const month = date.slice(0, 7);
    return cycleStartingIn(date >= dayOfMonth(month, day) ? month : addMonths(month, -1), day);
}

// Ciclo que se muestra: en el mes en curso, el que contiene `reference`; en otro, el que empieza en ese mes.
// Devuelve null si el presupuesto no está vigente en él.
function budgetCycle(budget, month, reference) {
    const day = anchorDay(budget);
    const cycle = reference?.startsWith(month) ? cycleContaining(reference, day) : cycleStartingIn(month, day);
    if (budget.startDate && cycle.end < budget.startDate) return null;
    if (budget.endDate && cycle.start > budget.endDate) return null;
    // Una fecha de fin a mitad de ciclo lo acorta.
    const last = Boolean(budget.endDate && budget.endDate <= cycle.end);
    const end = last ? budget.endDate : cycle.end;
    return { start: cycle.start, end, days: daysBetween(cycle.start, end) + 1, last };
}

// ¿Está la fecha dentro de la vigencia del presupuesto?
const covers = (budget, date) => (!budget.startDate || budget.startDate <= date) && (!budget.endDate || date <= budget.endDate);

// Primer día del ciclo de este presupuesto que contiene la fecha.
const cycleStartOf = (budget, date) => cycleContaining(date, anchorDay(budget)).start;

// `daysLeft` cuenta desde hoy: hasta que empiece el siguiente ciclo (o hasta que empiece este, si es futuro).
function countdown(cycle, today) {
    if (today < cycle.start) return { phase: 'upcoming', daysLeft: daysBetween(today, cycle.start) };
    if (today > cycle.end) return { phase: 'closed', daysLeft: 0 };
    return { phase: 'current', daysLeft: daysBetween(today, cycle.end) + 1 };
}

const periodsOverlap = (a, b) => (!a.startDate || !b.endDate || a.startDate <= b.endDate)
    && (!b.startDate || !a.endDate || b.startDate <= a.endDate);

// Convierte los presupuestos guardados con meses (versión anterior) a fechas.
function toDated({ startMonth, endMonth, ...budget }) {
    return {
        ...budget,
        startDate: budget.startDate || (startMonth ? `${startMonth}-01` : null),
        endDate: budget.endDate || (endMonth ? dayOfMonth(endMonth, 31) : null),
    };
}

module.exports = { covers, cycleStartOf, daysBetween, addDays, dayOfMonth, budgetCycle, countdown, periodsOverlap, toDated };
