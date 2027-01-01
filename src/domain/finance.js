const { lastMonths } = require('./dates');
const { budgetCycle, dayOfMonth, covers, cycleStartOf } = require('./cycle');
const { recurringCharges, periodCharges } = require('./recurring');
const { forSpending, live } = require('./share');

// Solo los movimientos confirmados afectan saldos, presupuestos y análisis.
const confirmed = (list) => list.filter((t) => t.status === 'confirmed');
const key = (value) => (value ? String(value) : null);
const sum = (list) => list.reduce((total, t) => total + t.amount, 0);
// Efecto en la cuenta de origen. El monto de un ajuste ya tiene signo.
const sourceEffect = (t) => (t.type === 'income' || t.type === 'adjustment' ? t.amount : -t.amount);

// Cada movimiento dividido cuenta en cada categoría solo por su parte.
const byCategoryParts = (list) => list.flatMap((t) => (t.splits?.length
    ? t.splits.map((s) => ({ ...t, categoryId: s.categoryId, amount: s.amount }))
    : [t]));

function accountBalances(accounts, transactions) {
    const balances = new Map(accounts.map((a) => [String(a._id), a.initialBalance]));
    const add = (id, delta) => {
        if (balances.has(id)) balances.set(id, balances.get(id) + delta);
    };
    for (const t of confirmed(live(transactions))) {
        add(key(t.accountId), sourceEffect(t));
        if (t.type === 'transfer') add(key(t.toAccountId), t.toAmount ?? t.amount);
    }
    return balances;
}

// En una tarjeta de crédito el saldo negativo es deuda.
function creditStatus(account, balance) {
    if (account.kind !== 'card' || !account.creditLimit) return null;
    const used = Math.max(0, -balance);
    return {
        limit: account.creditLimit,
        used,
        available: account.creditLimit + balance,
        level: budgetLevel(used, account.creditLimit),
    };
}

/**
 * Estado de crédito de todas las tarjetas. Una tarjeta en otra moneda puede compartir la línea de otra
 * (`sharesLimitWith`): su deuda se convierte con el tipo de cambio y se descuenta del mismo disponible.
 * `rates(from, to)` devuelve `{ rate, date }` o null. Nunca se suman monedas sin convertir.
 * Devuelve un Map id → estado; las dos tarjetas de una línea compartida reciben el mismo estado.
 */
function creditStatuses(accounts, balances, rates = () => null) {
    const result = new Map();
    const byId = new Map(accounts.map((a) => [String(a._id), a]));
    const linkedTo = (main) => accounts.filter((a) => a.kind === 'card' && key(a.sharesLimitWith) === String(main._id)
        && a.currency !== main.currency);
    for (const account of accounts) {
        const main = byId.get(key(account.sharesLimitWith));
        if (main && main.kind === 'card' && main.creditLimit && main.currency !== account.currency) continue;
        const base = creditStatus(account, balances.get(String(account._id)) ?? 0);
        if (!base) continue;
        const linked = linkedTo(account);
        if (!linked.length) { result.set(String(account._id), base); continue; }
        const parts = [{ accountId: String(account._id), currency: account.currency, used: base.used }];
        let used = base.used;
        let favor = Math.max(0, balances.get(String(account._id)) ?? 0);
        let missingRate = false;
        let rateInfo = null;
        for (const other of linked) {
            const debt = Math.max(0, -(balances.get(String(other._id)) ?? 0));
            const fx = rates(other.currency, account.currency);
            const converted = fx ? Math.round(debt * fx.rate) : null;
            if (fx) rateInfo = { from: other.currency, to: account.currency, rate: fx.rate, date: fx.date };
            else if (debt > 0) missingRate = true;
            parts.push({ accountId: String(other._id), currency: other.currency, used: debt, converted });
            used += converted ?? 0;
        }
        // El saldo a favor de la tarjeta principal se suma al disponible; el de la otra moneda queda aparte.
        const status = {
            limit: account.creditLimit, used, available: account.creditLimit - used + favor,
            level: budgetLevel(used, account.creditLimit), shared: { mainId: String(account._id), parts, rate: rateInfo, missingRate },
        };
        result.set(String(account._id), status);
        for (const other of linked) result.set(String(other._id), status);
    }
    return result;
}

