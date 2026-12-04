const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCsv, parseDate, parseAmount, readStatement, withKeys, matchRows } = require('../src/domain/statement');

test('CSV con punto y coma y comillas', () => {
    assert.deepEqual(parseCsv('Fecha;Descripción;Monto\r\n03/12/2026;"TAMBO; MIRAFLORES";-12,50\n'),
        [['Fecha', 'Descripción', 'Monto'], ['03/12/2026', 'TAMBO; MIRAFLORES', '-12,50']]);
});

test('fechas de bancos', () => {
    assert.equal(parseDate('03/12/2026'), '2026-12-03');
    assert.equal(parseDate('3/12/26'), '2026-12-03');
    assert.equal(parseDate('2026-12-03 10:22'), '2026-12-03');
    assert.equal(parseDate('03-dic-2026'), '2026-12-03');
    assert.equal(parseDate('03 DIC', { year: 2026 }), '2026-12-03');
    assert.equal(parseDate('46359'), '2026-12-03');
    assert.equal(parseDate('31/02/2026'), null);
});

test('montos en formatos locales', () => {
    assert.equal(parseAmount('1,234.56'), 123456);
    assert.equal(parseAmount('-1.234,56'), -123456);
    assert.equal(parseAmount('(12.30)'), -1230);
    assert.equal(parseAmount('S/ -12.30'), -1230);
    assert.equal(parseAmount('12.30-'), -1230);
    assert.equal(parseAmount('1.000'), 100000);
    assert.equal(parseAmount(''), null);
});

test('detecta columnas con cargo y abono, y salta filas sin datos', () => {
    const rows = [
        ['Banco X', '', '', ''],
        ['Fecha', 'Descripción', 'Cargo', 'Abono'],
        ['01/12/2026', 'PLAZA VEA', '150.00', ''],
        ['02/12/2026', 'ABONO SUELDO', '', '3,000.00'],
        ['', 'Saldo final', '', ''],
    ];
    const { rows: out, skipped } = readStatement(rows);
    assert.deepEqual(out.map((r) => [r.date, r.description, r.amount]),
        [['2026-12-01', 'PLAZA VEA', -15000], ['2026-12-02', 'ABONO SUELDO', 300000]]);
    assert.equal(skipped, 1);
});

test('tarjeta con consumos en positivo: invertir signos', () => {
    const rows = [['Fecha de consumo', 'Comercio', 'Importe'], ['01/12/2026', 'RAPPI', '35.90']];
    assert.equal(readStatement(rows).rows[0].amount, 3590);
    assert.equal(readStatement(rows, { invert: true }).rows[0].amount, -3590);
});

test('claves distintas para el mismo movimiento repetido el mismo día', () => {
    const keyed = withKeys('a', [{ date: '2026-12-01', description: 'X', amount: -100 }, { date: '2026-12-01', description: 'X', amount: -100 }]);
    assert.notEqual(keyed[0].importKey, keyed[1].importKey);
    assert.equal(withKeys('a', [keyed[0]])[0].importKey, keyed[0].importKey);
});

test('cruce: ya importado, registrado, sin cuenta y nuevo', () => {
    const rows = withKeys('a', [
        { date: '2026-12-01', description: 'PLAZA VEA', amount: -15000 },
        { date: '2026-12-03', description: 'TAMBO', amount: -1250 },
        { date: '2026-12-04', description: 'UBER', amount: -2000 },
        { date: '2026-12-05', description: 'NUEVO', amount: -999 },
        { date: '2026-12-06', description: 'DUPLICADO', amount: -500 },
    ]);
    const tx = (over) => ({ _id: over._id, status: 'confirmed', type: 'expense', currency: 'PEN', ...over });
    const transactions = [
        tx({ _id: 't1', accountId: 'a', amount: 15000, date: '2026-12-02', merchant: 'Plaza Vea' }),
        tx({ _id: 't2', accountId: null, amount: 1250, date: '2026-12-03', merchant: 'Tambo' }),
        tx({ _id: 't3', accountId: 'b', amount: 2000, date: '2026-12-04' }),
        tx({ _id: 't4', accountId: 'a', amount: 500, date: '2026-12-06', importKey: rows[4].importKey }),
    ];
    const result = matchRows({ accountId: 'a', currency: 'PEN', rows, transactions });
    assert.deepEqual(result.map((r) => [r.status, r.transactionId]),
        [['matched', 't1'], ['unassigned', 't2'], ['new', null], ['new', null], ['imported', null]]);
});

test('cruce: cada movimiento se usa una sola vez y gana la fecha exacta', () => {
    const rows = withKeys('a', [
        { date: '2026-12-01', description: 'A', amount: -1000 },
        { date: '2026-12-02', description: 'B', amount: -1000 },
    ]);
    const transactions = [{ _id: 'x', status: 'confirmed', type: 'expense', accountId: 'a', amount: 1000, date: '2026-12-02' }];
    const result = matchRows({ accountId: 'a', currency: 'PEN', rows, transactions });
    assert.deepEqual(result.map((r) => r.status), ['new', 'matched']);
});

test('cruce: la otra mitad de una transferencia y palabras que la delatan', () => {
    const rows = withKeys('card', [
        { date: '2026-12-05', description: 'PAGO RECIBIDO', amount: 50000 },
        { date: '2026-12-06', description: 'PAGO TARJETA VISA', amount: 20000 },
        { date: '2026-12-07', description: 'RAPPI', amount: -3000 },
    ]);
    const transactions = [
        { _id: 'p', status: 'confirmed', type: 'expense', currency: 'PEN', accountId: 'bank', amount: 50000, date: '2026-12-04', merchant: 'Pago Visa' },
        { _id: 'q', status: 'confirmed', type: 'expense', currency: 'PEN', accountId: 'foreign', amount: 3000, date: '2026-12-07' },
    ];
    const result = matchRows({ accountId: 'card', currency: 'PEN', rows, transactions, ownAccountIds: ['card', 'bank'] });
    assert.deepEqual(result.map((r) => [r.status, r.counterpartId || null, Boolean(r.looksLikeTransfer)]),
        [['transfer', 'bank', false], ['new', null, true], ['new', null, false]]);
});
