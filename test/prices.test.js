const test = require('node:test');
const assert = require('node:assert/strict');
const { priceIncreases, priceAlertText } = require('../src/domain/prices');

const decimal = (value) => ({ toString: () => value, _bsontype: 'Decimal128' });

test('precios: avisa lo que subió frente a la última compra, en cualquier tienda', () => {
    const previous = [
        { date: '2026-11-02', store: 'Plaza Vea', items: [{ description: 'Leche Gloria', quantity: 2, unit_price: '4.00', total: '8.00' }] },
        { date: '2026-11-20', store: 'Wong', items: [{ description: 'LECHE GLORIA', quantity: 1, unit_price: decimal('4.20'), total: decimal('4.20') }] },
        { date: '2026-11-10', store: 'Tambo', items: [{ description: 'Agua San Mateo 625 ML', quantity: 1, total: '1.50' }] },
    ];
    const items = [
        { description: 'leche gloria', quantity: 1, unit_price: '4.60', total: '4.60' },
        { description: 'Agua San Mateo 625ml', quantity: 2, total: '3.20' }, // 1.60: +7 % y 10 céntimos, justo el mínimo
        { description: 'Pan', quantity: 1, total: '1.00' }, // sin compra anterior
    ];
    assert.deepEqual(priceIncreases(items, previous), [
        { name: 'leche gloria', before: 420, now: 460, percent: 10, store: 'Wong', date: '2026-11-20' },
        { name: 'Agua San Mateo 625ml', before: 150, now: 160, percent: 7, store: 'Tambo', date: '2026-11-10' },
    ]);
});

test('precios: no avisa bajadas ni subidas pequeñas', () => {
    const previous = [{ date: '2026-11-01', store: 'Wong', items: [{ description: 'Café', total: '20.00' }, { description: 'Arroz', total: '5.00' }] }];
    const items = [{ description: 'Café', total: '18.00' }, { description: 'Arroz', total: '5.05' }];
    assert.deepEqual(priceIncreases(items, previous), []);
    assert.equal(priceIncreases([], previous).length, 0);
    assert.equal(priceIncreases(items, []).length, 0);
});

test('precios: texto para Telegram', () => {
    const text = priceAlertText([{ name: 'Leche Gloria', before: 420, now: 460, percent: 10, store: 'Wong', date: '2026-11-20' }], 'PEN');
    assert.equal(text, '📈 Subieron de precio desde tu última compra:\n• Leche Gloria: S/ 4.20 → S/ 4.60 (+10 %) · antes en Wong el 20/11');
    assert.equal(priceAlertText([], 'PEN'), '');
});

test('precios: busca compras anteriores en la misma moneda, sin el comprobante nuevo', async (t) => {
    const { Transaction, Receipt } = require('../src/models');
    const { priceAlertsFor } = require('../src/services/prices');
    let txQuery;
    t.mock.method(Transaction, 'find', (query) => {
        txQuery = query;
        return { lean: async () => [{ receiptId: 'old', date: '2026-11-20', merchant: 'WONG SAC' }, { receiptId: 'noitems', date: '2026-11-21' }] };
    });
    t.mock.method(Receipt, 'find', () => ({ lean: async () => [{ id: 'old', store: { name: 'Wong' }, items: [{ description: 'Leche Gloria', total: '4.20' }] }] }));
    const alerts = await priceAlertsFor(
        { id: 'new', items: [{ description: 'Leche Gloria', total: '4.60' }] },
        { type: 'expense', currency: 'PEN', date: '2026-12-07' },
    );
    assert.deepEqual(txQuery.receiptId, { $nin: [null, 'new'] });
    assert.equal(txQuery.currency, 'PEN');
    assert.deepEqual(txQuery.date, { $gte: '2025-12-01', $lte: '2026-12-07' });
    assert.deepEqual(alerts, [{ name: 'Leche Gloria', before: 420, now: 460, percent: 10, store: 'Wong', date: '2026-11-20' }]);
});

test('precios: un error al consultar no impide registrar el gasto', async (t) => {
    const { Transaction } = require('../src/models');
    const { priceAlertsFor } = require('../src/services/prices');
    t.mock.method(Transaction, 'find', () => ({ lean: async () => { throw new Error('sin conexión'); } }));
    t.mock.method(console, 'error', () => {});
    const alerts = await priceAlertsFor({ id: 'n', items: [{ description: 'Pan', total: '1' }] }, { type: 'expense', currency: 'PEN', date: '2026-12-07' });
    assert.deepEqual(alerts, []);
    assert.deepEqual(await priceAlertsFor({ id: 'n', items: [] }, { type: 'expense', currency: 'PEN', date: '2026-12-07' }), []);
});
