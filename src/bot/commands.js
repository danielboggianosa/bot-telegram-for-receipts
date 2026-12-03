const { Account, Transaction, Recurring, Budget, Category } = require('../models');
const { accountBalances, creditStatus, periodProgress, budgetProgress } = require('../domain/finance');
const { periodRecurring, recurringReport, isActiveIn } = require('../domain/recurring');
const { findPeriod } = require('../domain/period');
const { daysBetween, dayOfMonth } = require('../domain/cycle');
const { formatMoney } = require('../domain/money');
const { parseText, matchByName } = require('../domain/caption');
const { today, addMonths } = require('../domain/dates');
const { config } = require('../config');
const { loadViews } = require('../services/periods');
const { createTransaction } = require('../services/transactions');
const { button, grid, lookups, shortLine, dayMonth, LEVEL } = require('./views');
const { showRegistered, askAccount } = require('./flows');
const { COMMANDS } = require('./menu');

const now = () => today(config.timezone);
const sum = (list, field) => list.reduce((total, item) => total + item[field], 0);
const currenciesOf = (items) => [...new Set(items.map((i) => i.currency))].sort();


const HELP = `Puedes:
• Enviar la foto de un comprobante. Si escribes algo junto a la foto (categoría, cuenta, monto o fecha), uso eso antes que lo que lea en la imagen.
• Escribir un gasto sin foto: «25 taxi», «35.50 almuerzo restaurantes BCP», «20+15.5 mercado ayer».
• Corregir cada gasto con los botones que aparecen debajo.

Comandos:
${COMMANDS.map(([name, text]) => `/${name} — ${text}`).join('\n')}

Ejemplos: «/presupuesto alimentación», «/pague movistar», «/pague luz 120.50».`;

// Periodo de sueldo vigente o, si no se usan, el mes en curso.
async function currentLines(date) {
    const view = findPeriod(await loadViews(date), date);
    const plans = await Recurring.find().lean();
    if (view) {
        const transactions = await Transaction.find({ date: { $gte: `${view.start.slice(0, 7)}-01` } }).lean();
        return { view, window: { start: view.start, end: view.countEnd }, plans, transactions, lines: periodProgress(view, transactions, plans) };
    }
    const month = date.slice(0, 7);
    const [transactions, budgets] = await Promise.all([
        Transaction.find({ date: { $gte: `${addMonths(month, -1)}-01`, $lte: `${addMonths(month, 1)}-31` } }).lean(),
        Budget.find().lean(),
    ]);
    return {
        view: null, month, window: { start: `${month}-01`, end: dayOfMonth(month, 31) }, plans, transactions,
        lines: budgetProgress(budgets, transactions, month, plans, date),
    };
}

async function balance(ctx) {
    const [accounts, transactions] = await Promise.all([
        Account.find({ archived: false }).sort('name').lean(), Transaction.find({ status: 'confirmed' }).lean(),
    ]);
    if (!accounts.length) return ctx.reply('Aún no tienes cuentas. Créalas en el panel.');
    const balances = accountBalances(accounts, transactions);
    const lines = accounts.map((a) => {
        const amount = balances.get(String(a._id));
        const credit = creditStatus(a, amount);
        if (credit) {
            return `${LEVEL[credit.level]} ${a.name}: debes ${formatMoney(credit.used, a.currency)} · disponible ${formatMoney(credit.available, a.currency)}`;
        }
        return `${amount < 0 ? '🔻' : '•'} ${a.name}: ${formatMoney(amount, a.currency)}`;
    });
    // Las tarjetas de crédito no suman: su saldo es deuda.
    const own = accounts.filter((a) => a.kind !== 'card');
    const totals = currenciesOf(own).map((c) => `${c}: ${formatMoney(sum(own.filter((a) => a.currency === c)
        .map((a) => ({ amount: balances.get(String(a._id)) })), 'amount'), c)}`);
    return ctx.reply(`💰 Saldos\n${lines.join('\n')}${totals.length ? `\n\nTotal sin tarjetas de crédito\n${totals.join('\n')}` : ''}`);
}

