// Estados de cuenta en PDF: convierte las líneas de texto (con la posición de cada palabra)
// en movimientos por moneda. Cada banco tiene su propia plantilla; por ahora, la tarjeta iO.

const { check, ValidationError } = require('./validation');

const MONTHS = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, SEP: 9, OCT: 10, NOV: 11, DIC: 12 };
const pad = (n) => String(n).padStart(2, '0');
const cents = (text) => Math.round(Number(String(text).replace(/,/g, '')) * 100);
const isAmount = (text) => /^-?[\d,]+\.\d{2}$/.test(text);
const textOf = (line) => line.map((w) => w.s).join(' ');

// Cargos que el PDF solo muestra en el resumen del mes; se registran al cierre del ciclo.
const SUMMARY_CHARGES = [
    [/^\+ INTER[EÉ]S COMPENSATORIO/, 'Interés compensatorio'],
    [/^\+ INTER[EÉ]S MORATORIO/, 'Interés moratorio'],
    [/^\+ SEGURO DE DESGRAVAMEN/, 'Seguro de desgravamen'],
    [/^\+ COMISIONES/, 'Comisiones'],
];

/**
 * `lines`: líneas de arriba abajo, cada una con sus palabras `{ x, s }` de izquierda a derecha.
 * Devuelve `{ bank, cycle, rows: [{ date, description, amount, currency }] }` con los consumos en negativo,
 * o `null` si el PDF no es de una plantilla conocida. Lanza un error si las sumas no cuadran.
 */
function parseIoStatement(lines) {
    const all = lines.map(textOf).join('\n');
    if (!/Tarjeta de Cr[eé]dito iO/i.test(all)) return null;
    const cycle = all.match(/Ciclo de facturaci[oó]n:\s*(\d{2})\/(\d{2})\/(\d{4}) al (\d{2})\/(\d{2})\/(\d{4})/);
    if (!cycle) throw new ValidationError('No encontré el ciclo de facturación del estado de cuenta');
    const [, sd, sm, sy, ed, em, ey] = cycle;
    const start = `${sy}-${sm}-${sd}`;
    const end = `${ey}-${em}-${ed}`;
    // Las fechas vienen sin año: se toma el del inicio del ciclo, o el del cierre si el mes ya es del año siguiente.
    const dateOf = (day, month) => {
        const m = MONTHS[month];
        if (!m) return null;
        const year = m >= Number(sm) ? Number(sy) : Number(ey);
        return `${year}-${pad(m)}-${day}`;
    };

    const rows = [];
    const subtotals = [];
    let section = null;
    let columns = null;
    let summary = false;
    for (const line of lines) {
        const text = textOf(line);
        if (/^Abonos\b/.test(text)) section = 'credit';
        else if (/^Consumos directos/.test(text)) section = 'debit';
        else if (/^Consumos en cuotas/.test(text)) section = 'installments';
        if (/^Tu pago del mes/.test(text)) summary = true;
        const soles = line.find((w) => w.s === 'SOLES');
        const dollars = line.find((w) => /^D[OÓ]LARES$/.test(w.s));
        if (soles && dollars) columns = { PEN: soles.x, USD: dollars.x };
        if (!columns) continue;
        // Un monto pertenece a la columna (soles o dólares) más cercana.
        const currencyAt = (x) => (Math.abs(x - columns.USD) < Math.abs(x - columns.PEN) ? 'USD' : 'PEN');
        const amounts = line.filter((w) => isAmount(w.s));

        if (summary) {
            const charge = SUMMARY_CHARGES.find(([pattern]) => pattern.test(text));
            if (charge) {
                for (const w of amounts) {
                    if (cents(w.s) > 0) rows.push({ date: end, description: charge[1], amount: -cents(w.s), currency: currencyAt(w.x) });
                }
            }
            continue;
        }
        if (/^SUBTOTAL\b/.test(text) && section) {
            subtotals.push({ section, values: amounts.map((w) => ({ currency: currencyAt(w.x), amount: cents(w.s) })) });
            continue;
        }
        const date = line[0]?.s.match(/^(\d{2})-([A-Z]{3})$/);
        if (!date || !amounts.length) continue;
        check(section !== 'installments', 'El estado de cuenta tiene consumos en cuotas, que aún no sé importar.');
        const last = amounts.at(-1);
        const amount = cents(last.s);
        rows.push({
            date: dateOf(date[1], date[2]),
            description: line.slice(1).filter((w) => w !== last).map((w) => w.s).join(' ').replace(/\s+/g, ' ').trim(),
            amount: section === 'debit' ? -amount : amount,
            currency: currencyAt(last.x),
        });
    }
    // Las filas leídas deben sumar lo mismo que los subtotales del banco; si no, algo se leyó mal.
    for (const { section: kind, values } of subtotals) {
        if (kind === 'installments') continue;
        for (const { currency, amount } of values) {
            const read = rows.filter((r) => r.currency === currency && r.date && (kind === 'debit' ? r.amount < 0 : r.amount > 0)
                && !SUMMARY_CHARGES.some(([, name]) => name === r.description))
                .reduce((a, r) => a + Math.abs(r.amount), 0);
            check(read === amount, `Los movimientos leídos no suman lo mismo que el PDF (${kind === 'debit' ? 'consumos' : 'abonos'} en ${currency}). No importé nada para no dejarlo incompleto.`);
        }
    }
    check(subtotals.length > 0, 'No encontré los subtotales del estado de cuenta para comprobar la lectura');
    return { bank: 'iO', cycle: { start, end }, rows };
}

const PARSERS = [parseIoStatement];

function parsePdfStatement(lines) {
    for (const parse of PARSERS) {
        const result = parse(lines);
        if (result) return result;
    }
    return null;
}

// Tabla al estilo CSV, con los movimientos de una sola moneda (el monto ya viene con su signo).
const toTable = (rows, currency) => [['Fecha', 'Descripción', 'Monto'],
    ...rows.filter((r) => r.currency === currency).map((r) => [r.date, r.description, (r.amount / 100).toFixed(2)])];

module.exports = { parsePdfStatement, parseIoStatement, toTable };
