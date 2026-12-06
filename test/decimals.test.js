const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { plainDecimals } = require('../src/domain/decimals');

test('decimales de Mongo pasan a números para el panel', () => {
    const d = (v) => mongoose.Types.Decimal128.fromString(v);
    const result = plainDecimals({ items: [{ description: 'Pan', total: d('2.50'), _id: 'x' }], totals: { igv: d('0.38') }, raw: { $numberDecimal: '1.1' } });
    assert.deepEqual(result, { items: [{ description: 'Pan', total: 2.5, _id: 'x' }], totals: { igv: 0.38 }, raw: 1.1 });
    assert.equal(plainDecimals(null), null);
});
