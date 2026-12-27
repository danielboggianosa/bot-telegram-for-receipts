const test = require('node:test');
const assert = require('node:assert/strict');
const { pocket, budgetsToday } = require('../src/domain/pocket');

const t = (over) => ({ type: 'expense', status: 'confirmed', currency: 'PEN', date: '2026-12-20', ...over });
const accounts = [
    { _id: 'b', kind: 'bank', currency: 'PEN', initialBalance: 100000 },
    { _id: 'c', kind: 'card', currency: 'PEN', initialBalance: -30000 },
    { _id: 'l', kind: 'loan', currency: 'PEN', initialBalance: -50000,
        loan: { direction: 'borrowed', principal: 50000, startDate: '2026-12-01', installmentAmount: 10000, dueDay: 25 } },
    { _id: 'u', kind: 'bank', currency: 'USD', initialBalance: 999999 },
];
const base = { accounts, window: { start: '2026-12-01', end: '2026-12-29' }, today: '2026-12-20', currency: 'PEN', daysLeft: 9 };

test('dinero libre: cuentas menos tarjetas, recurrentes y cuotas; la compra con tarjeta baja hoy', () => {
    // Por defecto la deuda de tarjetas no se resta, y una compra con tarjeta no infla la cuota.
    const off = pocket({ ...base, transactions: [t({ accountId: 'c', amount: 14000 })], upcoming: [{ amount: 10000 }] });
    assert.deepEqual([off.free, off.daily, off.spentToday], [80000, 8000, 14000]);
    const calm = pocket({ ...base, countCards: true, transactions: [], upcoming: [{ amount: 10000 }] });
    assert.deepEqual([calm.money, calm.cardDebt, calm.fixed, calm.loans, calm.free, calm.daily], [100000, 30000, 10000, 10000, 50000, 5000]);
    const after = pocket({ ...base, countCards: true, transactions: [t({ accountId: 'c', amount: 14000 })], upcoming: [{ amount: 10000 }] });
    // La cuota de hoy no cambia; te pasaste en 90 y mañana baja.
    assert.deepEqual([after.daily, after.leftToday, after.tomorrow], [5000, -9000, 4000]);
});

test('dinero libre negativo: no hay margen diario', () => {
    const r = pocket({ ...base, countCards: true, transactions: [], upcoming: [{ amount: 90000 }] });
    assert.equal(r.free, -30000);
    assert.equal(r.daily, 0);
});

test('por presupuesto: lo que queda entre los días, apartando los recurrentes de la categoría', () => {
    const lines = [
        { id: '1', categoryId: 'food', currency: 'PEN', remaining: 14000 },
        { id: '2', categoryId: 'services', currency: 'PEN', remaining: 40000 },
        { id: null, categoryId: 'home', currency: 'PEN', remaining: 80000 },
    ];
    const rows = budgetsToday({ ...base, lines, transactions: [t({ categoryId: 'food', amount: 1000 })], upcoming: [{ categoryId: 'services', amount: 30000 }] });
    assert.deepEqual(rows.map((r) => [r.categoryId, r.daily, r.leftToday]), [['food', 1500, 500], ['services', 1000, 1000]]);
});