/**
 * Estado de un préstamo a partir del saldo de su cuenta. Lo que debes (o te deben) es el saldo, con el signo
 * según quién prestó. Los pagos son las transferencias que bajan ese saldo después del desembolso.
 */
function loanStatus(account, balance, transactions = [], today = null) {
    if (account.kind !== 'loan' || !account.loan) return null;
    const { direction, principal, installments, installmentAmount, dueDay, nextPayment } = account.loan;
    const id = String(account._id);
    const pending = Math.max(0, direction === 'borrowed' ? -balance : balance);
    // Un pago va hacia la cuenta del préstamo si debes, o sale de ella si te devuelven.
    const payments = confirmed(live(transactions)).filter((t) => t.type === 'transfer'
        && (direction === 'borrowed' ? key(t.toAccountId) === id : key(t.accountId) === id)
        && t.note !== LOAN_START);
    const paid = Math.max(0, principal - pending);
    let nextDue = null;
    if (dueDay && today && pending > 0) {
        const month = today.slice(0, 7);
        const thisMonth = dayOfMonth(month, dueDay);
        nextDue = thisMonth >= today ? thisMonth : dayOfMonth(nextMonth(month), dueDay);
    }
    // Un aplazamiento manda sobre el día habitual mientras no haya pasado.
    const deferred = Boolean(today && pending > 0 && nextPayment && nextPayment >= today);
    if (deferred) nextDue = nextPayment;
    return {
        deferred, direction, principal, pending, paid, payments: payments.length,
        installments: installments || null, installmentAmount: installmentAmount || null,
        installmentsLeft: installmentAmount ? Math.ceil(pending / installmentAmount) : null,
        nextDue, settled: pending === 0,
    };
}

const LOAN_START = 'Desembolso del préstamo';
const nextMonth = (month) => {
    const [y, m] = month.split('-').map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

// Movimientos de una cuenta en un mes, con el saldo después de cada uno.
function accountStatement(account, transactions, month) {
    const id = String(account._id);
    const effect = (t) => {
        if (key(t.toAccountId) === id) return t.toAmount ?? t.amount;
        return sourceEffect(t);
    };
    const own = confirmed(live(transactions))
        .filter((t) => key(t.accountId) === id || key(t.toAccountId) === id)
        // Orden de registro: la fecha del movimiento solo decide en qué mes entra y desempata.
        .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0) || a.date.localeCompare(b.date));

    const opening = own.filter((t) => t.date.slice(0, 7) < month)
        .reduce((total, t) => total + effect(t), account.initialBalance);
    let balance = opening;
    let inflow = 0;
    let outflow = 0;
    const entries = own.filter((t) => t.date.startsWith(month)).map((t) => {
        const change = effect(t);
        balance += change;
        if (change > 0) inflow += change;
        else outflow -= change;
        return { ...t, change, balance };
    });
    return { opening, inflow, outflow, closing: balance, entries: entries.reverse() };
}

function budgetLevel(spent, limit) {
    if (spent > limit) return 'exceeded';
    return spent >= limit * 0.8 ? 'warning' : 'ok';
}

const lineKey = (categoryId, currency) => `${key(categoryId)}|${currency}`;
const inWindow = (date, { start, end }) => date >= start && date <= end;
const planIdsOf = (charges) => charges.map((c) => String(c.plan._id));

