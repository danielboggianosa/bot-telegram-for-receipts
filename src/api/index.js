const path = require('path');
const fs = require('fs');
const os = require('os');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { timingSafeEqual, createHash } = require('crypto');
const express = require('express');
const { Account, Category, Transaction, Budget, Receipt, AiUsage, Recurring, PayPeriod } = require('../models');
const { periodRoutes } = require('./periods');
const { loadViews } = require('../services/periods');
const { recurringReport, periodRecurring } = require('../domain/recurring');
const { sumUsage, usageReport } = require('../domain/usage');
const { readImage } = require('../services/storage');
const { writeBackup } = require('../services/backup');
const { restoreBackup, previewBackup, BackupError } = require('../services/restore');
const { uploadImage } = require('../services/storage');
const { accountBalances, accountStatement, creditStatus, budgetProgress, analyze } = require('../domain/finance');
const { CURRENCIES } = require('../domain/money');
const { isMonth, isDate, today, addMonths } = require('../domain/dates');
const { periodsOverlap, countdown } = require('../domain/cycle');
const { ValidationError, check } = require('../domain/validation');
const { createTransaction, updateTransaction, FIELDS } = require('../services/transactions');
const { importExistingReceipts } = require('../services/receipts');

const hash = (value) => createHash('sha256').update(value).digest();
const pick = (body, fields) => Object.fromEntries(Object.entries(body || {}).filter(([k]) => fields.includes(k)));
const found = (res, doc) => (doc ? res.json(doc) : res.status(404).json({ error: 'No encontrado' }));

const MAX_UPLOAD = 500 * 1024 * 1024;

// Guarda el ZIP recibido en un archivo temporal, usa `handler` y siempre lo borra.
async function withUpload(req, handler) {
    check(req.is('application/zip'), 'Envía un archivo .zip');
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'import-'));
    const file = path.join(folder, 'respaldo.zip');
    let size = 0;
    const limit = new Transform({
        transform(chunk, encoding, done) {
            size += chunk.length;
            done(size > MAX_UPLOAD ? new BackupError('El archivo supera los 500 MB') : null, chunk);
        },
    });
    try {
        await pipeline(req, limit, fs.createWriteStream(file));
        return await handler(file);
    } finally {
        await fs.promises.rm(folder, { recursive: true, force: true });
    }
}