function payday(view, date) {
    const { phase, daysLeft } = view.countdown;
    if (phase === 'current') return `💵 Faltan ${daysLeft} día${daysLeft === 1 ? '' : 's'} para el pago (${dayMonth(view.expected)})`;
    if (phase === 'due') return '💵 Hoy es día de pago. Regístralo en el panel cuando llegue.';
    return `💵 El pago esperado el ${dayMonth(view.expected)} lleva ${daysLeft} día${daysLeft === 1 ? '' : 's'} de retraso (hoy ${dayMonth(date)})`;
}

async function period(ctx) {
    const date = now();
    const { view, month, window, lines, transactions } = await currentLines(date);
    const header = view
        ? `📅 Periodo del ${dayMonth(view.start)} al ${dayMonth(view.end)} (día ${daysBetween(view.start, date) + 1} de ${view.days})\n${payday(view, date)}`
        : `📅 Mes ${month} (no usas periodos por sueldo)`;

    const expenses = transactions.filter((t) => t.type === 'expense' && t.status === 'confirmed'
        && t.date >= window.start && t.date <= window.end);
    const blocks = currenciesOf([...lines, ...expenses]).map((currency) => {
        const own = lines.filter((l) => l.currency === currency);
        const projected = sum(own, 'limit');
        const spent = sum(own, 'spent');
        const outside = Math.max(0, sum(expenses.filter((t) => t.currency === currency), 'amount') - spent);
        const rows = [`${currency}`];
        if (own.length) {
            rows.push(`Proyectado: ${formatMoney(projected, currency)}`, `Gastado: ${formatMoney(spent, currency)}`,
                `${projected - spent < 0 ? '🚨 Excedido' : 'Disponible'}: ${formatMoney(Math.abs(projected - spent), currency)}`);
        }
        if (outside) rows.push(`Fuera de presupuesto: ${formatMoney(outside, currency)}`);
        return rows.join('\n');
    });

    const names = await lookups();
    const alerts = lines.filter((l) => l.level !== 'ok').map((l) => `${LEVEL[l.level]} ${names.category.get(l.categoryId) || 'Sin categoría'}: `
        + `${formatMoney(l.spent, l.currency)} de ${formatMoney(l.limit, l.currency)}`);
    const body = blocks.length ? blocks.join('\n\n') : 'Sin presupuestos ni gastos todavía.';
    return ctx.reply(`${header}\n\n${body}${alerts.length ? `\n\n${alerts.join('\n')}` : ''}\n\nDetalle por categoría: /presupuesto`);
}

async function budget(ctx) {
    const query = ctx.payload?.trim() || '';
    const { lines } = await currentLines(now());
    const names = await lookups();
    let shown = lines;
    if (query) {
        const categories = matchByName(await Category.find({ kind: 'expense' }).lean(), query).map((c) => String(c._id));
        shown = lines.filter((l) => categories.includes(l.categoryId));
        if (!categories.length) return ctx.reply(`No encontré la categoría «${query}».`);
        if (!shown.length) return ctx.reply(`«${query}» no tiene presupuesto ni recurrentes en este periodo.`);
    }
    if (!shown.length) return ctx.reply('No tienes presupuestos en este periodo. Créalos en el panel.');
    const rows = shown.sort((a, b) => (b.spent / b.limit) - (a.spent / a.limit)).map((l) => {
        const name = names.category.get(l.categoryId) || 'Sin categoría';
        const rest = l.remaining >= 0 ? `queda ${formatMoney(l.remaining, l.currency)}` : `excedido en ${formatMoney(-l.remaining, l.currency)}`;
        const recurring = l.recurring ? `\n   incluye recurrentes: ${l.recurringNames.join(', ')} (${formatMoney(l.recurring, l.currency)})` : '';
        return `${LEVEL[l.level]} ${name}: ${formatMoney(l.spent, l.currency)} de ${formatMoney(l.limit, l.currency)} · ${rest}${recurring}`;
    });
    return ctx.reply(`📊 Presupuestos\n${rows.join('\n')}`);
}

async function latest(ctx) {
    const list = await Transaction.find().sort({ date: -1, createdAt: -1 }).limit(5).lean();
    if (!list.length) return ctx.reply('Aún no hay movimientos.');
    const names = await lookups();
    const rows = list.map((t, i) => `${i + 1}. ${shortLine(t, names)}${t.status === 'pending' ? ' ⏳' : ''}`);
    return ctx.reply(`🧾 Últimos movimientos\n${rows.join('\n')}\n\nToca un número para ver o corregir.`,
        grid(list.map((t, i) => button(String(i + 1), 'ed', t._id)), 5));
}

