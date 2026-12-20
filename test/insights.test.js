const test = require('node:test');
const assert = require('node:assert/strict');
const {
    merchantKey, cardStatement, netWorth, cashflow, merchantTotals, categoryByMonth, dueReminders,
} = require('../src/domain/insights');

const tx = (over) => ({ status: 'confirmed', type: 'expense', currency: 'PEN', ...over });

test('clave de comercio sin tildes, números ni signos', () => {
    assert.equal(merchantKey('Tambo #123 – Miraflores'), 'tambo miraflores');
    assert.equal(merchantKey('Café Ñuñoa'), 'cafe nunoa');
});

test('tarjeta: deuda del estado de cuenta, pagos y próximo estado', () => {
    const card = { _id: 'c', kind: 'card', currency: 'PEN', initialBalance: 0, statementDay: 20, dueDay: 5 };
    const list = [
        tx({ accountId: 'c', amount: 30000, date: '2026-11-10' }),
        tx({ accountId: 'c', amount: 5000, date: '2026-11-25' }),
        tx({ type: 'transfer', accountId: 'b', toAccountId: 'c', amount: 10000, date: '2026-12-01' }),
    ];
    const s = cardStatement(card, list, '2026-12-03');
    assert.equal(s.lastClose, '2026-11-20');
    assert.equal(s.due, '2026-12-05');
    assert.equal(s.nextClose, '2026-12-20');
    assert.equal(s.statementDebt, 30000);
    assert.equal(s.paidSince, 10000);
    assert.equal(s.toPay, 20000);
    assert.equal(s.nextStatement, 5000);
    assert.equal(s.daysToDue, 2);
    assert.equal(cardStatement({ ...card, dueDay: null }, list, '2026-12-03'), null);
});

test('tarjeta: el día de cierre sigue en el ciclo abierto', () => {
    const card = { _id: 'c', kind: 'card', initialBalance: 0, statementDay: 3, dueDay: 28 };
    const s = cardStatement(card, [], '2026-12-03');
    assert.equal(s.lastClose, '2026-11-03');
    assert.equal(s.due, '2026-11-28');
    assert.equal(s.daysToDue, -5);
});

test('patrimonio por mes: cuentas menos deuda de tarjetas', () => {
    const accounts = [
        { _id: 'a', currency: 'PEN', initialBalance: 100000 },
        { _id: 'c', currency: 'PEN', initialBalance: 0, kind: 'card' },
    ];
    const list = [tx({ accountId: 'c', amount: 20000, date: '2026-11-10' }), tx({ accountId: 'a', amount: 5000, date: '2026-12-02' })];
    const rows = netWorth(accounts, list, ['2026-10', '2026-11', '2026-12'], '2026-12-03');
    assert.deepEqual(rows.map((r) => r.net), [100000, 80000, 75000]);
    assert.equal(rows[1].debt, 20000);
});

test('flujo de caja: resta los pagos que vienen y avisa si falta', () => {
    const accounts = [{ _id: 'a', name: 'BCP', currency: 'PEN' }, { _id: 'b', name: 'IBK', currency: 'PEN' }];
    const balances = new Map([['a', 50000], ['b', 10000]]);
    const outflows = [
        { name: 'Alquiler', date: '2026-12-15', amount: 45000, currency: 'PEN', accountId: 'a' },
        { name: 'Luz', date: '2026-12-10', amount: 15000, currency: 'PEN', accountId: 'b' },
        { name: 'Gym', date: '2026-12-12', amount: 9000, currency: 'PEN', accountId: null },
        { name: 'Después', date: '2027-01-02', amount: 99999, currency: 'PEN', accountId: 'a' },
    ];
    const f = cashflow({ accounts, balances, outflows, currency: 'PEN', today: '2026-12-03', end: '2026-12-27' });
    assert.deepEqual(f.accounts.map((a) => a.projected), [5000, -5000]);
    assert.equal(f.accounts[1].short, true);
    assert.equal(f.unassigned.length, 1);
    assert.equal(f.totalProjected, 60000 - 60000 - 9000);
});

test('comparativas por comercio y por categoría', () => {
    const list = [
        tx({ merchant: 'Rappi', amount: 3000, date: '2026-10-05', categoryId: 'r' }),
        tx({ merchant: 'RAPPI', amount: 2000, date: '2026-12-01', categoryId: 'r' }),
        tx({ merchant: 'Tambo', amount: 1000, date: '2026-12-02', splits: [{ categoryId: 'r', amount: 400 }, { categoryId: 'm', amount: 600 }] }),
    ];
    const merchants = merchantTotals(list, { currency: 'PEN', from: '2026-01-01', to: '2026-12-31' });
    assert.deepEqual(merchants.map((m) => [m.key, m.total, m.count]), [['rappi', 5000, 2], ['tambo', 1000, 1]]);
    const rows = categoryByMonth(list, { currency: 'PEN', months: ['2026-10', '2026-11', '2026-12'] });
    const r = rows.find((x) => x.categoryId === 'r');
    assert.equal(r.last, 2400);
    assert.equal(r.average, 1500);
});

test('recordatorios de hoy: recurrente de mañana, tarjeta a 3 días y cuenta en negativo', () => {
    const list = dueReminders({
        today: '2026-12-03',
        recurring: [{ planId: 'p', name: 'Luz', status: 'due', date: '2026-12-04' }, { planId: 'q', status: 'paid', date: '2026-12-04' }],
        cards: [{ accountId: 'c', statement: { toPay: 100, daysToDue: 3, due: '2026-12-06' } }],
        flows: [{ currency: 'PEN', end: '2026-12-27', accounts: [{ accountId: 'b', short: true, projected: -5 }] }],
    });
    assert.deepEqual(list.map((x) => x.key), ['rec:p:2026-12-04', 'card:c:2026-12-06:3', 'flow:b:2026-12-27']);
});

test('tarjeta: lo histórico no cambia lo que hay que pagar', () => {
    const card = { _id: 'c', kind: 'card', currency: 'PEN', initialBalance: -10000, statementDay: 25, dueDay: 12 };
    const list = [
        tx({ accountId: 'c', amount: 7000, date: '2026-11-10', historical: true }),
        tx({ accountId: 'c', amount: 5000, date: '2026-11-28' }),
    ];
    const s = cardStatement(card, list, '2026-12-20');
    assert.equal(s.toPay, 10000);
    // Lo pendiente más lo nuevo es exactamente la deuda de la cuenta.
    assert.equal(s.toPay + s.nextStatement, 15000);
});
