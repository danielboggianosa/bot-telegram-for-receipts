const test = require('node:test');
const assert = require('node:assert/strict');
const { shareFromText } = require('../src/bot/actions');

const expense = { amount: 5000, currency: 'PEN' };

test('compartir: nombre y monto', () => {
    assert.deepEqual(shareFromText(expense, 'Ana 25'), { with: 'Ana', amount: 2500, settledAt: null, settlementId: null });
});

test('compartir: «mitad» o sin monto es la mitad', () => {
    assert.equal(shareFromText(expense, 'Ana mitad').amount, 2500);
    assert.equal(shareFromText({ amount: 3333, currency: 'PEN' }, 'Luis Pérez').amount, 1667);
    assert.equal(shareFromText(expense, 'Luis Pérez').with, 'Luis Pérez');
});

test('compartir: no puede deber más que el gasto ni faltar el nombre', () => {
    assert.throws(() => shareFromText(expense, 'Ana 80'), /No puede deberte más/);
    assert.throws(() => shareFromText(expense, '25'), /nombre/);
});
