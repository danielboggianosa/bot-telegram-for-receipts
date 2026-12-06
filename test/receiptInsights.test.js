const test = require('node:test');
const assert = require('node:assert/strict');
const { receiptInsights, productKey, paymentLabel } = require('../src/domain/receiptInsights');

const tx = (receiptId, date, amount, over = {}) => ({ type: 'expense', status: 'confirmed', currency: 'PEN', receiptId, date, amount, ...over });

test('comprobantes: productos, pagos y comparación de precios', () => {
    const receipts = new Map([
        ['r1', { store: { name: 'Tambo' }, payment: { method: 'Visa', card: '****1234' },
            items: [{ description: 'Agua San Mateo 625ml', quantity: 2, unit_price: '1.50', total: '3.00' }, { description: 'Pan', quantity: 1, total: '2' }] }],
        ['r2', { store: { name: 'Plaza Vea' }, payment: { method: 'Yape' },
            items: [{ description: 'AGUA SAN MATEO 625 ML', quantity: 1, unit_price: '1.20', total: '1.20' }] }],
        ['r3', { store: { name: 'Tambo' }, payment: { method: 'Visa', card: '1234' },
            items: [{ description: 'agua san mateo 625ml', quantity: 1, unit_price: '1.80', total: '1.80' }] }],
        ['r4', { store: { name: 'Wong' }, items: [] }],
    ]);
    const transactions = [
        tx('r1', '2026-12-01', 500), tx('r2', '2026-12-02', 120), tx('r3', '2026-12-03', 180),
        tx('r4', '2026-12-03', 999, { currency: 'USD' }), tx('r1', '2026-11-01', 500, { status: 'pending' }),
    ];
    const result = receiptInsights(transactions, receipts, { currency: 'PEN', from: '2026-12-01', to: '2026-12-31' });
    assert.equal(result.receipts, 3);
    assert.equal(result.withItems, 3);
    const water = result.products.find((p) => p.name.startsWith('Agua San Mateo 625ml'));
    assert.ok(water);
    assert.equal(result.products.length, 2); // "625 ML" y "625ml" son el mismo producto.
    assert.equal(water.times, 3);
    assert.equal(water.total, 600);
    assert.deepEqual(result.payments.map((p) => [p.label, p.total]), [['Visa •••• 1234', 680], ['Yape', 120]]);
    assert.equal(result.compare.length, 1);
    assert.equal(result.compare[0].cheapest.store, 'Plaza Vea');
    assert.equal(result.compare[0].difference, 60);
});

test('comprobantes: compara el último precio del mismo producto entre tiendas', () => {
    const receipts = new Map([
        ['a', { store: { name: 'Tambo' }, items: [{ description: 'Coca Cola 500ml', quantity: 1, unit_price: '3.50', total: '3.50' }] }],
        ['b', { store: { name: 'Makro' }, items: [{ description: 'coca-cola 500ml', quantity: 6, unit_price: '2.40', total: '14.40' }] }],
    ]);
    const result = receiptInsights([tx('a', '2026-12-01', 350), tx('b', '2026-12-02', 1440)], receipts, { currency: 'PEN', from: '2026-12-01', to: '2026-12-31' });
    assert.equal(result.compare.length, 1);
    assert.equal(result.compare[0].cheapest.store, 'Makro');
    assert.equal(result.compare[0].difference, 110);
    assert.equal(productKey('Coca-Cola 500ml'), 'coca cola 500ml');
    assert.equal(paymentLabel({}), 'Sin dato');
});
