const { createHash } = require('crypto');
const { addDays, daysBetween } = require('./cycle');
const { isDate } = require('./dates');
const { effectOn } = require('./insights');

// Estados de cuenta del banco: leer la tabla, entender sus columnas y cruzarla con lo registrado.

const plain = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// CSV con comas, punto y coma o tabulaciones; respeta comillas.
function parseCsv(text) {
    const clean = String(text).replace(/^﻿/, '');
    const sample = clean.split(/\r?\n/).slice(0, 10).join('\n');
    const delimiter = [',', ';', '\t', '|'].map((d) => [d, sample.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < clean.length; i += 1) {
        const ch = clean[i];
        if (quoted) {
            if (ch === '"' && clean[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false; else field += ch;
        } else if (ch === '"' && field === '') quoted = true;
        else if (ch === delimiter) { row.push(field); field = ''; } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && clean[i + 1] === '\n') i += 1;
            row.push(field); rows.push(row); row = []; field = '';
        } else field += ch;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

const MONTHS = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, set: 9, sep: 9, oct: 10, nov: 11, dic: 12,
    jan: 1, apr: 4, aug: 8, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

// Fechas como 03/12/2026, 3/12/26, 2026-12-03, 03-dic-2026, 03 DIC o un número de serie de Excel.
function parseDate(value, { year } = {}) {
    const text = plain(value);
    if (!text) return null;
    if (/^\d{5}(\.\d+)?$/.test(text)) {
        const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(text)) * 86400000).toISOString().slice(0, 10);
        return isDate(date) ? date : null;
    }
    let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return isDate(`${m[1]}-${pad(m[2])}-${pad(m[3])}`) ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : null;
    m = text.match(/^(\d{1,2})[-/.\s]+(\d{1,2}|[a-z]{3})[a-z]*\.?(?:[-/.\s]+(\d{2,4}))?/);
    if (!m) return null;
    const month = /^\d+$/.test(m[2]) ? Number(m[2]) : MONTHS[m[2]];
    const y = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : year;
    if (!month || !y) return null;
    const date = `${y}-${pad(month)}-${pad(m[1])}`;
    return isDate(date) ? date : null;
}

// Montos: 1,234.56 · 1.234,56 · -12.30 · (12.30) · S/ 12.30 · 12.30- · 12.30 CR
function parseAmount(value) {
    let text = String(value ?? '').trim();
    if (!text) return null;
    let negative = /^\(.*\)$/.test(text) || /-\s*$/.test(text) || /^-/.test(text.replace(/^[^\d-]*/, ''));
    if (/\b(cargo|db|dr)\b/i.test(text)) negative = true;
    text = text.replace(/[^\d.,]/g, '');
    if (!/\d/.test(text)) return null;
    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    // Grupos de tres dígitos sin decimales (1.000 o 12,500): son miles.
    if (/^\d{1,3}([.,]\d{3})+$/.test(text)) text = text.replace(/[.,]/g, '');
    // El separador que aparece al final con 1 o 2 dígitos es el decimal.
    else if (lastComma > lastDot && /,\d{1,2}$/.test(text)) text = text.replace(/\./g, '').replace(',', '.');
    else text = text.replace(/,/g, '');
    const cents = Math.round(Number(text) * 100);
    if (!Number.isFinite(cents)) return null;
    return negative ? -cents : cents;
}

const HEADERS = {
    date: /^(fecha( de)?( operacion| proceso| transaccion| consumo)?|f\.? ?operacion|fecha op\.?|date)$/,
    description: /(descripcion|concepto|detalle|glosa|referencia|comercio|establecimiento|movimiento|operacion|description)/,
    amount: /^(monto|importe|valor|amount|monto s\/?\.?|importe s\/?\.?|monto \(?(pen|usd|s\/)\)?)$/,
    debit: /(cargo|debito|retiro|egreso|salida)/,
    credit: /(abono|credito|deposito|ingreso|entrada)/,
};

// Busca la fila de encabezados en las primeras 30 y decide qué columna es cada cosa.
function detectColumns(rows) {
    for (let index = 0; index < Math.min(rows.length, 30); index += 1) {
        const names = rows[index].map(plain);
        const find = (pattern, used = []) => names.findIndex((n, i) => n && !used.includes(i) && pattern.test(n));
        const date = find(HEADERS.date) >= 0 ? find(HEADERS.date) : names.findIndex((n) => /fecha/.test(n));
        if (date < 0) continue;
        const debit = find(HEADERS.debit, [date]);
        const credit = find(HEADERS.credit, [date, debit]);
        const amount = find(HEADERS.amount, [date, debit, credit]);
        const description = find(HEADERS.description, [date, debit, credit, amount]);
        if (description < 0 || (amount < 0 && debit < 0 && credit < 0)) continue;
        return { header: index, date, description, amount: amount >= 0 ? amount : null,
            debit: debit >= 0 ? debit : null, credit: credit >= 0 ? credit : null, names: rows[index] };
    }
    return null;
}

/**
 * Filas del estado de cuenta con signo desde la cuenta: negativo sale, positivo entra.
 * `invert` cambia el signo de una columna única (las tarjetas suelen mostrar los consumos en positivo).
 */
function readStatement(rows, { invert = false, year } = {}) {
    const columns = detectColumns(rows);
    if (!columns) return { columns: null, rows: [], skipped: rows.length };
    const out = [];
    let skipped = 0;
    for (const raw of rows.slice(columns.header + 1)) {
        const date = parseDate(raw[columns.date], { year });
        let amount = null;
        if (columns.amount !== null) {
            amount = parseAmount(raw[columns.amount]);
            if (amount !== null && invert) amount = -amount;
        } else {
            const debit = columns.debit !== null ? parseAmount(raw[columns.debit]) : null;
            const credit = columns.credit !== null ? parseAmount(raw[columns.credit]) : null;
            if (debit) amount = -Math.abs(debit);
            else if (credit) amount = Math.abs(credit);
        }
        const description = String(raw[columns.description] || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!date || !amount) { skipped += 1; continue; }
        out.push({ date, description, amount });
    }
    return { columns, rows: out, skipped };
}

// Clave estable de una fila; la repetición del mismo movimiento el mismo día se distingue por su orden.
function withKeys(accountId, rows) {
    const seen = new Map();
    return rows.map((r) => {
        const base = `${accountId}|${r.date}|${r.amount}|${plain(r.description)}`;
        const n = (seen.get(base) || 0) + 1;
        seen.set(base, n);
        return { ...r, importKey: createHash('sha256').update(`${base}|${n}`).digest('hex').slice(0, 32) };
    });
}

/**
 * Cruza cada fila con lo registrado:
 * - imported: ya se importó antes (misma clave).
 * - matched: hay un movimiento de la cuenta con el mismo monto a 3 días o menos.
 * - unassigned: hay un gasto o ingreso sin cuenta con ese monto: basta asignarle la cuenta.
 * - new: no está registrado.
 */
// Palabras que delatan dinero entre cuentas propias.
const TRANSFER_WORDS = /(transf|traspaso|pago (de )?(tarjeta|tc|t\.c|visa|mastercard|amex)|pago tarj|abono de tarjeta|entre cuentas|a cta propia|cuenta propia|retiro cajero|disposicion de efectivo)/;

function matchRows({ accountId, currency, rows, transactions, ownAccountIds = [], tolerance = 3 }) {
    const id = String(accountId);
    const used = new Set();
    const importedKeys = new Set(transactions.filter((t) => t.importKey).map((t) => t.importKey));
    const closest = (row, candidates) => candidates
        .filter((t) => !used.has(String(t._id)) && Math.abs(daysBetween(row.date, t.date)) <= tolerance)
        .sort((a, b) => Math.abs(daysBetween(row.date, a.date)) - Math.abs(daysBetween(row.date, b.date)))[0];
    const own = transactions.filter((t) => t.status !== 'pending' || String(t.accountId) === id);
    // Primero las coincidencias exactas de fecha, para que no se las lleve una fila vecina.
    const order = rows.map((r, i) => i);
    const result = rows.map((r) => ({ ...r, status: 'new', transactionId: null }));
    for (const pass of [0, tolerance]) {
        for (const i of order) {
            const row = result[i];
            if (row.status !== 'new') continue;
            if (importedKeys.has(row.importKey)) { row.status = 'imported'; continue; }
            const linked = closest(row, own.filter((t) => effectOn(id, t) === row.amount
                && Math.abs(daysBetween(row.date, t.date)) <= pass));
            if (linked) {
                used.add(String(linked._id));
                Object.assign(row, { status: 'matched', transactionId: String(linked._id), matchedDate: linked.date,
                    matchedName: linked.merchant || linked.note || '' });
            }
        }
    }
    for (const row of result.filter((r) => r.status === 'new')) {
        const type = row.amount < 0 ? 'expense' : 'income';
        const loose = closest(row, transactions.filter((t) => !t.accountId && t.currency === currency && t.type === type
            && t.amount === Math.abs(row.amount)));
        if (loose) {
            used.add(String(loose._id));
            Object.assign(row, { status: 'unassigned', transactionId: String(loose._id), matchedDate: loose.date,
                matchedName: loose.merchant || loose.note || '' });
        }
    }
    // Un gasto o ingreso de otra cuenta propia con el monto opuesto es la otra mitad de una transferencia.
    const others = new Set(ownAccountIds.map(String).filter((other) => other !== id));
    for (const row of result.filter((r) => r.status === 'new')) {
        const counterpart = closest(row, transactions.filter((t) => t.status === 'confirmed' && (t.type === 'expense' || t.type === 'income')
            && others.has(String(t.accountId)) && t.currency === currency && effectOn(String(t.accountId), t) === -row.amount));
        if (counterpart) {
            used.add(String(counterpart._id));
            Object.assign(row, { status: 'transfer', transactionId: String(counterpart._id), counterpartId: String(counterpart.accountId),
                matchedDate: counterpart.date, matchedName: counterpart.merchant || counterpart.note || '' });
        } else if (TRANSFER_WORDS.test(plain(row.description))) {
            row.looksLikeTransfer = true;
        }
    }
    return result;
}

// Fechas que hay que traer de la base para cruzar las filas.
function rangeOf(rows, tolerance = 3) {
    const dates = rows.map((r) => r.date).sort();
    return dates.length ? { start: addDays(dates[0], -tolerance), end: addDays(dates.at(-1), tolerance) } : null;
}

module.exports = { parseCsv, parseDate, parseAmount, detectColumns, readStatement, withKeys, matchRows, rangeOf };