// Completa una línea con sus cobros recurrentes y lo gastado. `expenses` ya viene filtrado por fechas y moneda.
function settleLine(line, charges, expenses, detail = false) {
    const recurring = charges.reduce((total, c) => total + c.plan.amount, 0);
    const planIds = planIdsOf(charges);
    // Sin categoría solo cuentan los pagos de sus recurrentes, no cualquier gasto sin clasificar.
    const counted = line.categoryId
        ? byCategoryParts(expenses).filter((t) => key(t.categoryId) === line.categoryId)
        : expenses.filter((t) => !t.categoryId && !t.splits?.length && planIds.includes(key(t.recurringId)));
    const spent = sum(counted);

    const limit = line.base + recurring;
    let level = budgetLevel(spent, limit);
    // Pagar exactamente un recurrente es lo esperado: sin presupuesto propio no se advierte.
    if (!line.id && level === 'warning') level = 'ok';
    const result = { ...line, recurring, recurringNames: charges.map((c) => c.plan.name), limit, spent, remaining: limit - spent, level };
    // Los movimientos que suman en la línea, con lo que cuenta cada uno (solo para la vista de detalle).
    // Cada parte de un gasto dividido va sola: sin `splits`, para no volver a contar las otras categorías.
    if (detail) result.movements = counted.map(({ splits, ...t }) => t).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0) || b.date.localeCompare(a.date));
    return result;
}

const recurringLine = (categoryId, currency) => ({ id: null, categoryId: key(categoryId), currency, base: 0, cycle: null, charges: [] });

// Avance de un periodo de sueldo (ver period.js): sus presupuestos más los recurrentes que se cobran en él.
// Lo que ya se pagó antes de empezar el periodo no se vuelve a proyectar.
function periodProgress(view, transactions, plans = [], detail = false) {
    const expenses = forSpending(live(transactions))
        .filter((t) => t.type === 'expense' && inWindow(t.date, { start: view.start, end: view.countEnd }));
    const lines = new Map(view.budgets.map((b) => [lineKey(b.categoryId, b.currency), {
        id: String(b._id), categoryId: key(b.categoryId), currency: b.currency, base: b.amount, once: Boolean(b.once),
        cycle: { start: view.start, end: view.end }, charges: [],
    }]));
    for (const charge of periodCharges(plans, transactions, view).filter((c) => !c.paidBefore)) {
        const { categoryId, currency } = charge.plan;
        const id = lineKey(categoryId, currency);
        if (!lines.has(id)) lines.set(id, recurringLine(categoryId, currency));
        lines.get(id).charges.push(charge);
    }
    return [...lines.values()].map(({ charges, ...line }) =>
        settleLine(line, charges, expenses.filter((t) => t.currency === line.currency), detail));
}

