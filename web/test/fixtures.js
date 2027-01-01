// Datos de ejemplo para probar las pantallas sin servidor.
// El resumen y el análisis de recibos se calculan con el mismo código que usa la API.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildOverview } = require('../../src/domain/overview.js');
const { receiptInsights } = require('../../src/domain/receiptInsights.js');
const { plainDecimals } = require('../../src/domain/decimals.js');
const { receiptDetail } = require('../../src/domain/receiptDetail.js');
const { budgetProgress, analyze, accountBalances, creditStatuses, loanStatus } = require('../../src/domain/finance.js');
const { recurringReport } = require('../../src/domain/recurring.js');
const { goalProgress } = require('../../src/domain/goals.js');
const { lastMonths } = require('../../src/domain/dates.js');
const { usageReport } = require('../../src/domain/usage.js');
const { cashflow, netWorth } = require('../../src/domain/insights.js');

export const today = new Date().toISOString().slice(0, 10);
const ym = today.slice(0, 7);
const d = (n) => `${ym}-${String(n).padStart(2, '0')}`;
const day = Number(today.slice(8));

const categories = ['Comida', 'Transporte', 'Vivienda', 'Servicios', 'Ocio'].map((name, i) => ({ _id: `c${i}`, name, kind: 'expense', icon: '' }));
const accounts = [
  { _id: 'a1', name: 'BCP Ahorros', currency: 'PEN', kind: 'bank', balance: 842050, archived: false },
  { _id: 'a2', name: 'Visa Interbank', currency: 'PEN', kind: 'card', balance: -125000, creditLimit: 160000, archived: false },
  // Los dólares de la misma tarjeta: usan la línea en soles.
  { _id: 'a4', name: 'Préstamo de BCP', currency: 'PEN', kind: 'loan', balance: -250000, archived: false,
    loan: { direction: 'borrowed', with: 'BCP', principal: 300000, startDate: '2026-10-05', installments: 12, installmentAmount: 27000, dueDay: 5 } },
  { _id: 'a3', name: 'Visa Interbank USD', currency: 'USD', kind: 'card', balance: -1000, creditLimit: null, sharesLimitWith: 'a2', archived: false },
];
export const transactions = [
  [1, 180000, 'Alquiler depto', 'c2', 'r1'], [1, 4550, 'Tambo', 'c0', null, 'x1'], [1, 2200, 'Uber', 'c1'],
].map(([n, amount, merchant, categoryId, recurringId, receiptId], i) => ({
  // El servidor marca `outside` en los gastos fuera de presupuesto; aquí, el Uber.
  ...(merchant === 'Uber' && { outside: 2200, outsideParts: [{ categoryId, amount: 2200 }] }),
  _id: `t${i}`, type: 'expense', status: 'confirmed', currency: 'PEN', date: d(Math.min(n, day)), amount, merchant,
  categoryId, recurringId: recurringId || null, receiptId: receiptId || null, accountId: 'a1', note: '',
}));
// Un movimiento de un estado de cuenta pasado: se ve en Movimientos, pero no cuenta en saldos ni presupuestos.
transactions.push({ ...transactions[1], _id: 't9', amount: 99900, merchant: 'Compra antigua', receiptId: null, historical: true });
const lines = [['c0', 90000], ['c1', 25000], ['c2', 180000]].map(([categoryId, limit]) => {
  const spent = transactions.filter((t) => t.categoryId === categoryId && !t.historical).reduce((a, t) => a + t.amount, 0);
  return { categoryId, currency: 'PEN', limit, spent, level: spent > limit ? 'exceeded' : 'ok' };
});
const budgets = [{ _id: 'b1', categoryId: 'c0', currency: 'PEN', amount: 90000, startDate: null, endDate: null }];
const plans = [{ _id: 'r1', name: 'Alquiler depto', amount: 180000, currency: 'PEN', day: 1, frequency: 'monthly', categoryId: 'c2', accountId: 'a1', active: true }];
const calendar = [
  { planId: 'r1', name: 'Alquiler depto', amount: 180000, date: d(1), status: 'paid', accountId: 'a1' },
  { planId: 'r2', name: 'Gimnasio', amount: 12000, date: d(28), status: 'due', accountId: 'a2' },
];

// Así llegan los montos de Mongo antes de pasar por la API: es lo que rompió el visor de comprobantes.
const decimal = (value) => ({ $numberDecimal: value });
const storedReceipt = {
  store: { name: 'Tambo', ruc: '20100000001' },
  invoice: { invoice_type: 'Boleta', number: 'B001-123', issue_date: d(1) },
  payment: { method: 'Visa', card: '4521', currency: 'PEN', amount: decimal('45.50') },
  totals: { subtotal: decimal('38.56'), igv: decimal('6.94'), total_sale: decimal('45.50') },
  items: [
    { description: 'Agua San Mateo 625ml', quantity: 2, unit_price: decimal('1.90'), total: decimal('3.80') },
    { description: 'Galletas Oreo', quantity: 1, unit_price: decimal('2.50'), total: decimal('2.50') },
  ],
};

