const { daysBetween } = require('./cycle');

// Metas de ahorro. Una meta ligada a una cuenta avanza con su saldo; sin cuenta, con aportes anotados a mano.

const sum = (list) => list.reduce((total, x) => total + x.amount, 0);

// Cambio del saldo de una cuenta por los movimientos confirmados entre dos fechas (incluidas).
function accountChange(accountId, transactions, { start, end }) {
    const id = String(accountId);
    let change = 0;
    for (const t of transactions) {
        if (t.status !== 'confirmed' || t.date < start || t.date > end) continue;
        if (String(t.accountId) === id) change += t.type === 'income' || t.type === 'adjustment' ? t.amount : -t.amount;
        if (t.type === 'transfer' && String(t.toAccountId) === id) change += t.toAmount ?? t.amount;
    }
    return change;
}

/**
 * @param {object} goal
 * @param {{balance?: number, transactions?: object[], window: {start: string, end: string}, today: string}} context
 *   `window` es el periodo (o mes) en curso; sirve para medir el avance y repartir lo que falta.
 */
function goalProgress(goal, { balance = 0, transactions = [], window, today }) {
    const contributions = goal.contributions || [];
    const saved = goal.accountId ? balance : sum(contributions);
    const inWindow = (c) => c.date >= window.start && c.date <= window.end;
    const thisPeriod = goal.accountId ? accountChange(goal.accountId, transactions, window) : sum(contributions.filter(inWindow));
    const remaining = Math.max(0, goal.target - saved);
    const length = daysBetween(window.start, window.end) + 1;
    // Periodos que quedan hasta la fecha límite, contando el actual.
    const periodsLeft = goal.deadline && goal.deadline >= today
        ? Math.max(1, Math.ceil((daysBetween(window.start, goal.deadline) + 1) / length))
        : null;
    const perPeriod = periodsLeft ? Math.ceil(remaining / periodsLeft) : null;
    return {
        saved,
        remaining,
        percent: goal.target ? Math.min(100, Math.round((Math.max(0, saved) / goal.target) * 100)) : 0,
        thisPeriod,
        periodsLeft,
        perPeriod,
        // Falta ahorrar en este periodo para ir al día.
        periodGap: perPeriod === null ? null : Math.max(0, perPeriod - Math.max(0, thisPeriod)),
        done: saved >= goal.target,
        late: Boolean(goal.deadline && goal.deadline < today && saved < goal.target),
    };
}

module.exports = { goalProgress, accountChange };
