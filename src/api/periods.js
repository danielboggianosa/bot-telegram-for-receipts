const { PayPeriod, Account, Category, Transaction, Recurring, Budget } = require('../models');
const { periodProgress } = require('../domain/finance');
const { startError, seedBudgets, carryBudgets, periodViews } = require('../domain/period');
const { CURRENCIES } = require('../domain/money');
const { isDate, today } = require('../domain/dates');
const { check } = require('../domain/validation');
const { createTransaction } = require('../services/transactions');
const { loadViews } = require('../services/periods');

const found = (res, doc) => (doc ? res.json(doc) : res.status(404).json({ error: 'No encontrado' }));
const conflict = (res, error) => res.status(409).json({ error });
// En la lista no hacen falta los presupuestos de cada periodo.
const summary = ({ budgets, createdAt, updatedAt, __v, _id, ...view }) => view;

const checkPayDay = (payDay) => check(Number.isInteger(payDay) && payDay >= 1 && payDay <= 31,
    'El día habitual de pago debe estar entre 1 y 31');

function periodRoutes(api, { timezone, inTurn }) {
    const now = () => today(timezone);

    api.get('/periods', async (req, res) => res.json((await loadViews(now())).map(summary)));

    // «Ya me pagaron»: abre un periodo en la fecha del pago, lo que cierra el anterior la víspera.
    api.post('/periods', async (req, res) => inTurn(async () => {
        const { start, payDay, salary } = req.body || {};
        check(isDate(start), 'Fecha de pago no válida');
        checkPayDay(payDay);
        const periods = await PayPeriod.find().sort({ start: 1 }).lean();
        const problem = startError(periods, start, now());
        check(!problem, problem);

        let income = null;
        if (salary?.amount !== undefined && salary.amount !== null) {
            check(Number.isSafeInteger(salary.amount) && salary.amount > 0, 'El sueldo debe ser mayor que cero');
            const accountId = salary.accountId ? String(salary.accountId) : null;
            const account = accountId ? await Account.findById(accountId).lean() : null;
            check(!accountId || account, 'La cuenta no existe');
            const currency = account?.currency || 'PEN';
            const repeated = await Transaction.exists({ type: 'income', date: start, amount: salary.amount, currency, accountId });
            if (repeated) return conflict(res, 'Ya hay un ingreso igual ese día. Deja el sueldo vacío para no duplicarlo.');
            const category = await Category.findOne({ name: 'Sueldo', kind: 'income' }).lean();
            income = {
                type: 'income', date: start, amount: salary.amount, currency, accountId,
                categoryId: category ? String(category._id) : null, merchant: 'Sueldo',
            };
        }

        let budgets;
        if (periods.length) {
            budgets = carryBudgets(periods.at(-1).budgets);
        } else {
            const [view] = periodViews([{ start, payDay, budgets: [] }], now());
            budgets = seedBudgets(await Budget.find().lean(), view);
        }
        const period = await PayPeriod.create({ start, payDay, budgets });
        if (income) {
            try {
                await createTransaction(income);
            } catch (error) {
                await period.deleteOne();
                throw error;
            }
        }
        return res.status(201).json({ id: String(period._id), budgets: budgets.length });
    }));

    // Corrige la fecha de un pago o el día habitual. No mueve el ingreso registrado.
    api.patch('/periods/:id', async (req, res) => inTurn(async () => {
        const periods = await PayPeriod.find().lean();
        const current = periods.find((p) => String(p._id) === req.params.id);
        if (!current) return found(res, null);
        const start = req.body?.start ?? current.start;
        const payDay = req.body?.payDay ?? current.payDay;
        check(isDate(start), 'Fecha de pago no válida');
        checkPayDay(payDay);
        const problem = startError(periods, start, now(), req.params.id);
        check(!problem, problem);
        await PayPeriod.updateOne({ _id: current._id }, { start, payDay });
        return res.json({ id: req.params.id });
    }));

    // Solo se puede deshacer el último. Sin ninguno, vuelven los presupuestos por fechas.
    api.delete('/periods/:id', async (req, res) => inTurn(async () => {
        const last = await PayPeriod.findOne().sort({ start: -1 }).lean();
        const target = await PayPeriod.findById(req.params.id).lean();
        if (!target) return found(res, null);
        check(String(last._id) === String(target._id), 'Solo puedes deshacer el periodo más reciente');
        await PayPeriod.deleteOne({ _id: target._id });
        return res.json({ id: req.params.id });
    }));

    api.get('/periods/:id/progress', async (req, res) => {
        const view = (await loadViews(now())).find((v) => v.id === req.params.id);
        if (!view) return found(res, null);
        const [transactions, plans] = await Promise.all([
            // Incluye el mes en que empieza, para reconocer lo pagado antes del cobro.
            Transaction.find({ date: { $gte: `${view.start.slice(0, 7)}-01` } }).lean(), Recurring.find().lean(),
        ]);
        return res.json({ period: summary(view), lines: periodProgress(view, transactions, plans) });
    });

    // Una línea de presupuesto con los movimientos que la componen.
    api.get('/periods/:id/movements', async (req, res) => {
        const view = (await loadViews(now())).find((v) => v.id === req.params.id);
        if (!view) return found(res, null);
        const [transactions, plans] = await Promise.all([
            Transaction.find({ date: { $gte: `${view.start.slice(0, 7)}-01` } }).lean(), Recurring.find().lean(),
        ]);
        const line = periodProgress(view, transactions, plans, true)
            .find((l) => String(l.categoryId || '') === String(req.query.category || '') && l.currency === req.query.currency);
        return found(res, line && { line, window: { start: view.start, end: view.end } });
    });

    // Presupuestos de un periodo. Los periodos siguientes copian los del anterior al crearse.
    const budgetData = async (body) => {
        const { categoryId, currency, amount } = body || {};
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        check(Number.isSafeInteger(amount) && amount > 0, 'El monto debe ser mayor que cero');
        check(await Category.exists({ _id: String(categoryId), kind: 'expense' }), 'Elige una categoría de gasto');
        return { categoryId: String(categoryId), currency, amount, once: body.once === true };
    };
    const repeats = (period, data, exceptId) => period.budgets.some((b) => String(b._id) !== exceptId
        && String(b.categoryId) === data.categoryId && b.currency === data.currency);
    const REPEATED = 'Este periodo ya tiene un presupuesto para esa categoría y moneda';

    api.post('/periods/:id/budgets', async (req, res) => inTurn(async () => {
        const data = await budgetData(req.body);
        const period = await PayPeriod.findById(req.params.id);
        if (!period) return found(res, null);
        if (repeats(period, data)) return conflict(res, REPEATED);
        period.budgets.push(data);
        await period.save();
        return res.status(201).json(period.budgets.at(-1));
    }));
    api.patch('/periods/:id/budgets/:budgetId', async (req, res) => inTurn(async () => {
        const data = await budgetData(req.body);
        const period = await PayPeriod.findById(req.params.id);
        const budget = period?.budgets.id(req.params.budgetId);
        if (!budget) return found(res, null);
        if (repeats(period, data, req.params.budgetId)) return conflict(res, REPEATED);
        budget.set(data);
        await period.save();
        return res.json(budget);
    }));
    api.delete('/periods/:id/budgets/:budgetId', async (req, res) => inTurn(async () => {
        const period = await PayPeriod.findById(req.params.id);
        const budget = period?.budgets.id(req.params.budgetId);
        if (!budget) return found(res, null);
        budget.deleteOne();
        await period.save();
        return res.json({ id: req.params.budgetId });
    }));
}

module.exports = { periodRoutes };
