const test = require('node:test');
const assert = require('node:assert/strict');
const { ownShare, forSpending } = require('../src/domain/share');
const { accountBalances, analyze } = require('../src/domain/finance');
const { buildOverview } = require('../src/domain/overview');

const shared = (over = {}) => ({
    _id: 'e', type: 'expense', status: 'confirmed', currency: 'PEN', date: '2026-12-02', amount: 10000,
    accountId: 'a', categoryId: 'r', shared: { with: 'Ana', amount: 4000, settledAt: null }, ...over,
});

test('tu parte: monto menos lo que te deben, y divisiones en proporción', () => {
    assert.equal(ownShare(shared()).amount, 6000);
    const split = ownShare(shared({ amount: 1000, categoryId: null, shared: { with: 'Ana', amount: 333 },
        splits: [{ categoryId: 'r', amount: 500 }, { categoryId: 'm', amount: 500 }] }));
    assert.equal(split.amount, 667);
    assert.deepEqual(split.splits.map((s) => s.amount), [334, 333]);
    assert.equal(ownShare({ type: 'income', amount: 5 }).amount, 5);
});

test('la devolución no cuenta como ingreso ni el gasto completo como tuyo', () => {
    const refund = { type: 'income', status: 'confirmed', currency: 'PEN', date: '2026-12-05', amount: 4000, accountId: 'a', sharedOf: 'e' };
    const list = [shared({ shared: { with: 'Ana', amount: 4000, settledAt: '2026-12-05' } }), refund];
    assert.deepEqual(forSpending(list).map((t) => t.amount), [6000]);
    const report = analyze(list, '2026-12', 'PEN');
    assert.equal(report.expense, 6000);
    assert.equal(report.income, 0);
});

test('el saldo de la cuenta sigue usando el monto completo', () => {
    const accounts = [{ _id: 'a', initialBalance: 20000 }];
    assert.equal(accountBalances(accounts, [shared()]).get('a'), 10000);
});

test('inicio: lo gastado usa tu parte', () => {
    const result = buildOverview({
        window: { start: '2026-12-01', end: '2026-12-31' }, previous: null, today: '2026-12-03', currency: 'PEN',
        lines: [], transactions: [shared()],
    });
    assert.equal(result.spent, 6000);
});

test('gasto compartido con varias personas: cuenta solo tu parte', () => {
    const { ownShare, sharesOf, owedTotal, equalShare } = require('../src/domain/share');
    const dinner = { type: 'expense', status: 'confirmed', amount: 12000, currency: 'PEN',
        shares: [{ with: 'Ana', amount: 4000, settledAt: null }, { with: 'Luis', amount: 4000, settledAt: '2026-12-10' }] };
    assert.equal(owedTotal(dinner), 8000);
    assert.equal(ownShare(dinner).amount, 4000);
    // El formato antiguo (una persona en `shared`) se sigue leyendo.
    assert.deepEqual(sharesOf({ shared: { with: 'Ana', amount: 10 } }).map((s) => s.with), ['Ana']);
    assert.equal(equalShare(10000, 2), 3333);
});
