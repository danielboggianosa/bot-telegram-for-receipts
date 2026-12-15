const test = require('node:test');
const assert = require('node:assert/strict');
const { sharesFromText } = require('../src/bot/actions');

const expense = { amount: 5000, currency: 'PEN' };
const people = (text, t = expense) => sharesFromText(t, text).map((s) => [s.with, s.amount]);

test('compartir: nombre y monto', () => {
    assert.deepEqual(sharesFromText(expense, 'Ana 25'), [{ with: 'Ana', amount: 2500, settledAt: null, settlementId: null }]);
});

test('compartir: «mitad» o sin monto es la mitad; tu parte se queda el redondeo', () => {
    assert.deepEqual(people('Ana mitad'), [['Ana', 2500]]);
    assert.deepEqual(people('Luis Pérez', { amount: 3333, currency: 'PEN' }), [['Luis Pérez', 1666]]);
});

test('compartir: varias personas, en partes iguales contigo o con montos', () => {
    assert.deepEqual(people('Ana, Luis'), [['Ana', 1666], ['Luis', 1666]]);
    assert.deepEqual(people('Ana y Luis y Eva'), [['Ana', 1250], ['Luis', 1250], ['Eva', 1250]]);
    // Ana pone 20; lo que queda (30) se reparte entre Luis y tú.
    assert.deepEqual(people('Ana 20, Luis'), [['Ana', 2000], ['Luis', 1500]]);
});

test('compartir: no pueden deber más que el gasto ni faltar el nombre', () => {
    assert.throws(() => sharesFromText(expense, 'Ana 30, Luis 30'), /no pueden deberte más/);
    assert.throws(() => sharesFromText(expense, '25'), /nombre/);
});
