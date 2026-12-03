const test = require('node:test');
const assert = require('node:assert/strict');
const { goalProgress, accountChange } = require('../src/domain/goals');

const window = { start: '2026-12-01', end: '2026-12-31' };

test('meta con aportes: avance, periodo y cuota hasta la fecha límite', () => {
    const goal = {
        target: 120000, deadline: '2027-02-28',
        contributions: [{ date: '2026-11-15', amount: 30000 }, { date: '2026-12-05', amount: 10000 }],
    };
    const p = goalProgress(goal, { window, today: '2026-12-10' });
    assert.equal(p.saved, 40000);
    assert.equal(p.remaining, 80000);
    assert.equal(p.percent, 33);
    assert.equal(p.thisPeriod, 10000);
    assert.equal(p.periodsLeft, 3);
    assert.equal(p.perPeriod, 26667);
    assert.equal(p.periodGap, 16667);
    assert.equal(p.done, false);
    assert.equal(p.late, false);
});

test('meta ligada a una cuenta: saldo y cambio del periodo', () => {
    const tx = [
        { status: 'confirmed', type: 'transfer', accountId: 'b', toAccountId: 'a', amount: 5000, date: '2026-12-02' },
        { status: 'confirmed', type: 'expense', accountId: 'a', amount: 1000, date: '2026-12-03' },
        { status: 'pending', type: 'income', accountId: 'a', amount: 9999, date: '2026-12-03' },
        { status: 'confirmed', type: 'income', accountId: 'a', amount: 7000, date: '2026-11-30' },
    ];
    assert.equal(accountChange('a', tx, window), 4000);
    const p = goalProgress({ target: 10000, accountId: 'a' }, { balance: 11000, transactions: tx, window, today: '2026-12-10' });
    assert.equal(p.saved, 11000);
    assert.equal(p.percent, 100);
    assert.equal(p.done, true);
    assert.equal(p.perPeriod, null);
});

test('meta vencida sin completar', () => {
    const p = goalProgress({ target: 5000, deadline: '2026-11-30', contributions: [] }, { window, today: '2026-12-10' });
    assert.equal(p.late, true);
    assert.equal(p.periodsLeft, null);
});