// Copia de los datos (sin imágenes) previa a un reemplazo.
async function saveSafetyCopy(directory) {
    await fs.promises.mkdir(directory, { recursive: true });
    const name = `antes-de-importar-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;
    await writeBackup(fs.createWriteStream(path.join(directory, name), { mode: 0o600 }), { readImage: null });
    return name;
}

function createApp({ panelToken, timezone, backupDir = 'backups' }) {
    let importing = false;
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
    const accountFields = ['name', 'kind', 'currency', 'initialBalance', 'creditLimit', 'last4', 'paymentMethods', 'archived'];
    const checkAmounts = (data, kind) => {
        check(data.initialBalance === undefined || Number.isSafeInteger(data.initialBalance), 'Saldo inicial no válido');
        if (data.creditLimit === undefined || data.creditLimit === null) return;
        check(kind === 'card', 'Solo las tarjetas de crédito tienen línea de crédito');
        check(Number.isSafeInteger(data.creditLimit) && data.creditLimit > 0, 'La línea de crédito debe ser mayor que cero');
    };

    api.get('/accounts', async (req, res) => {
        const [accounts, transactions] = await Promise.all([
            Account.find().sort('name').lean(), Transaction.find({ status: 'confirmed' }).lean(),
        ]);
        const balances = accountBalances(accounts, transactions);
        res.json(accounts.map((a) => {
            const balance = balances.get(String(a._id));
            return { ...a, balance, credit: creditStatus(a, balance) };
        }));
    });
    api.post('/accounts', async (req, res) => {
        const data = pick(req.body, accountFields);
        checkAmounts(data, data.kind);
        res.status(201).json(await Account.create(data));
    });
    api.patch('/accounts/:id', async (req, res) => {
        // La moneda y el tipo son fijos: cambiarlos alteraría el significado del historial.
        const data = pick(req.body, accountFields.filter((f) => !['currency', 'kind'].includes(f)));
        const current = await Account.findById(req.params.id).lean();
        if (!current) return found(res, null);
        checkAmounts(data, current.kind);
        found(res, await Account.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true }));
    });

    // Registra la diferencia entre el saldo calculado y el saldo real.
    api.post('/accounts/:id/adjust', async (req, res) => {
        const target = req.body?.balance;
        check(Number.isSafeInteger(target), 'Saldo no válido');
        const account = await Account.findById(req.params.id).lean();
        if (!account) return found(res, null);
        const transactions = await Transaction.find({
            status: 'confirmed', $or: [{ accountId: account._id }, { toAccountId: account._id }],
        }).lean();
        const difference = target - accountBalances([account], transactions).get(String(account._id));
        if (difference !== 0) {
            await createTransaction({
                type: 'adjustment', date: today(timezone), amount: difference, currency: account.currency,
                accountId: account._id, note: 'Ajuste de saldo',
            });
        }
        res.json({ difference });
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
        const used = await Transaction.exists({
            $or: [{ categoryId: req.params.id }, { 'splits.categoryId': req.params.id }],
        })
            || await Budget.exists({ categoryId: req.params.id })
            || await Recurring.exists({ categoryId: req.params.id })
            || await PayPeriod.exists({ 'budgets.categoryId': req.params.id });
        check(!used, 'La categoría tiene movimientos, presupuestos o recurrentes');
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
        res.status(201).json(await createTransaction({
            ...pick(req.body, FIELDS), makeRecurring: req.body?.makeRecurring === true,
        })));
    api.patch('/transactions/:id', async (req, res) => found(res, await updateTransaction(req.params.id, req.body || {})));
    api.delete('/transactions/:id', async (req, res) => found(res, await Transaction.findByIdAndDelete(req.params.id)));

    // Las escrituras van en fila para que dos peticiones no creen periodos cruzados.
    let budgetQueue = Promise.resolve();
    const inTurn = (task) => {
        const result = budgetQueue.then(task);
        budgetQueue = result.catch(() => {});
        return result;
    };
    periodRoutes(api, { timezone, inTurn });
    // Periodo de sueldo pedido con ?period=, o null si se consulta por mes.
    const periodOf = async (req) => {
        if (!req.query.period) return null;
        const views = await loadViews(today(timezone));
        const index = views.findIndex((v) => v.id === req.query.period);
        check(index >= 0, 'El periodo no existe');
        return { view: views[index], upTo: views.slice(0, index + 1) };
    };

    // Presupuestos
    api.get('/budgets', async (req, res) => {
        const month = monthOf(req);
        const now = today(timezone);
        // Un ciclo puede empezar el mes anterior o terminar el siguiente.
        const range = { $gte: `${addMonths(month, -1)}-01`, $lte: `${addMonths(month, 1)}-31` };
        const [budgets, transactions, plans] = await Promise.all([
            Budget.find().lean(), Transaction.find({ date: range }).lean(), Recurring.find().lean(),
        ]);
        res.json(budgetProgress(budgets, transactions, month, plans, now)
            .map((line) => (line.cycle ? { ...line, cycle: { ...line.cycle, ...countdown(line.cycle, now) } } : line)));
    });
    const checkBudget = async (body) => {
        const { categoryId, currency, amount } = body || {};
        const startDate = body?.startDate || null;
        const endDate = body?.endDate || null;
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        check(Number.isSafeInteger(amount) && amount > 0, 'El monto debe ser mayor que cero');
        check(!startDate || isDate(startDate), 'Fecha de inicio no válida');
        check(!endDate || isDate(endDate), 'Fecha de fin no válida');
        check(!startDate || !endDate || startDate <= endDate, 'La fecha de fin no puede ser anterior a la de inicio');
        check(await Category.exists({ _id: String(categoryId), kind: 'expense' }), 'Elige una categoría de gasto');
        return { categoryId: String(categoryId), currency, amount, startDate, endDate };
    };
    // Una categoría y moneda no pueden tener dos presupuestos vigentes el mismo día.
    const findOverlap = async (data, exceptId) => {
        const others = await Budget.find({ categoryId: data.categoryId, currency: data.currency }).lean();
        return others.find((b) => String(b._id) !== exceptId && periodsOverlap(b, data));
    };
    const overlapMessage = (b) => `Ya hay un presupuesto para esa categoría y moneda en esas fechas (${
        b.startDate || 'sin inicio'} a ${b.endDate || 'sin fin'}). Ajusta sus fechas primero.`;
    api.get('/budgets/all', async (req, res) => res.json(await Budget.find().sort({ startDate: 1 }).lean()));
    api.post('/budgets', async (req, res) => inTurn(async () => {
        const data = await checkBudget(req.body);
        const overlap = await findOverlap(data);
        if (overlap) return res.status(409).json({ error: overlapMessage(overlap) });
        return res.status(201).json(await Budget.create(data));
    }));
    api.patch('/budgets/:id', async (req, res) => inTurn(async () => {
        const data = await checkBudget(req.body);
        const overlap = await findOverlap(data, req.params.id);
        if (overlap) return res.status(409).json({ error: overlapMessage(overlap) });
        return found(res, await Budget.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true }));
    }));
    api.delete('/budgets/:id', async (req, res) => found(res, await Budget.findByIdAndDelete(req.params.id)));

    // Análisis
    api.get('/analytics', async (req, res) => {
        const currency = req.query.currency || 'PEN';
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        const period = await periodOf(req);
        const windows = period?.upTo.slice(-6).map((v) => ({ key: v.start, start: v.start, end: v.countEnd, until: v.end }));
        const month = period ? period.view.end.slice(0, 7) : monthOf(req);
        res.json(analyze(await Transaction.find({ status: 'confirmed', currency }).lean(), month, currency, windows));
    });

    // Recibos
    api.get('/receipts/:id', async (req, res) => {
        const receipt = await Receipt.findOne({ id: String(req.params.id) }, { chat: 0 }).lean();
        if (!receipt) return found(res, null);
        const calls = await AiUsage.find({ receiptId: receipt.id }).lean();
        res.json({
            id: receipt.id,
            merchant: receipt.store?.name || '',
            number: receipt.invoice?.number || '',
            text: receipt.data_in_text || '',
            hasImage: Boolean(receipt.image_key),
            usage: calls.length ? sumUsage(calls) : null,
        });
    });
    // La imagen pasa por el servidor: el bucket sigue privado y se exige la clave del panel.
    api.get('/receipts/:id/image', async (req, res) => {
        const receipt = await Receipt.findOne({ id: String(req.params.id) }, { image_key: 1 }).lean();
        if (!receipt?.image_key) return res.status(404).json({ error: 'Este recibo no tiene imagen' });
        let image;
        try {
            image = await readImage(receipt.image_key);
        } catch (error) {
            console.error('No se pudo leer la imagen de S3:', error.name);
            const reason = error.name === 'AccessDenied' ? 'falta el permiso s3:GetObject' : error.name;
            return res.status(502).json({ error: `No se pudo obtener la imagen de S3 (${reason})` });
        }
        res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        res.send(image);
    });

    // Exportación
    api.get('/export', async (req, res) => {
        const withImages = req.query.images !== '0';
        const suffix = withImages ? 'completo' : 'sin-imagenes';
        res.set({
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename="mis-finanzas-${today(timezone)}-${suffix}.zip"`,
            'Cache-Control': 'private, no-store',
        });
        try {
            await writeBackup(res, { readImage: withImages ? readImage : null });
        } catch (error) {
            console.error('Falló la exportación:', error.message);
            // Si ya se envió parte del ZIP, se corta la conexión para que no parezca completo.
            if (res.headersSent) return res.destroy();
            res.removeHeader('Content-Disposition');
            res.status(500).json({ error: 'No se pudo generar la exportación' });
        }
    });
    api.get('/export/summary', async (req, res) => {
        const [accounts, transactions, categories, budgets, receipts, images] = await Promise.all([
            Account.countDocuments(), Transaction.countDocuments(), Category.countDocuments(), Budget.countDocuments(),
            Receipt.countDocuments(), Receipt.countDocuments({ image_key: { $nin: [null, ''] } }),
        ]);
        res.json({ accounts, transactions, categories, budgets, receipts, images });
    });

    // Recurrentes
    const recurringData = async (body) => {
        const data = pick(body, ['name', 'amount', 'currency', 'categoryId', 'accountId', 'day', 'startMonth', 'endMonth']);
        check(typeof data.name === 'string' && data.name.trim(), 'Escribe un nombre');
        check(Number.isSafeInteger(data.amount) && data.amount > 0, 'El monto debe ser mayor que cero');
        check(CURRENCIES.includes(data.currency), 'Moneda no válida');
        check(Number.isInteger(data.day) && data.day >= 1 && data.day <= 31, 'El día debe estar entre 1 y 31');
        check(isMonth(data.startMonth), 'Mes de inicio no válido');
        check(!data.endMonth || (isMonth(data.endMonth) && data.endMonth >= data.startMonth), 'El último mes no puede ser anterior al inicio');
        check(!data.categoryId || await Category.exists({ _id: String(data.categoryId), kind: 'expense' }), 'Elige una categoría de gasto');
        check(!data.accountId || await Account.exists({ _id: String(data.accountId), currency: data.currency }),
            'La cuenta no existe o usa otra moneda');
        return { ...data, categoryId: data.categoryId || null, accountId: data.accountId || null, endMonth: data.endMonth || null };
    };

    api.get('/recurring', async (req, res) => {
        const period = await periodOf(req);
        const month = period ? period.view.end.slice(0, 7) : monthOf(req);
        const [plans, transactions] = await Promise.all([
            Recurring.find().sort({ day: 1, name: 1 }).lean(), Transaction.find({ recurringId: { $ne: null } }).lean(),
        ]);
        const report = recurringReport(plans, transactions, month);
        // En un periodo de sueldo cambian los cobros y totales; el historial sigue por mes.
        res.json({ plans, ...report, ...(period && periodRecurring(plans, transactions, period.view)) });
    });
    api.post('/recurring', async (req, res) => res.status(201).json(await Recurring.create(await recurringData(req.body))));
    api.patch('/recurring/:id', async (req, res) => {
        const current = await Recurring.findById(req.params.id).lean();
        if (!current) return found(res, null);
        // La moneda es fija: los pagos vinculados ya la usan.
        const data = await recurringData({ ...current, categoryId: current.categoryId && String(current.categoryId),
            accountId: current.accountId && String(current.accountId), ...req.body, currency: current.currency });
        found(res, await Recurring.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true }));
    });
    api.delete('/recurring/:id', async (req, res) => {
        const plan = await Recurring.findByIdAndDelete(req.params.id);
        // Los gastos se conservan; solo dejan de estar vinculados.
        if (plan) await Transaction.updateMany({ recurringId: plan._id }, { recurringId: null });
        found(res, plan);
    });
    const paying = new Set();
    api.post('/recurring/:id/pay', async (req, res) => {
        const plan = await Recurring.findById(req.params.id).lean();
        if (!plan) return found(res, null);
        const date = String(req.body?.date || '');
        check(isDate(date), 'Fecha no válida');
        const lock = `${plan._id}:${date.slice(0, 7)}`;
        // Evita registrar dos veces el mismo mes, también ante un doble clic.
        if (paying.has(lock)) return res.status(409).json({ error: 'Ese pago ya se está registrando' });
        paying.add(lock);
        try {
            if (await Transaction.exists({ recurringId: plan._id, date: { $regex: `^${date.slice(0, 7)}` } })) {
                return res.status(409).json({ error: 'Ese mes ya tiene un pago registrado o por revisar' });
            }
            res.status(201).json(await createTransaction({
                type: 'expense', date, amount: req.body.amount, currency: plan.currency,
                accountId: req.body.accountId || null, categoryId: plan.categoryId, merchant: plan.name, recurringId: plan._id,
            }));
        } finally {
            paying.delete(lock);
        }
    });

    // Importación
    api.post('/import/preview', async (req, res) => res.json(await withUpload(req, previewBackup)));
    api.post('/import', async (req, res) => {
        if (importing) return res.status(409).json({ error: 'Ya hay una importación en curso' });
        importing = true;
        try {
            res.json(await withUpload(req, (file) => restoreBackup(file, {
                replace: req.query.confirm === 'REEMPLAZAR',
                uploadImage: req.query.images === '1' ? uploadImage : undefined,
                beforeReplace: () => saveSafetyCopy(backupDir),
            })));
        } finally {
            importing = false;
        }
    });

    // Consumo de tokens
    api.get('/usage', async (req, res) => {
        const month = monthOf(req);
        const entries = await AiUsage.find().sort({ createdAt: -1 }).lean();
        res.json({
            ...usageReport(entries, month),
            entries: entries.filter((e) => e.date.startsWith(month)),
            unmeasured: await Receipt.countDocuments({ id: { $nin: entries.map((e) => e.receiptId).filter(Boolean) } }),
        });
    });
    api.post('/receipts/import', async (req, res) => res.json(await importExistingReceipts(today(timezone))));

    api.use((req, res) => res.status(404).json({ error: 'No encontrado' }));
    app.use('/api', api);
    app.use(express.static(path.join(__dirname, '../../web/dist')));

    app.use((error, req, res, next) => {
        if (error instanceof ValidationError || error instanceof BackupError || error.name === 'ValidationError' || error.name === 'CastError') {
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
