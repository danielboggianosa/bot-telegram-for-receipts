const path = require('path');
const { timingSafeEqual, createHash } = require('crypto');
const express = require('express');
const { Account, Category, Transaction, Budget, Receipt } = require('../models');
const { accountBalances, accountStatement, budgetProgress, analyze } = require('../domain/finance');
const { CURRENCIES } = require('../domain/money');
const { isMonth, today } = require('../domain/dates');
const { ValidationError, check } = require('../domain/validation');
const { createTransaction, updateTransaction, FIELDS } = require('../services/transactions');
const { importExistingReceipts } = require('../services/receipts');

const hash = (value) => createHash('sha256').update(value).digest();
const pick = (body, fields) => Object.fromEntries(Object.entries(body || {}).filter(([k]) => fields.includes(k)));
const found = (res, doc) => (doc ? res.json(doc) : res.status(404).json({ error: 'No encontrado' }));

function createApp({ panelToken, timezone }) {
    const app = express();
    app.use(express.json({ limit: '100kb' }));

    const api = express.Router();
    api.use((req, res, next) => {
        const token = (req.get('authorization') || '').replace(/^Bearer /, '');
        if (panelToken && timingSafeEqual(hash(token), hash(panelToken))) return next();
        res.status(401).json({ error: 'Clave incorrecta' });
    });

    const monthOf = (req) => {
        const month = req.query.month || today(timezone).slice(0, 7);
        check(isMonth(month), 'Mes no válido');
        return month;
    };

    // Cuentas
    const accountFields = ['name', 'kind', 'currency', 'initialBalance', 'last4', 'paymentMethods', 'archived'];
    const checkBalance = (data) => check(
        data.initialBalance === undefined || Number.isSafeInteger(data.initialBalance), 'Saldo inicial no válido');

    api.get('/accounts', async (req, res) => {
        const [accounts, transactions] = await Promise.all([
            Account.find().sort('name').lean(), Transaction.find({ status: 'confirmed' }).lean(),
        ]);
        const balances = accountBalances(accounts, transactions);
        res.json(accounts.map((a) => ({ ...a, balance: balances.get(String(a._id)) })));
    });
    api.post('/accounts', async (req, res) => {
        const data = pick(req.body, accountFields);
        checkBalance(data);
        res.status(201).json(await Account.create(data));
    });
    api.patch('/accounts/:id', async (req, res) => {
        // La moneda es fija: cambiarla alteraría el historial.
        const data = pick(req.body, accountFields.filter((f) => f !== 'currency'));
        checkBalance(data);
        found(res, await Account.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true }));
    });

    api.get('/accounts/:id/statement', async (req, res) => {
        const month = monthOf(req);
        const account = await Account.findById(req.params.id).lean();
        if (!account) return found(res, null);
        const transactions = await Transaction.find({
            status: 'confirmed', $or: [{ accountId: account._id }, { toAccountId: account._id }],
        }).lean();
        res.json(accountStatement(account, transactions, month));
    });

    // Categorías
    api.get('/categories', async (req, res) => res.json(await Category.find().sort('name')));
    api.post('/categories', async (req, res) =>
        res.status(201).json(await Category.create(pick(req.body, ['name', 'kind']))));
    api.patch('/categories/:id', async (req, res) => found(res, await Category.findByIdAndUpdate(
        req.params.id, pick(req.body, ['name']), { returnDocument: 'after', runValidators: true })));
    api.delete('/categories/:id', async (req, res) => {
        const used = await Transaction.exists({ categoryId: req.params.id })
            || await Budget.exists({ categoryId: req.params.id });
        check(!used, 'La categoría tiene movimientos o presupuestos');
        found(res, await Category.findByIdAndDelete(req.params.id));
    });

    // Movimientos
    api.get('/transactions', async (req, res) => {
        const filter = req.query.status === 'pending'
            ? { status: 'pending' }
            : { date: { $regex: `^${monthOf(req)}` } };
        res.json(await Transaction.find(filter).sort({ date: -1, createdAt: -1 }).lean());
    });
    api.post('/transactions', async (req, res) =>
        res.status(201).json(await createTransaction(pick(req.body, FIELDS))));
    api.patch('/transactions/:id', async (req, res) => found(res, await updateTransaction(req.params.id, req.body || {})));
    api.delete('/transactions/:id', async (req, res) => found(res, await Transaction.findByIdAndDelete(req.params.id)));

    // Presupuestos
    api.get('/budgets', async (req, res) => {
        const month = monthOf(req);
        const [budgets, transactions] = await Promise.all([
            Budget.find().lean(), Transaction.find({ date: { $regex: `^${month}` } }).lean(),
        ]);
        res.json(budgetProgress(budgets, transactions, month));
    });
    api.put('/budgets', async (req, res) => {
        const { categoryId, currency, amount } = req.body || {};
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        check(Number.isSafeInteger(amount) && amount > 0, 'El monto debe ser mayor que cero');
        check(await Category.exists({ _id: String(categoryId), kind: 'expense' }), 'Elige una categoría de gasto');
        res.json(await Budget.findOneAndUpdate(
            { categoryId: String(categoryId), currency }, { amount }, { upsert: true, returnDocument: 'after' }));
    });
    api.delete('/budgets/:id', async (req, res) => found(res, await Budget.findByIdAndDelete(req.params.id)));

    // Análisis
    api.get('/analytics', async (req, res) => {
        const currency = req.query.currency || 'PEN';
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        res.json(analyze(await Transaction.find({ status: 'confirmed', currency }).lean(), monthOf(req), currency));
    });

    // Recibos
    api.get('/receipts/:id', async (req, res) =>
        found(res, await Receipt.findOne({ id: String(req.params.id) }, { chat: 0 })));
    api.post('/receipts/import', async (req, res) => res.json(await importExistingReceipts(today(timezone))));

    api.use((req, res) => res.status(404).json({ error: 'No encontrado' }));
    app.use('/api', api);
    app.use(express.static(path.join(__dirname, '../../web/dist')));

    app.use((error, req, res, next) => {
        if (error instanceof ValidationError || error.name === 'ValidationError' || error.name === 'CastError') {
            return res.status(400).json({ error: error.message });
        }
        if (error.code === 11000) return res.status(409).json({ error: 'Ya existe un registro igual' });
        if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON no válido' });
        console.error(error);
        res.status(500).json({ error: 'Error interno' });
    });

    return app;
}

module.exports = { createApp };
