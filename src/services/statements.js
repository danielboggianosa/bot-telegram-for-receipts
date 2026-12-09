const { Account, Category, Transaction } = require('../models');
const { check } = require('../domain/validation');
const { readStatement, withKeys, matchRows, rangeOf } = require('../domain/statement');
const { parseText } = require('../domain/caption');
const { createTransaction, updateTransaction } = require('./transactions');
const { findRule } = require('./rules');
const { readSpreadsheet } = require('./spreadsheet');
const { readPdfLines } = require('./pdf');
const { parsePdfStatement, toTable } = require('../domain/pdfStatement');

const MAX_ROWS = 1000;

async function accountOf(accountId) {
    const account = accountId && await Account.findById(String(accountId)).lean();
    check(account, 'Elige la cuenta del estado de cuenta');
    return account;
}

// Lee el archivo, cruza con lo registrado y sugiere categoría para lo nuevo. No guarda nada.
const isPdf = (buffer, filename) => /\.pdf$/i.test(filename) || buffer.subarray(0, 4).toString() === '%PDF';

// Un PDF trae los movimientos ya con signo y separados por moneda: se toma la moneda de la cuenta.
async function pdfTable(buffer, password, account) {
    const parsed = parsePdfStatement(await readPdfLines(buffer, password));
    check(parsed, 'Todavía no sé leer los PDF de este banco. Descarga el estado de cuenta en CSV o Excel, o envíame un ejemplo para agregarlo.');
    const others = {};
    for (const r of parsed.rows) if (r.currency !== account.currency) others[r.currency] = (others[r.currency] || 0) + 1;
    return { table: toTable(parsed.rows, account.currency), pdf: { bank: parsed.bank, cycle: parsed.cycle, otherCurrencies: others } };
}

async function previewStatement(buffer, { accountId, filename, invert, today, password }) {
    const account = await accountOf(accountId);
    const fromPdf = isPdf(buffer, filename) ? await pdfTable(buffer, password, account) : null;
    const table = fromPdf ? fromPdf.table : await readSpreadsheet(buffer, filename);
    // Las tarjetas suelen listar los consumos en positivo. El PDF ya trae el signo correcto.
    const flip = fromPdf ? false : invert ?? account.kind === 'card';
    const { columns, rows, skipped } = readStatement(table, { invert: flip, year: Number(today.slice(0, 4)) });
    check(columns, 'No encontré las columnas de fecha, descripción y monto. Revisa que el archivo tenga encabezados.');
    check(rows.length <= MAX_ROWS, `El archivo tiene más de ${MAX_ROWS} movimientos. Descárgalo por menos meses.`);
    const keyed = withKeys(String(account._id), rows);
    const range = rangeOf(keyed);
    const transactions = range ? await Transaction.find({ date: { $gte: range.start, $lte: range.end } }).lean() : [];
    const own = await Account.find({ archived: false, currency: account.currency }).lean();
    const matched = matchRows({ accountId: account._id, currency: account.currency, rows: keyed, transactions,
        ownAccountIds: own.map((a) => a._id) });
    const categories = await Category.find().lean();
    const others = categories.find((c) => c.name === 'Otros' && c.kind === 'expense');
    for (const row of matched.filter((r) => r.status === 'new')) {
        const kind = row.amount < 0 ? 'expense' : 'income';
        const rule = kind === 'expense' ? await findRule(row.description) : null;
        const guess = parseText(row.description, { categories: categories.filter((c) => c.kind === kind), today }).category;
        row.categoryId = String(rule?.categoryId || guess?._id || (kind === 'expense' ? others?._id || '' : '')) || null;
    }
    return {
        transferAccounts: own.filter((a) => String(a._id) !== String(account._id)).map((a) => ({ _id: a._id, name: a.name })),
        account: { _id: account._id, name: account.name, currency: account.currency, kind: account.kind },
        invert: flip,
        pdf: fromPdf?.pdf || null,
        columns: { names: columns.names, date: columns.date, description: columns.description,
            amount: columns.amount, debit: columns.debit, credit: columns.credit },
        skipped,
        rows: matched,
    };
}

// Crea los movimientos nuevos elegidos y asigna la cuenta a los que estaban sin ella.
// Con `historical`, solo crea movimientos nuevos y los marca como históricos: quedan para el análisis
// del pasado sin cambiar saldos ni presupuestos, y no se tocan los movimientos ya registrados.
async function importStatement({ accountId, rows, historical = false }) {
    const account = await accountOf(accountId);
    const past = historical === true;
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= MAX_ROWS, 'No hay movimientos para importar');
    const result = { created: 0, assigned: 0, converted: 0, skipped: 0, failed: [] };
    for (const row of rows) {
        try {
            if (past && row.status !== 'new') { result.skipped += 1; continue; }
            if (row.status === 'unassigned' && row.transactionId) {
                const current = await Transaction.findById(String(row.transactionId)).lean();
                check(current && !current.accountId, 'El movimiento ya tiene cuenta');
                await updateTransaction(String(row.transactionId), { accountId: String(account._id) });
                result.assigned += 1;
                continue;
            }
            // La otra mitad ya estaba registrada como gasto o ingreso: se convierte en transferencia.
            if (row.status === 'transfer' && row.transactionId) {
                const current = await Transaction.findById(String(row.transactionId)).lean();
                check(current && ['expense', 'income'].includes(current.type), 'El movimiento ya cambió');
                const incoming = current.type === 'expense';
                await updateTransaction(String(current._id), {
                    type: 'transfer', categoryId: null, splits: [],
                    accountId: incoming ? String(current.accountId) : String(account._id),
                    toAccountId: incoming ? String(account._id) : String(current.accountId),
                });
                await Transaction.updateOne({ _id: current._id, importKey: { $exists: false } }, { importKey: row.importKey });
                result.converted += 1;
                continue;
            }
            check(row.status === 'new', 'Fila no válida');
            check(typeof row.importKey === 'string' && /^[a-f0-9]{32}$/.test(row.importKey), 'Fila no válida');
            if (await Transaction.exists({ importKey: row.importKey })) { result.skipped += 1; continue; }
            const amount = Number(row.amount);
            check(Number.isSafeInteger(amount) && amount !== 0, 'Monto no válido');
            if (row.kind === 'transfer') {
                const other = await Account.findOne({ _id: String(row.counterpartId || ''), currency: account.currency }).lean();
                check(other && String(other._id) !== String(account._id), 'Elige la otra cuenta de la transferencia');
                await createTransaction({
                    type: 'transfer', date: row.date, amount: Math.abs(amount), currency: account.currency,
                    accountId: amount < 0 ? account._id : other._id, toAccountId: amount < 0 ? other._id : account._id,
                    merchant: String(row.description || '').slice(0, 200), note: 'Importado del estado de cuenta', importKey: row.importKey, historical: past,
                });
                result.created += 1;
                continue;
            }
            await createTransaction({
                type: amount < 0 ? 'expense' : 'income', date: row.date, amount: Math.abs(amount), currency: account.currency,
                accountId: account._id, categoryId: row.categoryId || null,
                merchant: String(row.description || '').slice(0, 200), note: 'Importado del estado de cuenta', importKey: row.importKey, historical: past,
            });
            result.created += 1;
        } catch (error) {
            result.failed.push({ date: row.date, description: row.description, error: error.message });
        }
    }
    return result;
}

module.exports = { previewStatement, importStatement };
