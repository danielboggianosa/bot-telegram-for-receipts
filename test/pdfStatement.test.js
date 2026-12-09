const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePdfStatement, toTable } = require('../src/domain/pdfStatement');
const { readStatement } = require('../src/domain/statement');

// Líneas como las entrega el lector de PDF: palabras con su posición x. Soles en x=400, dólares en x=480.
const words = (...parts) => parts.map(([x, s]) => ({ x, s }));
const row = (date, text, amount, usd = false) => words([40, date], [90, text], [usd ? 480 : 400, amount]);
const header = words([40, 'FECHA'], [90, 'DESCRIPCIÓN'], [400, 'SOLES'], [480, 'DÓLARES']);

function statement({ debitPen = '60.50', cycle = 'Ciclo de facturación: 26/12/2026 al 25/01/2027', installments = [] } = {}) {
    return [
        words([40, 'Tu Tarjeta de Crédito iO del 26/12/2026 hasta el 25/01/2027']),
        words([40, cycle]),
        words([40, 'Abonos']), header,
        row('28-DIC', 'PAGO DE TARJETA iO', '100.00'),
        row('28-DIC', 'PAGO DE TARJETA iO', '4.87', true),
        words([40, 'SUBTOTAL'], [400, '100.00'], [480, '4.87']),
        words([40, 'Consumos directos (Sin cuotas)']), header,
        row('30-DIC', 'TIENDA UNO', '1,050.50'),
        row('02-ENE', 'SERVICIO WEB', '1.57', true),
        row('03-ENE', 'MERCADO DOS', '10.00'),
        words([40, 'SUBTOTAL'], [400, debitPen === '60.50' ? '1,060.50' : debitPen], [480, '1.57']),
        words([40, 'Consumos en cuotas']), header, ...installments,
        words([40, 'SUBTOTAL'], [400, '0.00'], [480, '0.00']),
        words([40, 'Tu pago del mes esta compuesto por:']),
        words([40, 'DESCRIPCIÓN'], [400, 'SOLES'], [480, 'DÓLARES']),
        words([40, '+ INTERÉS COMPENSATORIO'], [400, '12.34'], [480, '0.00']),
        words([40, '+ SEGURO DE DESGRAVAMEN'], [400, '4.81'], [480, '0.00']),
    ];
}

test('PDF iO: movimientos por moneda, años del ciclo y cargos del resumen', () => {
    const result = parsePdfStatement(statement());
    assert.equal(result.bank, 'iO');
    assert.deepEqual(result.cycle, { start: '2026-12-26', end: '2027-01-25' });
    const pen = result.rows.filter((r) => r.currency === 'PEN');
    assert.deepEqual(pen.map((r) => [r.date, r.description, r.amount]), [
        ['2026-12-28', 'PAGO DE TARJETA iO', 10000],
        ['2026-12-30', 'TIENDA UNO', -105050],
        ['2027-01-03', 'MERCADO DOS', -1000],
        ['2027-01-25', 'Interés compensatorio', -1234],
        ['2027-01-25', 'Seguro de desgravamen', -481],
    ]);
    assert.deepEqual(result.rows.filter((r) => r.currency === 'USD').map((r) => r.amount), [487, -157]);
    // La tabla de una moneda pasa por el mismo lector que un CSV, sin invertir signos.
    const read = readStatement(toTable(result.rows, 'USD'), {});
    assert.deepEqual(read.rows, [
        { date: '2026-12-28', description: 'PAGO DE TARJETA iO', amount: 487 },
        { date: '2027-01-02', description: 'SERVICIO WEB', amount: -157 },
    ]);
});

test('PDF iO: si las filas no suman el subtotal, no importa nada', () => {
    assert.throws(() => parsePdfStatement(statement({ debitPen: '999.99' })), /no suman lo mismo que el PDF/);
});

test('PDF iO: consumos en cuotas todavía no se importan', () => {
    assert.throws(() => parsePdfStatement(statement({ installments: [row('05-ENE', 'TV EN CUOTAS', '300.00')] })), /cuotas/);
});

test('PDF de un banco sin plantilla', () => {
    assert.equal(parsePdfStatement([words([40, 'Banco Desconocido'])]), null);
});
