const test = require('node:test');
const assert = require('node:assert/strict');
const { toCents, normalizeCurrency } = require('../src/domain/money');
const { isDate, addMonths } = require('../src/domain/dates');
const { normalizeReceipt, receiptTotalCents, isAmbiguousPayment, matchAccount } = require('../src/domain/receipt');
const { accountBalances, accountStatement, budgetProgress, analyze } = require('../src/domain/finance');

const tx = (over) => ({ type: 'expense', status: 'confirmed', currency: 'PEN', amount: 1000, date: '2026-11-10', merchant: '', categoryId: 'food', ...over });

test('montos, monedas y fechas', () => {
    assert.equal(toCents('S/ 1,234.56'), 123456);
    assert.equal(toCents(0.1 + 0.2), 30);
    assert.equal(toCents(''), null);
    assert.equal(normalizeCurrency('Dólares (USD)'), 'USD');
    assert.equal(normalizeCurrency('Soles (PEN)'), 'PEN');
    assert.equal(isDate('2026-02-30'), false);
    assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('recibos', () => {
    const receipt = normalizeReceipt({ totals: { total_sale: '1,200.50' }, payment: { method: 'Yape', currency: 'soles' } });
    assert.equal(receiptTotalCents(receipt), 120050);
    assert.equal(isAmbiguousPayment(receipt), true);
    const accounts = [
        { _id: 'a', currency: 'PEN', last4: '1111', paymentMethods: ['visa'] },
        { _id: 'b', currency: 'PEN', last4: '', paymentMethods: ['visa'] },
    ];
    assert.equal(matchAccount(accounts, { card: '**** 1111' }, 'PEN')._id, 'a');
    assert.equal(matchAccount(accounts, { method: 'Visa' }, 'PEN'), null, 'coincidencia ambigua');
});

test('saldos: transferencias y pendientes', () => {
    const accounts = [{ _id: 'a', initialBalance: 10000 }, { _id: 'b', initialBalance: 0 }];
    const balances = accountBalances(accounts, [
        tx({ accountId: 'a' }),
        tx({ accountId: 'a', type: 'transfer', amount: 3700, toAccountId: 'b', toAmount: 1000 }),
        tx({ accountId: 'a', status: 'pending', amount: 999 }),
        tx({ accountId: 'b', type: 'income', amount: 500 }),
    ]);
    assert.deepEqual([...balances.values()], [5300, 1500]);
});

test('estado de cuenta: saldo arrastrado y transferencias entrantes', () => {
    const statement = accountStatement({ _id: 'b', initialBalance: 1000 }, [
        tx({ accountId: 'b', date: '2026-10-31', amount: 200 }),
        tx({ accountId: 'a', toAccountId: 'b', type: 'transfer', amount: 3700, toAmount: 1000, date: '2026-11-02' }),
        tx({ accountId: 'b', date: '2026-11-03', amount: 300 }),
        tx({ accountId: 'b', date: '2026-11-04', status: 'pending' }),
        tx({ accountId: 'a', date: '2026-11-04' }),
        tx({ accountId: 'b', date: '2026-12-01' }),
    ], '2026-11');
    assert.deepEqual([statement.opening, statement.inflow, statement.outflow, statement.closing], [800, 1000, 300, 1500]);
    assert.deepEqual(statement.entries.map((e) => [e.change, e.balance]), [[-300, 1500], [1000, 1800]]);
});

test('presupuestos separan moneda, mes y estado', () => {
    const [progress] = budgetProgress(
        [{ _id: '1', categoryId: 'food', currency: 'PEN', amount: 1000 }],
        [tx({ amount: 800 }), tx({ currency: 'USD' }), tx({ date: '2026-10-01' }), tx({ status: 'pending' }), tx({ type: 'transfer' })],
        '2026-11',
    );
    assert.equal(progress.spent, 800);
    assert.equal(progress.level, 'warning');
});

test('análisis y gastos recurrentes', () => {
    const report = analyze([
        ...['2026-09-05', '2026-10-05', '2026-11-05'].map((date) => tx({ date, merchant: 'Netflix', amount: 4490 })),
        ...['2026-09-01', '2026-10-01', '2026-11-01'].map((date, i) => tx({ date, merchant: 'Tienda', amount: (i + 1) * 5000 })),
        tx({ type: 'transfer', amount: 99999 }),
    ], '2026-11', 'PEN');
    assert.equal(report.expense, 19490);
    assert.equal(report.previousExpense, 14490);
    assert.equal(report.trend.length, 6);
    assert.deepEqual(report.recurring.map((r) => r.merchant), ['Netflix']);
});
