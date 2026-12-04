const test = require('node:test');
const assert = require('node:assert/strict');
const { buildOverview, cumulative } = require('../src/domain/overview');

const tx = (date, amount, over = {}) => ({ type: 'expense', status: 'confirmed', currency: 'PEN', date, amount, ...over });

test('acumulado diario, con días futuros vacíos', () => {
    const list = [tx('2026-12-01', 100), tx('2026-12-03', 50), tx('2026-12-03', 25)];
    assert.deepEqual(cumulative(list, { start: '2026-12-01', end: '2026-12-05' }, '2026-12-03'), [100, 100, 175, null, null]);
});

test('inicio: disponible, ritmo, proyección y comparación', () => {
    const result = buildOverview({
        window: { start: '2026-12-01', end: '2026-12-10' },
        previous: { start: '2026-11-21', end: '2026-11-30' },
        today: '2026-12-05',
        currency: 'PEN',
        lines: [
            { categoryId: 'a', currency: 'PEN', limit: 1000, spent: 400, level: 'ok' },
            { categoryId: 'b', currency: 'PEN', limit: 100, spent: 120, level: 'exceeded' },
            { categoryId: 'c', currency: 'USD', limit: 50, spent: 60, level: 'exceeded' },
        ],
        transactions: [
            tx('2026-12-02', 520), tx('2026-12-04', 100), tx('2026-12-04', 999, { currency: 'USD' }),
            tx('2026-12-04', 999, { status: 'pending' }), tx('2026-11-22', 300),
        ],
    });
    assert.equal(result.projected, 1100);
    assert.equal(result.spent, 620);
    assert.equal(result.outside, 100);
    assert.equal(result.available, 580);
    assert.equal(result.window.elapsed, 5);
    assert.equal(result.window.daysLeft, 5);
    assert.equal(result.dailyAllowance, Math.floor(580 / 6));
    assert.equal(result.expectedByNow, 550);
    assert.equal(result.projectedClose, 1240);
    assert.equal(result.previousByNow, 300);
    assert.equal(result.previousSpent, 300);
    assert.deepEqual(result.alerts.map((a) => a.categoryId), ['b']);
    assert.equal(result.series[9].current, null);
    assert.equal(result.series[4].current, 620);
});
