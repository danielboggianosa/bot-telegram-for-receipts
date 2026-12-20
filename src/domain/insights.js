const { addDays, daysBetween, dayOfMonth } = require('./cycle');
const { addMonths } = require('./dates');
const { forSpending, live } = require('./share');

// Cálculos de tarjetas, patrimonio, flujo de caja y comparativas. Sin acceso a la base.

const confirmed = (t) => t.status === 'confirmed';
const sum = (list, field = 'amount') => list.reduce((total, x) => total + x[field], 0);
const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Clave estable de un comercio: sin tildes, números de operación ni signos. «Tambo #123 Miraflores» → «tambo miraflores».
const merchantKey = (name) => plain(name).replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

// Efecto de un movimiento en una cuenta.
function effectOn(id, t) {
    let change = 0;
    if (String(t.accountId) === id) change += t.type === 'income' || t.type === 'adjustment' ? t.amount : -t.amount;
    if (t.type === 'transfer' && String(t.toAccountId) === id) change += t.toAmount ?? t.amount;
    return change;
}

// Saldo de una cuenta al cierre de `date` (incluida). Lo histórico no cuenta: ya está en el saldo inicial.
function balanceAt(account, transactions, date) {
    const id = String(account._id);
    return live(transactions).reduce((total, t) => (confirmed(t) && t.date <= date ? total + effectOn(id, t) : total), account.initialBalance || 0);
}

/**
 * Estado de una tarjeta de crédito. El ciclo cierra el día `statementDay` y se paga hasta el `dueDay` siguiente.
 * Devuelve null si la tarjeta no tiene esas fechas.
 */
function cardStatement(account, transactions, today) {
    if (account.kind !== 'card' || !account.statementDay || !account.dueDay) return null;
    const month = today.slice(0, 7);
    // El día de cierre aún pertenece al ciclo abierto.
    const thisClose = dayOfMonth(month, account.statementDay);
    const lastClose = thisClose < today ? thisClose : dayOfMonth(addMonths(month, -1), account.statementDay);
    let due = dayOfMonth(lastClose.slice(0, 7), account.dueDay);
    if (due <= lastClose) due = dayOfMonth(addMonths(lastClose.slice(0, 7), 1), account.dueDay);
    const nextClose = dayOfMonth(addMonths(lastClose.slice(0, 7), 1), account.statementDay);

    const id = String(account._id);
    const after = live(transactions).filter((t) => confirmed(t) && t.date > lastClose && t.date <= today);
    const effects = after.map((t) => effectOn(id, t));
    const paidSince = sum(effects.filter((e) => e > 0).map((amount) => ({ amount })));
    const charges = -sum(effects.filter((e) => e < 0).map((amount) => ({ amount })));
    const statementDebt = Math.max(0, -balanceAt(account, transactions, lastClose));
    return {
        lastClose, nextClose, due,
        statementDebt,
        paidSince,
        toPay: Math.max(0, statementDebt - paidSince),
        // Consumos que entrarán en el próximo estado de cuenta.
        nextStatement: charges,
        daysToDue: daysBetween(today, due),
    };
}

/**
 * Patrimonio al cierre de cada mes, por moneda: lo que tienes en cuentas menos lo que debes en tarjetas.
 * @returns {{month: string, currency: string, assets: number, debt: number, net: number}[]}
 */
function netWorth(accounts, transactions, months, today) {
    const sorted = live(transactions).filter(confirmed).sort((a, b) => a.date.localeCompare(b.date));
    const rows = [];
    for (const month of months) {
        const end = dayOfMonth(month, 31) < today ? dayOfMonth(month, 31) : today;
        const upTo = sorted.filter((t) => t.date <= end);
        const byCurrency = new Map();
        for (const account of accounts) {
            const id = String(account._id);
            const balance = upTo.reduce((total, t) => total + effectOn(id, t), account.initialBalance || 0);
            const entry = byCurrency.get(account.currency) || { assets: 0, debt: 0 };
            if (balance >= 0) entry.assets += balance; else entry.debt += -balance;
            byCurrency.set(account.currency, entry);
        }
        for (const [currency, { assets, debt }] of byCurrency) rows.push({ month, currency, assets, debt, net: assets - debt });
    }
    return rows;
}

