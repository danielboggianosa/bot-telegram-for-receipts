const { lastMonths, addMonths, inPeriod } = require('./dates');
const { isActiveIn } = require('./recurring');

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
    for (const t of confirmed(transactions)) {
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

// Movimientos de una cuenta en un mes, con el saldo después de cada uno.
function accountStatement(account, transactions, month) {
    const id = String(account._id);
    const effect = (t) => {
        if (key(t.toAccountId) === id) return t.toAmount ?? t.amount;
        return sourceEffect(t);
    };
    const own = confirmed(transactions)
        .filter((t) => key(t.accountId) === id || key(t.toAccountId) === id)
        .sort((a, b) => a.date.localeCompare(b.date) || new Date(a.createdAt || 0) - new Date(b.createdAt || 0));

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

// Lo proyectado de cada categoría y moneda es su presupuesto vigente más los recurrentes activos en el mes.
// Las categorías que solo tienen recurrentes también aparecen (sin `id` de presupuesto).
function budgetProgress(budgets, transactions, month, plans = []) {
    const expenses = confirmed(transactions).filter((t) => t.type === 'expense' && t.date.startsWith(month));
    const parts = byCategoryParts(expenses);
    const lines = new Map();
    const line = (categoryId, currency) => {
        const lineKey = `${key(categoryId)}|${currency}`;
        if (!lines.has(lineKey)) {
            lines.set(lineKey, { id: null, categoryId: key(categoryId), currency, base: 0, recurring: 0, recurringNames: [], planIds: [] });
        }
        return lines.get(lineKey);
    };

    for (const budget of budgets.filter((b) => inPeriod(b, month))) {
        const entry = line(budget.categoryId, budget.currency);
        entry.id = String(budget._id);
        entry.base = budget.amount;
        entry.startMonth = budget.startMonth || null;
        entry.endMonth = budget.endMonth || null;
    }
    for (const plan of plans.filter((p) => isActiveIn(p, month))) {
        const entry = line(plan.categoryId, plan.currency);
        entry.recurring += plan.amount;
        entry.recurringNames.push(plan.name);
        entry.planIds.push(String(plan._id));
    }

    return [...lines.values()].map(({ planIds, ...entry }) => {
        // Sin categoría solo cuentan los pagos de sus recurrentes, no cualquier gasto sin clasificar.
        const spent = sum(entry.categoryId
            ? parts.filter((t) => t.currency === entry.currency && key(t.categoryId) === entry.categoryId)
            : expenses.filter((t) => !t.categoryId && !t.splits?.length && planIds.includes(key(t.recurringId))));
        const limit = entry.base + entry.recurring;
        let level = budgetLevel(spent, limit);
        // Pagar exactamente un recurrente es lo esperado: sin presupuesto propio no se advierte.
        if (!entry.id && level === 'warning') level = 'ok';
        return { ...entry, limit, spent, remaining: limit - spent, level };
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

// Cada moneda se analiza por separado; nunca se suman PEN con USD.
function analyze(transactions, month, currency) {
    const all = confirmed(transactions).filter((t) => t.currency === currency);
    const inMonth = (m, type) => all.filter((t) => t.type === type && t.date.startsWith(m));
    const expenses = inMonth(month, 'expense');
    const previous = inMonth(addMonths(month, -1), 'expense');
    const previousByCategory = new Map(groupTotals(byCategoryParts(previous), (t) => key(t.categoryId)).map((g) => [g.key, g.total]));
    const window = lastMonths(month, 6);

    return {
        month,
        currency,
        expense: sum(expenses),
        income: sum(inMonth(month, 'income')),
        previousExpense: sum(previous),
        byCategory: groupTotals(byCategoryParts(expenses), (t) => key(t.categoryId)).map((g) => ({
            categoryId: g.key, total: g.total, count: g.count, previous: previousByCategory.get(g.key) || 0,
        })),
        trend: window.map((m) => ({ month: m, expense: sum(inMonth(m, 'expense')), income: sum(inMonth(m, 'income')) })),
        topMerchants: groupTotals(expenses.filter(merchantKey), merchantKey).slice(0, 8).map((g) => ({
            merchant: expenses.find((t) => merchantKey(t) === g.key).merchant.trim(), total: g.total, count: g.count,
        })),
        recurring: recurringExpenses(all.filter((t) => t.type === 'expense' && window.includes(t.date.slice(0, 7)))),
    };
}

module.exports = { accountBalances, accountStatement, creditStatus, budgetProgress, budgetLevel, analyze };
