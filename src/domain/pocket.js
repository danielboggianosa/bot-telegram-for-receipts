const { accountBalances, loanStatus } = require('./finance');
const { forSpending, live } = require('./share');

// El termómetro diario: cuánto dinero tienes de verdad y cuánto puedes gastar por día hasta tu próximo pago.

const sum = (list) => list.reduce((total, x) => total + x.amount, 0);
const perDay = (free, days) => Math.floor(Math.max(0, free) / days);
// Gasto de hoy que sí es decisión tuya: confirmado y que no es un pago recurrente (esos ya están reservados).
const todaysExpenses = (transactions, today, currency) => forSpending(live(transactions))
    .filter((t) => t.type === 'expense' && t.date === today && t.currency === currency && !t.recurringId);

/**
 * Dinero libre = lo que hay en efectivo, bancos y billeteras − recurrentes que faltan − cuotas de préstamos
 * que vencen antes del próximo pago. Con `countCards`, además resta toda la deuda de tarjetas.
 * @param {object[]} upcoming  Recurrentes sin pagar del periodo: [{date, amount}].
 */
function pocket({ accounts, transactions, upcoming, window, today, currency, daysLeft, countCards = false }) {
    const balances = accountBalances(accounts, transactions);
    const own = accounts.filter((a) => a.currency === currency);
    const balance = (a) => balances.get(String(a._id)) ?? 0;
    const money = own.filter((a) => !a.archived && !['card', 'loan'].includes(a.kind)).reduce((total, a) => total + balance(a), 0);
    const cardDebt = own.filter((a) => a.kind === 'card').reduce((total, a) => total + Math.max(0, -balance(a)), 0);
    const fixed = sum(upcoming);
    const loans = own.filter((a) => a.kind === 'loan' && !a.archived && a.loan?.direction === 'borrowed').reduce((total, a) => {
        const status = loanStatus(a, balance(a), transactions, today);
        if (!status?.nextDue || status.nextDue > window.end) return total;
        // Si ya pagaste algo de este préstamo en el periodo, la cuota se da por cubierta.
        const paid = live(transactions).some((t) => t.status === 'confirmed' && t.type === 'transfer'
            && String(t.toAccountId) === String(a._id) && t.date >= window.start && t.date <= window.end);
        return paid ? total : total + Math.min(status.installmentAmount || status.pending, status.pending);
    }, 0);
    const free = money - (countCards ? cardDebt : 0) - fixed - loans;
    const ids = new Set(own.filter((a) => a.kind !== 'loan').map((a) => String(a._id)));
    const todays = todaysExpenses(transactions, today, currency).filter((t) => ids.has(String(t.accountId)));
    const spentToday = sum(todays);
    // La cuota del día se fija con lo que había al empezar: lo que gastes hoy se descuenta de ella.
    // Si no se cuentan las tarjetas, una compra con tarjeta no salió del dinero libre y no se devuelve a él.
    const cards = new Set(own.filter((a) => a.kind === 'card').map((a) => String(a._id)));
    const taken = countCards ? todays : todays.filter((t) => !cards.has(String(t.accountId)));
    const daily = perDay(free + sum(taken), daysLeft + 1);
    return {
        money, cardDebt, fixed, loans, free, spentToday, daily,
        leftToday: daily - spentToday,
        // Lo que podrás gastar por día desde mañana: baja si hoy te pasaste.
        tomorrow: daysLeft > 0 ? perDay(free, daysLeft) : null,
    };
}

// Lo mismo por presupuesto: lo que queda de cada uno repartido entre los días que faltan.
function budgetsToday({ lines, transactions, upcoming, today, currency, daysLeft }) {
    const spent = todaysExpenses(transactions, today, currency)
        .flatMap((t) => (t.splits?.length ? t.splits : [t]));
    return lines.filter((l) => l.id && l.currency === currency).map((l) => {
        const spentToday = sum(spent.filter((s) => String(s.categoryId) === l.categoryId));
        const remaining = l.remaining - sum(upcoming.filter((u) => String(u.categoryId) === l.categoryId));
        const daily = perDay(remaining + spentToday, daysLeft + 1);
        return { categoryId: l.categoryId, remaining, spentToday, daily, leftToday: daily - spentToday };
    }).sort((a, b) => b.daily - a.daily);
}

module.exports = { pocket, budgetsToday };
