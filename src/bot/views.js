const { sharesOf } = require('../domain/share');
const { Markup } = require('telegraf');
const { Category, Account } = require('../models');
const { formatMoney } = require('../domain/money');
const { budgetStatusesFor } = require('../services/transactions');
const { today } = require('../domain/dates');
const { config } = require('../config');

// Los datos de un botón admiten 64 bytes: un prefijo corto y hasta dos ObjectId.
const button = (label, ...data) => Markup.button.callback(label.slice(0, 60), data.join(':'));
const grid = (buttons, columns = 2) => Markup.inlineKeyboard(buttons, { columns });

const editMenu = (id) => Markup.inlineKeyboard([
    [button('✏️ Categoría', 'ecat', id), button('💳 Cuenta', 'eacc', id)],
    [button('📝 Nota', 'note', id), button('✂️ Dividir', 'split', id)],
    [button('👥 Compartir', 'shr', id), button('🗑️ Deshacer', 'del', id)],
]);

const dayMonth = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

async function lookups() {
    const [categories, accounts] = await Promise.all([Category.find().lean(), Account.find().lean()]);
    return {
        category: new Map(categories.map((c) => [String(c._id), c.name])),
        account: new Map(accounts.map((a) => [String(a._id), a.name])),
    };
}

function categoryText(t, names) {
    if (t.type === 'transfer') {
        return `Transferencia: ${names.account.get(String(t.accountId)) || '?'} → ${names.account.get(String(t.toAccountId)) || '?'}`;
    }
    if (t.splits?.length) {
        return `Dividido: ${t.splits.map((s) => `${names.category.get(String(s.categoryId)) || '?'} ${formatMoney(s.amount, t.currency)}`).join(', ')}`;
    }
    return names.category.get(String(t.categoryId)) || 'Sin categoría';
}

// Resumen de un movimiento en pocas líneas.
function describe(t, names) {
    const lines = [`${formatMoney(t.amount, t.currency)} · ${categoryText(t, names)}`];
    if (t.type !== 'transfer') lines.push(`💳 ${names.account.get(String(t.accountId)) || 'Cuenta sin asignar'}`);
    lines.push(`📅 ${t.date}`);
    if (t.merchant) lines.push(`🏪 ${t.merchant}`);
    if (t.note) lines.push(`📝 ${t.note}`);
    for (const s of sharesOf(t)) lines.push(`👥 ${s.with} te ${s.settledAt ? 'devolvió' : 'debe'} ${formatMoney(s.amount, t.currency)}`);
    if (t.status === 'pending') lines.push('⏳ Por confirmar');
    return lines.join('\n');
}

// Línea corta para listas: «03/12 S/ 35.00 · Restaurantes · Tambo».
function shortLine(t, names) {
    const where = t.merchant || t.note;
    return `${dayMonth(t.date)} ${formatMoney(t.amount, t.currency)} · ${categoryText(t, names)}${where ? ` · ${where}` : ''}`;
}

async function budgetAlert(ctx, transaction) {
    for (const status of await budgetStatusesFor(transaction, today(config.timezone))) {
        if (status.level === 'ok') continue;
        const title = status.level === 'exceeded' ? '🚨 Presupuesto superado' : '⚠️ Presupuesto al 80 % o más';
        await ctx.reply(`${title}: ${status.category} (${dayMonth(status.cycle.start)} a ${dayMonth(status.cycle.end)})\n`
            + `${formatMoney(status.spent, status.currency)} de ${formatMoney(status.limit, status.currency)}`);
    }
}

const LEVEL = { ok: '✅', warning: '⚠️', exceeded: '🚨' };

module.exports = { button, grid, editMenu, lookups, describe, shortLine, budgetAlert, dayMonth, LEVEL };
