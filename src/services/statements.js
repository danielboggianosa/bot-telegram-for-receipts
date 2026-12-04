const { Account, Category, Transaction } = require('../models');
const { check } = require('../domain/validation');
const { readStatement, withKeys, matchRows, rangeOf } = require('../domain/statement');
const { parseText } = require('../domain/caption');
const { createTransaction, updateTransaction } = require('./transactions');
const { findRule } = require('./rules');
const { readSpreadsheet } = require('./spreadsheet');

const MAX_ROWS = 1000;

async function accountOf(accountId) {
    const account = accountId && await Account.findById(String(accountId)).lean();
    check(account, 'Elige la cuenta del estado de cuenta');
    return account;
}

// Lee el archivo, cruza con lo registrado y sugiere categoría para lo nuevo. No guarda nada.
async function previewStatement(buffer, { accountId, filename, invert, today }) {
    const account = await accountOf(accountId);
    const table = await readSpreadsheet(buffer, filename);
    // Las tarjetas suelen listar los consumos en positivo.
    const flip = invert ?? account.kind === 'card';
    const { columns, rows, skipped } = readStatement(table, { invert: flip, year: Number(today.slice(0, 4)) });
    check(columns, 'No encontré las columnas de fecha, descripción y monto. Revisa que el archivo tenga encabezados.');
    check(rows.length <= MAX_ROWS, `El archivo tiene más de ${MAX_ROWS} movimientos. Descárgalo por menos meses.`);
    const keyed = withKeys(String(account._id), rows);
    const range = rangeOf(keyed);
    const transactions = range ? await Transaction.find({ date: { $gte: range.start, $lte: range.end } }).lean() : [];
    const matched = matchRows({ accountId: account._id, currency: account.currency, rows: keyed, transactions });
    const categories = await Category.find().lean();
    const others = categories.find((c) => c.name === 'Otros' && c.kind === 'expense');
    for (const row of matched.filter((r) => r.status === 'new')) {
        const kind = row.amount < 0 ? 'expense' : 'income';
        const rule = kind === 'expense' ? await findRule(row.description) : null;
        const guess = parseText(row.description, { categories: categories.filter((c) => c.kind === kind), today }).category;
        row.categoryId = String(rule?.categoryId || guess?._id || (kind === 'expense' ? others?._id || '' : '')) || null;
    }
    return {
        account: { _id: account._id, name: account.name, currency: account.currency, kind: account.kind },
        invert: flip,
        columns: { names: columns.names, date: columns.date, description: columns.description,
            amount: columns.amount, debit: columns.debit, credit: columns.credit },
        skipped,
        rows: matched,
    };
}

// Crea los movimientos nuevos elegidos y asigna la cuenta a los que estaban sin ella.
async function importStatement({ accountId, rows }) {
    const account = await accountOf(accountId);
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= MAX_ROWS, 'No hay movimientos para importar');
    const result = { created: 0, assigned: 0, skipped: 0, failed: [] };
    for (const row of rows) {
        try {
            if (row.status === 'unassigned' && row.transactionId) {
                const current = await Transaction.findById(String(row.transactionId)).lean();
                check(current && !current.accountId, 'El movimiento ya tiene cuenta');
                await updateTransaction(String(row.transactionId), { accountId: String(account._id) });
                result.assigned += 1;
                continue;
            }
            check(row.status === 'new', 'Fila no válida');
            check(typeof row.importKey === 'string' && /^[a-f0-9]{32}$/.test(row.importKey), 'Fila no válida');
            if (await Transaction.exists({ importKey: row.importKey })) { result.skipped += 1; continue; }
            const amount = Number(row.amount);
            check(Number.isSafeInteger(amount) && amount !== 0, 'Monto no válido');
            await createTransaction({
                type: amount < 0 ? 'expense' : 'income', date: row.date, amount: Math.abs(amount), currency: account.currency,
                accountId: account._id, categoryId: row.categoryId || null,
                merchant: String(row.description || '').slice(0, 200), note: 'Importado del estado de cuenta', importKey: row.importKey,
            });
            result.created += 1;
        } catch (error) {
            result.failed.push({ date: row.date, description: row.description, error: error.message });
        }
    }
    return result;
}

module.exports = { previewStatement, importStatement };
