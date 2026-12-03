const test = require('node:test');
const assert = require('node:assert/strict');
const { parseText, matchByName } = require('../src/domain/caption');

const categories = ['Alimentación', 'Restaurantes', 'Transporte', 'Servicios', 'Salud', 'Otros']
    .map((name, i) => ({ _id: `c${i}`, name }));
const accounts = [
    { _id: 'bcp', name: 'BCP', currency: 'PEN', last4: '1234', paymentMethods: [] },
    { _id: 'yape', name: 'Billetera', currency: 'PEN', last4: '', paymentMethods: ['Yape'] },
    { _id: 'usd', name: 'Cuenta dólares', currency: 'USD', last4: '9876', paymentMethods: [] },
    { _id: 'old', name: 'Vieja', currency: 'PEN', archived: true },
];
const parse = (text) => parseText(text, { categories, accounts, today: '2026-12-03' });

test('texto con categoría, cuenta y descripción', () => {
    const r = parse('almuerzo con cliente, restaurantes, BCP');
    assert.equal(r.category._id, 'c1');
    assert.equal(r.categoryBy, 'name');
    assert.equal(r.account._id, 'bcp');
    assert.equal(r.amount, null);
    assert.equal(r.description, 'almuerzo con cliente');
});

test('montos, sumas y monedas', () => {
    assert.equal(parse('25 taxi').amount, 2500);
    assert.equal(parse('35,50 menú').amount, 3550);
    assert.equal(parse('20+15.5 mercado').amount, 3550);
    assert.equal(parse('S/ 1,200.50 laptop').amount, 120050);
    const usd = parse('US$ 12 netflix');
    assert.equal(usd.amount, 1200);
    assert.equal(usd.currency, 'USD');
    assert.equal(parse('15 soles uber').currency, 'PEN');
    assert.equal(parse('taxi').amount, null);
});

test('fechas', () => {
    assert.equal(parse('150 farmacia 3/12').date, '2026-12-03');
    assert.equal(parse('150 farmacia 25/12').date, '2025-12-25');
    assert.equal(parse('10 pan ayer').date, '2026-12-02');
    assert.equal(parse('10 pan 2026-11-30').date, '2026-11-30');
    const r = parse('150 farmacia 3/12');
    assert.equal(r.amount, 15000);
    assert.equal(r.description, 'farmacia');
});

test('palabras clave, singular y cuentas por tarjeta o medio de pago', () => {
    const taxi = parse('25 taxi');
    assert.equal(taxi.category._id, 'c2');
    assert.equal(taxi.categoryBy, 'keyword');
    assert.equal(taxi.description, 'taxi');
    assert.equal(parse('40 restaurante El Rancho').category._id, 'c1');
    assert.equal(parse('40 restaurante El Rancho').description, 'El Rancho');
    assert.equal(parse('30 compra tarjeta 1234').account._id, 'bcp');
    assert.equal(parse('30 compra con yape').account._id, 'yape');
    assert.equal(parse('30 compra vieja').account, null);
    assert.equal(parse('80 algo raro').category, null);
});

test('descripción conserva tildes', () => {
    assert.equal(parse('12 Café Tostado, Alimentación').description, 'Café Tostado');
});

test('búsqueda por nombre aproximado', () => {
    const plans = [{ name: 'Movistar hogar' }, { name: 'Luz del Sur' }, { name: 'Netflix' }];
    assert.deepEqual(matchByName(plans, 'movistar').map((p) => p.name), ['Movistar hogar']);
    assert.deepEqual(matchByName(plans, 'NETFLIX').map((p) => p.name), ['Netflix']);
    assert.deepEqual(matchByName(categories, 'alimentacion').map((c) => c._id), ['c0']);
    assert.deepEqual(matchByName(plans, ''), []);
});