// Lo proyectado de cada categoría y moneda es su presupuesto vigente más los recurrentes de su ciclo.
// Cada presupuesto usa su propio ciclo. Lo que va aparte como "solo recurrentes" (sin `id`) usa el mes calendario.
// `reference` es la fecha que elige el ciclo cuando cae dentro del mes pedido (normalmente, hoy).
function budgetProgress(budgets, transactions, month, plans = [], reference = null, detail = false) {
    const allExpenses = forSpending(live(transactions)).filter((t) => t.type === 'expense');
    const calendar = { start: `${month}-01`, end: dayOfMonth(month, 31) };
    const ownBudgets = (id) => budgets.filter((b) => lineKey(b.categoryId, b.currency) === id);

    const lines = new Map();
    for (const budget of budgets) {
        const cycle = budgetCycle(budget, month, reference);
        if (!cycle) continue;
        const id = lineKey(budget.categoryId, budget.currency);
        // Si en la vista coinciden dos periodos consecutivos, manda el más reciente.
        if (lines.has(id) && lines.get(id).cycle.start >= cycle.start) continue;
        lines.set(id, {
            id: String(budget._id), categoryId: key(budget.categoryId), currency: budget.currency, base: budget.amount,
            startDate: budget.startDate || null, endDate: budget.endDate || null, cycle,
        });
    }

    // ¿Debe ir aparte una fecha de este mes? No, si ya está en el ciclo mostrado. Sí, si ningún presupuesto
    // la cubre. Si uno la cubre sin mostrarse, solo cuando su ciclo empieza este mes: si empezó antes,
    // ya cuenta en la vista del mes anterior.
    const goesApart = (id, date) => {
        const shown = lines.get(id);
        if (shown && inWindow(date, shown.cycle)) return false;
        const covering = ownBudgets(id).find((b) => covers(b, date));
        return !covering || (!shown && cycleStartOf(covering, date) >= calendar.start);
    };

    const apart = new Map();
    for (const { plan, date } of recurringCharges(plans, calendar)) {
        const id = lineKey(plan.categoryId, plan.currency);
        if (!goesApart(id, date)) continue;
        if (!apart.has(id)) apart.set(id, recurringLine(plan.categoryId, plan.currency));
        apart.get(id).charges.push({ plan, date });
    }

    return [...lines.entries(), ...apart.entries()].map(([id, { charges: own, ...line }]) => {
        const window = line.cycle || calendar;
        const charges = own || recurringCharges(
            plans.filter((p) => lineKey(p.categoryId, p.currency) === id), window);
        const planIds = planIdsOf(charges);
        let expenses = allExpenses.filter((t) => t.currency === line.currency && inWindow(t.date, window));

        // La categoría comparte el mes con un presupuesto: la línea aparte solo cuenta pagos de sus recurrentes.
        const sharesMonth = !line.id && line.categoryId && (lines.has(id) || ownBudgets(id).some(
            (b) => (!b.startDate || b.startDate <= calendar.end) && (!b.endDate || b.endDate >= calendar.start)));
        if (sharesMonth) {
            expenses = expenses.filter((t) => planIds.includes(key(t.recurringId)) && goesApart(id, t.date));
        }
        return settleLine({ ...line, outsideCycle: Boolean(sharesMonth) }, charges, expenses, detail);
    });
}

function groupTotals(list, keyOf) {
    const groups = new Map();
    for (const t of list) {
        const id = keyOf(t);
        const group = groups.get(id) || { key: id, total: 0, count: 0 };
        group.total += t.amount;
        group.count += 1;
        groups.set(id, group);
    }
    return [...groups.values()].sort((a, b) => b.total - a.total);
}

const merchantKey = (t) => (t.merchant || '').trim().toLowerCase();

// Recurrente: el mismo comercio en 3 o más meses con montos mensuales similares (±15 %).
function recurringExpenses(expenses) {
    return groupTotals(expenses.filter(merchantKey), merchantKey).flatMap((group) => {
        const own = expenses.filter((t) => merchantKey(t) === group.key);
        const monthly = groupTotals(own, (t) => t.date.slice(0, 7)).map((m) => m.total).sort((a, b) => a - b);
        if (monthly.length < 3) return [];
        const median = monthly[Math.floor(monthly.length / 2)];
        if (monthly.some((v) => Math.abs(v - median) > median * 0.15)) return [];
        return [{ merchant: own[0].merchant.trim(), months: monthly.length, typicalAmount: median }];
    });
}

const monthWindows = (month) => lastMonths(month, 6).map((m) => ({ key: m, start: `${m}-01`, end: `${m}-31` }));