export const routes = {
  '/categories': () => categories,
  '/accounts': () => {
    const credits = creditStatuses(accounts, new Map(accounts.map((a) => [a._id, a.balance])), () => ({ rate: 3.75, date: today }));
    return accounts.map((a) => ({ ...a, credit: credits.get(a._id) || null, loanStatus: loanStatus(a, a.balance, [], today) }));
  },
  'POST /statements/preview': () => ({
    account: { _id: 'a2', name: 'Visa Interbank', currency: 'PEN', kind: 'card' }, invert: false, transferAccounts: [], skipped: 0,
    columns: { names: ['Fecha', 'Descripción', 'Monto'], date: 0, description: 1, amount: 2, debit: null, credit: null },
    pdf: { bank: 'iO', cycle: { start: '2026-10-26', end: '2026-11-25' }, otherCurrencies: { USD: 3 } },
    rows: [{ date: '2026-11-03', description: 'MERCADO DOS', amount: -1000, importKey: 'a'.repeat(32), status: 'new', categoryId: 'c0' }],
  }),
  '/cards': () => [],
  '/budgets/movements': () => ({
    line: { id: 'b1', categoryId: 'c0', currency: 'PEN', base: 90000, limit: 90000, spent: 4550, remaining: 85450, recurring: 0, recurringNames: [], level: 'ok',
      movements: transactions.filter((t) => t.categoryId === 'c0' && !t.historical) },
    window: { start: d(1), end: d(28) },
  }),
  ...Object.fromEntries(accounts.map((a) => [`/accounts/${a._id}/statement`, () => ({
    opening: 100000, inflow: 0, outflow: 6750, closing: 93250,
    entries: transactions.slice(1, 3).map((t) => ({ ...t, change: -t.amount, balance: 93250 })),
  })])),
  '/periods': () => [],
  '/goals': () => {
    const window = { start: d(1), end: d(28), period: false };
    const goal = { _id: 'g1', name: 'Viaje', currency: 'PEN', target: 300000, accountId: null, archived: false, contributions: [{ date: d(1), amount: 45000 }] };
    return { window, goals: [{ ...goal, progress: goalProgress(goal, { window, today }) }] };
  },
  '/budgets': () => budgetProgress(budgets, transactions, ym, plans, today),
  '/budgets/all': () => budgets,
  '/networth': () => netWorth(accounts, transactions, lastMonths(ym, 12), today),
  '/analytics': (q) => analyze(transactions, ym, q.get('currency') || 'PEN'),
  '/cashflow': () => cashflow({ accounts, balances: accountBalances(accounts, transactions), outflows: [], currency: 'PEN', today, end: d(28) }),
  '/usage': () => ({ ...usageReport([], ym), entries: [], unmeasured: 0 }),
  '/export/summary': () => ({ accounts: 2, transactions: 3, categories: 5, budgets: 1, receipts: 1, images: 0, cloud: false }),
  '/transactions': (q) => (q.get('status') === 'pending' ? [] : transactions),
  '/review': () => ({
    since: d(1), pending: [], noAccount: [], uncategorized: [],
    // Una cena de S/ 120 entre tres: Ana y Luis deben S/ 40 cada uno.
    shared: ['Ana', 'Luis'].map((name, person) => ({ _id: 't7', person, with: name, owed: 4000, currency: 'PEN', date: d(1), amount: 12000, merchant: 'Cena', note: '', receiptId: null, people: 2 })),
  }),
  '/recurring': () => ({ plans, ...recurringReport(plans, transactions, ym) }),
  '/overview': () => ({
    pocket: { money: 100000, cardDebt: 30000, fixed: 10000, loans: 0, free: 90000, spentToday: 1000, daily: 9100, leftToday: 8100, tomorrow: 9000 },
    pocketWithCards: { money: 100000, cardDebt: 30000, fixed: 10000, loans: 0, free: 60000, spentToday: 1000, daily: 6100, leftToday: 5100, tomorrow: 6000 },
    budgetsToday: [{ categoryId: 'c0', remaining: 14000, spentToday: 1000, daily: 1500, leftToday: 500 }],
    today, period: null, month: ym, calendar, review: { pending: 0, noAccount: 0, uncategorized: 0 },
    ...buildOverview({ window: { start: d(1), end: d(28) }, previous: null, today, currency: 'PEN', lines, transactions, upcoming: [{ date: d(28), amount: 12000 }] }),
  }),
  '/insights': () => ({ from: d(1), to: today, months: [ym], merchants: [], categories: [] }),
  '/insights/receipts': () => receiptInsights(transactions, new Map([['x1', plainDecimals(storedReceipt)]]), { currency: 'PEN', from: d(1), to: d(28) }),
  // La misma respuesta que GET /api/receipts/:id, partiendo de los datos tal como están guardados.
  '/receipts/x1': () => receiptDetail({ id: 'x1', ...storedReceipt }),
};
