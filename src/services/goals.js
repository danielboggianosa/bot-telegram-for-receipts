const { Goal, Account, Transaction } = require('../models');
const { accountBalances } = require('../domain/finance');
const { goalProgress } = require('../domain/goals');
const { findPeriod } = require('../domain/period');
const { dayOfMonth } = require('../domain/cycle');
const { loadViews } = require('./periods');

// Periodo de sueldo vigente o, si no se usan, el mes en curso.
async function currentWindow(date) {
    const view = findPeriod(await loadViews(date), date);
    return view ? { start: view.start, end: view.end, period: true } : { start: `${date.slice(0, 7)}-01`, end: dayOfMonth(date.slice(0, 7), 31), period: false };
}

async function loadGoals(date, { archived = false } = {}) {
    const goals = await Goal.find(archived ? {} : { archived: false }).sort({ deadline: 1, name: 1 }).lean();
    const window = await currentWindow(date);
    const linked = goals.filter((g) => g.accountId).map((g) => g.accountId);
    const [accounts, transactions] = linked.length
        ? await Promise.all([
            Account.find({ _id: { $in: linked } }).lean(),
            Transaction.find({ status: 'confirmed', $or: [{ accountId: { $in: linked } }, { toAccountId: { $in: linked } }] }).lean(),
        ])
        : [[], []];
    const balances = accountBalances(accounts, transactions);
    return {
        window,
        goals: goals.map((g) => ({
            ...g,
            progress: goalProgress(g, { balance: balances.get(String(g.accountId)) ?? 0, transactions, window, today: date }),
        })),
    };
}

module.exports = { loadGoals, currentWindow };
