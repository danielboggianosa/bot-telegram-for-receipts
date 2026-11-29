const path = require('path');
const fs = require('fs');
const os = require('os');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { timingSafeEqual, createHash } = require('crypto');
const express = require('express');
const { Account, Category, Transaction, Budget, Receipt, AiUsage } = require('../models');
const { sumUsage, usageReport } = require('../domain/usage');
const { readImage } = require('../services/storage');
const { writeBackup } = require('../services/backup');
const { restoreBackup, previewBackup, BackupError } = require('../services/restore');
const { uploadImage } = require('../services/storage');
const { accountBalances, accountStatement, creditStatus, budgetProgress, analyze } = require('../domain/finance');
const { CURRENCIES } = require('../domain/money');
const { isMonth, today } = require('../domain/dates');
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
    const checkBudget = async (body) => {
        const { categoryId, currency, amount } = body || {};
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        check(Number.isSafeInteger(amount) && amount > 0, 'El monto debe ser mayor que cero');
        check(await Category.exists({ _id: String(categoryId), kind: 'expense' }), 'Elige una categoría de gasto');
        return { categoryId: String(categoryId), currency, amount };
    };
    api.patch('/budgets/:id', async (req, res) => {
        const data = await checkBudget(req.body);
        // Editar nunca pisa otro presupuesto de la misma categoría y moneda.
        const duplicate = await Budget.exists({ _id: { $ne: req.params.id }, categoryId: data.categoryId, currency: data.currency });
        if (duplicate) return res.status(409).json({ error: 'Ya hay un presupuesto para esa categoría en esa moneda' });
        found(res, await Budget.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true }));
    });
    api.put('/budgets', async (req, res) => {
        const { categoryId, currency, amount } = await checkBudget(req.body);
        res.json(await Budget.findOneAndUpdate(
            { categoryId, currency }, { amount }, { upsert: true, returnDocument: 'after' }));
    });
    api.delete('/budgets/:id', async (req, res) => found(res, await Budget.findByIdAndDelete(req.params.id)));

    // Análisis
    api.get('/analytics', async (req, res) => {
        const currency = req.query.currency || 'PEN';
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        res.json(analyze(await Transaction.find({ status: 'confirmed', currency }).lean(), monthOf(req), currency));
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
