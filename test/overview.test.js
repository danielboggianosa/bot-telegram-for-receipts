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
    // Lo gastado fuera de presupuesto (100) también descuenta.
    assert.equal(result.available, 480);
    assert.equal(result.window.elapsed, 5);
    assert.equal(result.window.daysLeft, 5);
    assert.equal(result.dailyAllowance, Math.floor(480 / 6));
    assert.equal(result.expectedByNow, 550);
    assert.equal(result.projectedClose, 620 + 155 * 6);
    assert.equal(result.previousByNow, 300);
    assert.equal(result.previousSpent, 300);
    assert.deepEqual(result.alerts.map((a) => a.categoryId), ['b']);
    assert.equal(result.series[9].current, null);
    assert.equal(result.series[4].current, 620);
});

test('inicio: gasto por día fijo durante el día y proyección con fijos', () => {
    const base = {
        window: { start: '2026-12-01', end: '2026-12-10' }, previous: null, today: '2026-12-05', currency: 'PEN',
        upcoming: [{ date: '2026-12-08', amount: 300 }],
    };
    const line = (spent) => [{ categoryId: 'a', currency: 'PEN', limit: 1600, spent, level: 'ok' }];
    const before = [tx('2026-12-01', 500, { recurringId: 'r' }), tx('2026-12-02', 100), tx('2026-12-04', 100)];
    const morning = buildOverview({ ...base, lines: line(700), transactions: before });
    const night = buildOverview({ ...base, lines: line(760), transactions: [...before, tx('2026-12-05', 60)] });
    // Quedan 900, pero 300 son del fijo del día 8: se reparten 600 en 6 días.
    assert.equal(morning.dailyAllowance, Math.floor(600 / 6));
    assert.equal(night.dailyAllowance, morning.dailyAllowance);
    assert.equal(night.spentToday, 60);
    // variable 200 en 4 días = 50/día; fijo de 300 el día 8.
    assert.equal(morning.variableRate, 50);
    assert.equal(morning.projectedClose, 700 + 50 * 6 + 300);
    assert.equal(morning.series[6].forecast, 700 + 50 * 3);
    assert.equal(morning.series[7].forecast, 700 + 50 * 4 + 300);
    assert.equal(morning.series[3].forecast, null);
    assert.equal(night.projectedClose, 760 + 50 * 5 + 300);
    assert.equal(morning.expenses.length, 3);
});

test('inicio: gasto por día del periodo, solo gastos en la moneda elegida', () => {
    const result = buildOverview({
        window: { start: '2026-12-01', end: '2026-12-31' }, previous: null, today: '2026-12-08', currency: 'PEN', lines: [],
        transactions: [
            tx('2026-12-02', 1500, { categoryId: 'food' }), tx('2026-12-02', 500, { categoryId: 'taxi' }),
            tx('2026-12-03', 900, { type: 'income' }), tx('2026-12-04', 800, { currency: 'USD' }),
            tx('2026-11-30', 300, { categoryId: 'food' }),
        ],
    });
    assert.equal(result.daily.length, 31);
    assert.deepEqual(result.daily[1], { date: '2026-12-02', total: 2000, categories: { food: 1500, taxi: 500 }, recurring: 0, recurringCategories: {} });
    assert.equal(result.daily.reduce((a, d) => a + d.total, 0), result.spent);
});

test('inicio: pagar un fijo hoy no infla ni gasta lo de hoy', () => {
    const base = { window: { start: '2026-12-01', end: '2026-12-10' }, previous: null, today: '2026-12-05', currency: 'PEN' };
    // Presupuesto 1000 + alquiler 500 (recurrente). Antes de pagarlo, el alquiler está pendiente.
    const before = buildOverview({ ...base, upcoming: [{ date: '2026-12-05', amount: 500 }],
        lines: [{ categoryId: 'a', currency: 'PEN', limit: 1500, spent: 400, level: 'ok' }], transactions: [tx('2026-12-02', 400)] });
    const after = buildOverview({ ...base, upcoming: [],
        lines: [{ categoryId: 'a', currency: 'PEN', limit: 1500, spent: 900, level: 'ok' }],
        transactions: [tx('2026-12-02', 400), tx('2026-12-05', 500, { recurringId: 'r' })] });
    assert.equal(before.dailyAllowance, Math.floor(600 / 6));
    assert.equal(after.dailyAllowance, before.dailyAllowance);
    assert.equal(after.spentToday, 0);
    assert.equal(after.available, 600);
});
