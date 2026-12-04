const test = require('node:test');
const assert = require('node:assert/strict');
const yazl = require('yazl');
const { readSpreadsheet } = require('../src/services/spreadsheet');

// Arma un .xlsx mínimo con textos compartidos, un texto en línea y un número.
function xlsx() {
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from('<sst><si><t>Fecha</t></si><si><t>Descripción</t></si><si><t>Monto</t></si><si><r><t>TAMBO</t></r><r><t xml:space="preserve"> &amp; CO</t></r></si></sst>'), 'xl/sharedStrings.xml');
    zip.addBuffer(Buffer.from('<worksheet><sheetData>'
        + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'
        + '<row r="2"><c r="A2"><v>46359</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>-12.5</v></c></row>'
        + '<row r="3"><c r="A3" t="inlineStr"><is><t>04/12/2026</t></is></c><c r="C3"><v>-3</v></c></row>'
        + '</sheetData></worksheet>'), 'xl/worksheets/sheet1.xml');
    zip.end();
    return new Promise((resolve) => {
        const chunks = [];
        zip.outputStream.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks)));
    });
}

test('lee un .xlsx con textos compartidos, en línea y celdas vacías', async () => {
    const rows = await readSpreadsheet(await xlsx(), 'estado.xlsx');
    assert.deepEqual(rows, [['Fecha', 'Descripción', 'Monto'], ['46359', 'TAMBO & CO', '-12.5'], ['04/12/2026', '', '-3']]);
});

test('lee CSV en Latin-1 y rechaza .xls y PDF', async () => {
    const rows = await readSpreadsheet(Buffer.from('Fecha,Descripción\n01/12/2026,Café\n', 'latin1'));
    assert.equal(rows[1][1], 'Café');
    await assert.rejects(readSpreadsheet(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])), /\.xls/);
    await assert.rejects(readSpreadsheet(Buffer.from('%PDF-1.4')), /CSV y Excel/);
});