/**
 * Saldo esperado de cada cuenta al final de `end`, restando los recurrentes sin pagar y los pagos de tarjeta pendientes.
 * @param {object[]} outflows  [{name, date, amount, currency, accountId|null}]
 */
function cashflow({ accounts, balances, outflows, currency, today, end }) {
    const own = accounts.filter((a) => a.currency === currency && !a.archived && !['card', 'loan'].includes(a.kind));
    const coming = outflows.filter((o) => o.currency === currency && o.date <= end && o.amount > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
    const rows = own.map((a) => {
        const id = String(a._id);
        const items = coming.filter((o) => String(o.accountId) === id);
        const balance = balances.get(id) ?? 0;
        const projected = balance - sum(items);
        return { accountId: id, name: a.name, balance, items, projected, short: projected < 0 };
    });
    const unassigned = coming.filter((o) => !own.some((a) => String(a._id) === String(o.accountId)));
    const total = sum(rows, 'balance');
    return {
        today, end, currency, accounts: rows, unassigned,
        totalBalance: total,
        totalProjected: total - sum(rows.flatMap((r) => r.items)) - sum(unassigned),
    };
}

// Reparto por categoría: un gasto dividido cuenta en cada categoría solo por su parte.
const parts = (t) => (t.splits?.length ? t.splits.map((s) => ({ categoryId: String(s.categoryId), amount: s.amount }))
    : [{ categoryId: t.categoryId ? String(t.categoryId) : null, amount: t.amount }]);

/** Cuánto se gastó en cada comercio entre dos fechas. */
function merchantTotals(transactions, { currency, from, to, limit = 15 }) {
    const groups = new Map();
    for (const t of forSpending(transactions)) {
        if (!confirmed(t) || t.type !== 'expense' || t.currency !== currency || t.date < from || t.date > to) continue;
        const key = merchantKey(t.merchant || t.note) || 'sin detalle';
        const group = groups.get(key) || { key, name: t.merchant || t.note || 'Sin detalle', total: 0, count: 0, last: t.date };
        group.total += t.amount;
        group.count += 1;
        if (t.date > group.last) group.last = t.date;
        groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => b.total - a.total).slice(0, limit);
}

/** Gasto por categoría en cada mes indicado. */
function categoryByMonth(transactions, { currency, months }) {
    const table = new Map();
    for (const t of forSpending(transactions)) {
        const month = t.date.slice(0, 7);
        if (!confirmed(t) || t.type !== 'expense' || t.currency !== currency || !months.includes(month)) continue;
        for (const p of parts(t)) {
            const row = table.get(p.categoryId) || { categoryId: p.categoryId, months: Object.fromEntries(months.map((m) => [m, 0])) };
            row.months[month] += p.amount;
            table.set(p.categoryId, row);
        }
    }
    return [...table.values()].map((row) => {
        const values = months.map((m) => row.months[m]);
        const previous = values.slice(0, -1);
        const average = previous.length ? Math.round(sum(previous.map((amount) => ({ amount }))) / previous.length) : 0;
        return { ...row, total: sum(values.map((amount) => ({ amount }))), average, last: values.at(-1) };
    }).sort((a, b) => b.total - a.total);
}

// Recordatorios que corresponden hoy. Cada uno lleva una clave para no repetirse.
function dueReminders({ today, recurring = [], cards = [], flows = [] }) {
    const tomorrow = addDays(today, 1);
    const list = [];
    for (const r of recurring) {
        if (r.status !== 'due' || (r.date !== tomorrow && r.date !== today)) continue;
        list.push({ key: `rec:${r.planId}:${r.date}`, kind: 'recurring', ...r, when: r.date === today ? 'hoy' : 'mañana' });
    }
    for (const c of cards) {
        if (!c.statement || c.statement.toPay <= 0 || ![3, 1, 0].includes(c.statement.daysToDue)) continue;
        list.push({ key: `card:${c.accountId}:${c.statement.due}:${c.statement.daysToDue}`, kind: 'card', ...c });
    }
    for (const f of flows) {
        for (const a of f.accounts.filter((x) => x.short)) {
            list.push({ key: `flow:${a.accountId}:${f.end}`, kind: 'flow', currency: f.currency, end: f.end, ...a });
        }
    }
    return list;
}

module.exports = { merchantKey, balanceAt, cardStatement, netWorth, cashflow, merchantTotals, categoryByMonth, dueReminders, effectOn };