// Todos los días reales de una ventana (un mes con fin «-31» se corta en su último día).
function daysOf({ start, end }) {
    const days = [];
    for (let d = new Date(`${start}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
        const date = d.toISOString().slice(0, 10);
        if (date > end) return days;
        days.push(date);
    }
}

// Gasto de cada día, en total y por categoría (`none` = sin categoría). Los días sin gasto quedan en cero.
function dailySpending(expenses, window) {
    // `recurring` y `recurringCategories` separan los pagos recurrentes (alquiler, servicios…)
    // para que el panel pueda ocultarlos sin perder el total.
    const days = new Map(daysOf(window).map((date) => [date, { date, total: 0, categories: {}, recurring: 0, recurringCategories: {} }]));
    for (const t of byCategoryParts(expenses)) {
        const day = days.get(t.date);
        if (!day) continue;
        const id = key(t.categoryId) || 'none';
        day.total += t.amount;
        day.categories[id] = (day.categories[id] || 0) + t.amount;
        if (t.recurringId) {
            day.recurring += t.amount;
            day.recurringCategories[id] = (day.recurringCategories[id] || 0) + t.amount;
        }
    }
    return [...days.values()];
}

// Cada moneda se analiza por separado; nunca se suman PEN con USD.
// `windows` va de la más antigua a la analizada: meses o, si se indican, periodos de sueldo.
function analyze(transactions, month, currency, windows = monthWindows(month)) {
    const all = forSpending(transactions).filter((t) => t.currency === currency);
    const within = (range, type) => (range ? all.filter((t) => t.type === type && inWindow(t.date, range)) : []);
    const expenses = within(windows.at(-1), 'expense');
    const previous = within(windows.at(-2), 'expense');
    const previousByCategory = new Map(groupTotals(byCategoryParts(previous), (t) => key(t.categoryId)).map((g) => [g.key, g.total]));
    // La detección de recurrentes busca patrones por mes calendario.
    const months = lastMonths(month, 6);

    return {
        month,
        currency,
        expense: sum(expenses),
        income: sum(within(windows.at(-1), 'income')),
        previousExpense: sum(previous),
        byCategory: groupTotals(byCategoryParts(expenses), (t) => key(t.categoryId)).map((g) => ({
            categoryId: g.key, total: g.total, count: g.count, previous: previousByCategory.get(g.key) || 0,
        })),
        trend: windows.map((w) => ({
            month: w.key, until: w.until || null, expense: sum(within(w, 'expense')), income: sum(within(w, 'income')),
        })),
        topMerchants: groupTotals(expenses.filter(merchantKey), merchantKey).slice(0, 8).map((g) => ({
            merchant: expenses.find((t) => merchantKey(t) === g.key).merchant.trim(), total: g.total, count: g.count,
        })),
        recurring: recurringExpenses(all.filter((t) => t.type === 'expense' && months.includes(t.date.slice(0, 7)))),
    };
}

/**
 * Cuánto de cada gasto quedó fuera de lo proyectado: la parte (tuya) de categorías sin presupuesto ni recurrentes
 * en ese periodo. Sin categoría solo se considera proyectado si es el pago de un recurrente.
 * @param {object[]} expenses  Gastos de una misma ventana.
 * @param {object[]} lines     Líneas de presupuesto de esa ventana (periodProgress o budgetProgress).
 * @returns {Map<string, {amount: number, parts: {categoryId: string|null, amount: number}[]}>} Solo los que tienen algo fuera.
 */
function outsideAmounts(expenses, lines) {
    const covered = new Set(lines.map((l) => lineKey(l.categoryId, l.currency)));
    const result = new Map();
    for (const t of forSpending(live(expenses)).filter((x) => x.type === 'expense')) {
        // Cada categoría de un gasto dividido se revisa por separado.
        const parts = byCategoryParts([t])
            .filter((p) => p.amount > 0 && (p.categoryId ? !covered.has(lineKey(p.categoryId, t.currency)) : !t.recurringId))
            .map((p) => ({ categoryId: key(p.categoryId), amount: p.amount }));
        const amount = parts.reduce((total, p) => total + p.amount, 0);
        if (amount > 0) result.set(String(t._id), { amount, parts });
    }
    return result;
}

module.exports = { outsideAmounts, LOAN_START, loanStatus, accountBalances, accountStatement, creditStatus, creditStatuses, budgetProgress, periodProgress, budgetLevel, analyze, dailySpending };
