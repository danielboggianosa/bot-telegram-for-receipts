const { Account, Transaction, Notice } = require('../models');
const { accountBalances } = require('../domain/finance');
const { cardStatement, netWorth, cashflow, dueReminders } = require('../domain/insights');
const { lastMonths } = require('../domain/dates');
const { formatMoney } = require('../domain/money');
const { currentLines, recurringItems, loadOverview } = require('./overview');
const { loadGoals } = require('./goals');
const { openShared } = require('./shared');

const dm = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

async function loadCards(date, transactions) {
    const cards = await Account.find({ kind: 'card', archived: false }).sort('name').lean();
    const list = transactions || await Transaction.find({ status: 'confirmed' }).lean();
    return cards.map((a) => ({ accountId: String(a._id), name: a.name, currency: a.currency, statement: cardStatement(a, list, date) }));
}

// Recurrentes sin pagar y pagos de tarjeta del periodo en curso, con la cuenta de donde saldrán.
async function upcoming(date) {
    const state = await currentLines(date);
    const transactions = await Transaction.find({ status: 'confirmed' }).lean();
    const recurring = recurringItems(state).filter((i) => i.status === 'due').map((i) => ({
        planId: String(i.id), name: i.plan.name, date: i.due, amount: i.plan.amount, currency: i.plan.currency,
        accountId: i.plan.accountId ? String(i.plan.accountId) : null, status: i.status,
    }));
    const cards = await loadCards(date, transactions);
    const cardPayments = cards.filter((c) => c.statement?.toPay > 0).map((c) => ({
        name: `Pago de ${c.name}`, date: c.statement.due, amount: c.statement.toPay, currency: c.currency, accountId: null, card: true,
    }));
    return { state, transactions, recurring, cards, outflows: [...recurring, ...cardPayments] };
}

async function loadCashflow(date, currency) {
    const { state, transactions, outflows } = await upcoming(date);
    const accounts = await Account.find().lean();
    return cashflow({ accounts, balances: accountBalances(accounts, transactions), outflows, currency, today: date, end: state.window.end });
}

async function loadNetWorth(date, months = 12) {
    const [accounts, transactions] = await Promise.all([Account.find().lean(), Transaction.find({ status: 'confirmed' }).lean()]);
    return netWorth(accounts, transactions, lastMonths(date.slice(0, 7), months), date);
}

// Lo que otras personas te deben por gastos compartidos.

// Resumen para Telegram: periodo, ritmo, revisión, metas y deudas a favor.
async function digest(date) {
    const blocks = [];
    for (const currency of ['PEN', 'USD']) {
        const o = await loadOverview(date, currency);
        if (!o.projected && !o.spent) continue;
        const unit = o.period ? 'periodo' : 'mes';
        const rows = [`${currency} · ${unit} del ${dm(o.window.start)} al ${dm(o.window.end)} (quedan ${o.window.daysLeft} días)`,
            `Gastado: ${formatMoney(o.spent, currency)}${o.projected ? ` de ${formatMoney(o.projected, currency)}` : ''}`];
        if (o.projected) {
            rows.push(o.available >= 0 ? `Del presupuesto te quedan ${formatMoney(o.available, currency)}`
                : `🚨 Presupuesto excedido en ${formatMoney(-o.available, currency)}`);
        }
        rows.push(o.pocket.free >= 0 ? `💵 Libre en tus cuentas: ${formatMoney(o.pocket.free, currency)} · hoy puedes gastar ${formatMoney(Math.max(0, o.pocket.leftToday), currency)}`
            : `🚨 Te faltan ${formatMoney(-o.pocket.free, currency)} para cubrir tarjetas y pagos pendientes`);
        rows.push(`Al ritmo actual cierras en ${formatMoney(o.projectedClose, currency)}`);
        if (o.alerts.length) rows.push(`⚠️ ${o.alerts.length} presupuesto${o.alerts.length === 1 ? '' : 's'} en alerta (/presupuesto)`);
        blocks.push(rows.join('\n'));
    }
    const review = (await loadOverview(date, 'PEN')).review;
    const toReview = review.pending + review.noAccount + review.uncategorized;
    if (toReview) blocks.push(`📥 ${toReview} movimiento${toReview === 1 ? '' : 's'} por revisar (/pendientes)`);
    const { goals } = await loadGoals(date);
    if (goals.length) {
        blocks.push(`🎯 Metas\n${goals.map((g) => `• ${g.name}: ${g.progress.percent}% (${formatMoney(g.progress.saved, g.currency)} de ${formatMoney(g.target, g.currency)})`
            + `${g.progress.periodGap ? ` · faltan ${formatMoney(g.progress.periodGap, g.currency)} este periodo` : ''}`).join('\n')}`);
    }
    const owed = await openShared();
    if (owed.length) {
        const byCurrency = ['PEN', 'USD'].map((c) => [c, owed.filter((t) => t.currency === c).reduce((s, t) => s + t.owed, 0)]).filter(([, v]) => v);
        blocks.push(`👥 Te deben ${byCurrency.map(([c, v]) => formatMoney(v, c)).join(' y ')} (${owed.length} ${owed.length === 1 ? 'deuda' : 'deudas'})`);
    }
    return `📊 Resumen semanal\n\n${blocks.join('\n\n') || 'Sin movimientos todavía.'}`;
}

function reminderText(r) {
    if (r.kind === 'recurring') return `🔁 ${r.when === 'hoy' ? 'Hoy' : 'Mañana'} vence ${r.name}: ${formatMoney(r.amount, r.currency)}. Cuando lo pagues usa /pague ${r.name}`;
    if (r.kind === 'card') {
        const when = r.statement.daysToDue === 0 ? 'hoy' : `en ${r.statement.daysToDue} día${r.statement.daysToDue === 1 ? '' : 's'} (${dm(r.statement.due)})`;
        return `💳 El pago de ${r.name} vence ${when}: ${formatMoney(r.statement.toPay, r.currency)} del estado de cuenta.`;
    }
    return `⚠️ ${r.name} quedaría en ${formatMoney(r.projected, r.currency)} antes del ${dm(r.end)} con los pagos que vienen. Revisa Patrimonio en el panel.`;
}

/**
 * Envía los avisos de hoy una sola vez. `send(text)` manda el mensaje a cada usuario.
 * `weekday` 1 es lunes: ese día va también el resumen semanal.
 */
async function runNotices(date, weekday, send) {
    const { recurring, cards } = await upcoming(date);
    const flows = await Promise.all(['PEN', 'USD'].map((c) => loadCashflow(date, c)));
    const items = dueReminders({ today: date, recurring, cards, flows }).map((r) => ({ key: r.key, text: reminderText(r) }));
    if (weekday === 1) items.unshift({ key: `week:${date}`, text: await digest(date) });
    const sent = [];
    for (const item of items) {
        try {
            await Notice.create({ _id: item.key });
        } catch (error) {
            if (error.code === 11000) continue;
            throw error;
        }
        try {
            await send(item.text);
        } catch (error) {
            // Si no salió, se reintenta en la próxima ejecución.
            await Notice.deleteOne({ _id: item.key });
            throw error;
        }
        sent.push(item.key);
    }
    return sent;
}

module.exports = { loadCards, loadCashflow, loadNetWorth, openShared, digest, runNotices, upcoming };