// Recurrentes que aún no se pagan en el periodo (o mes) actual.
function unpaidRecurring({ view, month, plans, transactions }) {
    const byId = new Map(plans.map((p) => [String(p._id), p]));
    const items = view
        ? periodRecurring(plans, transactions, view).items.filter((i) => i.status !== 'paid' && !i.paidBefore)
        : recurringReport(plans, transactions, month).items.filter((i) => i.active && i.status !== 'paid')
            .map((i) => ({ ...i, due: dayOfMonth(month, byId.get(i.id).day || 1) }));
    return items.map((i) => ({ ...i, plan: byId.get(i.id) }));
}

async function pending(ctx) {
    const date = now();
    const [reviews, state, names] = await Promise.all([
        Transaction.find({ status: 'pending' }).sort({ date: -1 }).limit(10).lean(), currentLines(date), lookups(),
    ]);
    const unpaid = unpaidRecurring(state);
    if (!reviews.length && !unpaid.length) return ctx.reply('🎉 No tienes nada pendiente.');

    const parts = [];
    const buttons = [];
    if (reviews.length) {
        parts.push(`⏳ Por revisar\n${reviews.map((t, i) => `${i + 1}. ${shortLine(t, names)}`).join('\n')}`);
        buttons.push(...reviews.map((t, i) => button(`Revisar ${i + 1}`, 'rev', t._id)));
    }
    if (unpaid.length) {
        const rows = unpaid.map((i) => `• ${i.plan.name}: ${formatMoney(i.plan.amount, i.plan.currency)} · vence ${dayMonth(i.due)}`
            + `${i.due < date ? ' ⚠️ vencido' : ''}${i.status === 'review' ? ' (pago por revisar)' : ''}`);
        parts.push(`🔁 Recurrentes sin pagar\n${rows.join('\n')}`);
        buttons.push(...unpaid.filter((i) => i.status === 'due').map((i) => button(`Pagué ${i.plan.name}`, 'pay', i.plan._id)));
    }
    return ctx.reply(parts.join('\n\n'), grid(buttons));
}

// Registra el pago de un recurrente hoy. Si ya tiene un pago este mes, pide confirmación.
async function registerPayment(ctx, plan, { amount = null, force = false } = {}) {
    const date = now();
    const paid = await Transaction.exists({ recurringId: plan._id, status: 'confirmed', date: { $regex: `^${date.slice(0, 7)}` } });
    if (paid && !force) {
        return ctx.reply(`Ya registraste un pago de ${plan.name} este mes. ¿Registrar otro?`,
            grid([button('Sí, otro pago', 'payok', plan._id)]));
    }
    const transaction = await createTransaction({
        type: 'expense', date, amount: amount || plan.amount, currency: plan.currency, accountId: plan.accountId || null,
        categoryId: plan.categoryId || null, recurringId: plan._id, merchant: plan.name, createdBy: ctx.from.id,
    });
    await showRegistered(ctx, transaction, { title: '✅ Pago registrado' });
    if (!transaction.accountId) await askAccount(ctx, transaction);
    return transaction;
}

async function paid(ctx) {
    const parsed = parseText(ctx.payload || '', { today: now() });
    const month = now().slice(0, 7);
    const active = (await Recurring.find().sort('name').lean()).filter((p) => isActiveIn(p, month));
    if (!active.length) return ctx.reply('No tienes recurrentes activos. Créalos en el panel.');
    const query = parsed.description;
    const matches = query ? matchByName(active, query) : [];
    if (matches.length === 1) return registerPayment(ctx, matches[0], { amount: parsed.amount });
    const list = matches.length ? matches : active;
    const intro = query && !matches.length ? `No encontré «${query}». ` : '';
    return ctx.reply(`${intro}¿Cuál pagaste?`, grid(list.map((p) => button(p.name, 'pay', p._id))));
}

function registerCommands(bot, wrap) {
    bot.command('saldo', wrap(balance));
    bot.command('periodo', wrap(period));
    bot.command('presupuesto', wrap(budget));
    bot.command('ultimos', wrap(latest));
    bot.command('pendientes', wrap(pending));
    bot.command('pague', wrap(paid));
    bot.command('ayuda', wrap((ctx) => ctx.reply(HELP)));
}

module.exports = { registerCommands, registerPayment, COMMANDS, HELP };
