const path = require('path');
const express = require('express');
const { Account, Category, Transaction, Budget, Receipt, AiUsage, Recurring, PayPeriod, Goal } = require('../models');
const { periodRoutes } = require('./periods');
const { panelAuth, sameSecret } = require('./auth');
const { transferRoutes } = require('./transfer');
const { BackupError } = require('../services/restore');
const { telegramWebhook } = require('./telegram');
const { withLock, BusyError } = require('../services/locks');
const { loadViews } = require('../services/periods');
const { recurringReport, periodRecurring } = require('../domain/recurring');
const { usageReport } = require('../domain/usage');
const { readImage } = require('../services/storage');
const { accountBalances, accountStatement, creditStatuses, loanStatus, budgetProgress, analyze } = require('../domain/finance');
const { loadRates } = require('../services/rates');
const { CURRENCIES } = require('../domain/money');
const { isMonth, isDate, today, addMonths, lastMonths, addDays } = require('../domain/dates');
const { periodsOverlap, countdown } = require('../domain/cycle');
const { ValidationError, check } = require('../domain/validation');
const { createTransaction, updateTransaction, FIELDS } = require('../services/transactions');
const { importExistingReceipts } = require('../services/receipts');
const { processReceiptImage } = require('../services/receiptImage');
const { loadOverview, reviewItems, markOutside } = require('../services/overview');
const { loadGoals } = require('../services/goals');
const { settleShared, openShared } = require('../services/shared');
const { createLoan, payLoan, rescheduleLoan } = require('../services/loans');
const { previewStatement, importStatement } = require('../services/statements');
const { loadCards, loadCashflow, loadNetWorth, runNotices } = require('../services/insights');
const { merchantTotals, categoryByMonth } = require('../domain/insights');
const { receiptInsights } = require('../domain/receiptInsights');
const { receiptDetail } = require('../domain/receiptDetail');

const pick = (body, fields) => Object.fromEntries(Object.entries(body || {}).filter(([k]) => fields.includes(k)));
const found = (res, doc) => (doc ? res.json(doc) : res.status(404).json({ error: 'No encontrado' }));

function createApp({ panelToken, timezone, backupDir = 'backups', cloud = false, webhook = null, cronSecret = '', allowedTelegramIds = [] }) {
    const app = express();
    // La importación de estados de cuenta trae su propio límite, más amplio.
    const json = express.json({ limit: '100kb' });
    app.use((req, res, next) => (req.path === '/api/statements/import' ? next() : json(req, res, next)));

    // Va antes del panel: Telegram se identifica con su propio secreto, no con la clave.
    if (webhook) app.use('/api/telegram/webhook', telegramWebhook(webhook));

    // Avisos diarios por Telegram. Los dispara la tarea programada de Vercel con su propio secreto.
    app.get('/api/cron/notices', async (req, res) => {
        const bot = webhook?.bot;
        if (!bot || cronSecret.length < 16) return res.status(404).json({ error: 'No encontrado' });
        if (!sameSecret(req.get('authorization') || '', `Bearer ${cronSecret}`)) return res.status(401).json({ error: 'No autorizado' });
        const date = today(timezone);
        const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
            .indexOf(new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(new Date()));
        const send = (text) => Promise.all(allowedTelegramIds.map((id) => bot.telegram.sendMessage(id, text.slice(0, 4000))));
        res.json({ sent: await runNotices(date, weekday, send) });
    });

    const api = express.Router();
    api.use(panelAuth({ panelToken, cloud }));

    const monthOf = (req) => {
        const month = req.query.month || today(timezone).slice(0, 7);
        check(isMonth(month), 'Mes no válido');
        return month;
    };

    // Cuentas
    const accountFields = ['name', 'kind', 'currency', 'initialBalance', 'creditLimit', 'sharesLimitWith', 'last4', 'paymentMethods', 'statementDay', 'dueDay', 'archived'];
    const checkAmounts = (data, kind) => {
        check(data.initialBalance === undefined || Number.isSafeInteger(data.initialBalance), 'Saldo inicial no válido');
        for (const field of ['statementDay', 'dueDay']) {
            if (data[field] === undefined || data[field] === null) continue;
            check(kind === 'card', 'Solo las tarjetas de crédito tienen fechas de cierre y pago');
            check(Number.isInteger(data[field]) && data[field] >= 1 && data[field] <= 31, 'El día debe estar entre 1 y 31');
        }
        if (data.creditLimit === undefined || data.creditLimit === null) return;
        check(kind === 'card', 'Solo las tarjetas de crédito tienen línea de crédito');
        check(Number.isSafeInteger(data.creditLimit) && data.creditLimit > 0, 'La línea de crédito debe ser mayor que cero');
    };

    // Una tarjeta en otra moneda puede usar la línea de otra tarjeta. La línea vive solo en la principal.
    const checkSharedLimit = async (data, self) => {
        if (!('sharesLimitWith' in data)) return;
        if (!data.sharesLimitWith) { data.sharesLimitWith = null; return; }
        check(self.kind === 'card', 'Solo una tarjeta de crédito puede compartir la línea de otra');
        const main = await Account.findById(String(data.sharesLimitWith)).lean();
        check(main && main.kind === 'card' && !main.archived, 'Elige una tarjeta de crédito activa');
        check(String(main._id) !== String(self._id || ''), 'Una tarjeta no puede compartir la línea consigo misma');
        check(main.currency !== self.currency, 'La tarjeta principal debe estar en otra moneda');
        check(!main.sharesLimitWith, 'Esa tarjeta ya usa la línea de otra');
        check(main.creditLimit, 'Primero agrega la línea de crédito a la tarjeta principal');
        if (self._id) check(!(await Account.exists({ sharesLimitWith: self._id })), 'Otra tarjeta ya usa la línea de esta');
        data.creditLimit = null;
    };

    api.get('/accounts', async (req, res) => {
        const [accounts, transactions] = await Promise.all([
            Account.find().sort('name').lean(), Transaction.find({ status: 'confirmed' }).lean(),
        ]);
        const balances = accountBalances(accounts, transactions);
        const shared = accounts.some((a) => a.sharesLimitWith);
        const credits = creditStatuses(accounts, balances, shared ? await loadRates(today(timezone)) : undefined);
        res.json(accounts.map((a) => {
            const balance = balances.get(String(a._id));
            return { ...a, balance, credit: credits.get(String(a._id)) || null, loanStatus: loanStatus(a, balance, transactions, today(timezone)) };
        }));
    });
    api.post('/accounts', async (req, res) => {
        const data = pick(req.body, accountFields);
        check(data.kind !== 'loan', 'Los préstamos se crean con «Nuevo préstamo»');
        checkAmounts(data, data.kind);
        await checkSharedLimit(data, data);
        res.status(201).json(await Account.create(data));
    });
    api.patch('/accounts/:id', async (req, res) => {
        // La moneda y el tipo son fijos: cambiarlos alteraría el significado del historial.
        const data = pick(req.body, accountFields.filter((f) => !['currency', 'kind'].includes(f)));
        const current = await Account.findById(req.params.id).lean();
        if (!current) return found(res, null);
        checkAmounts(data, current.kind);
        await checkSharedLimit(data, current);
        check(!(current.sharesLimitWith && data.creditLimit && !('sharesLimitWith' in data)), 'Esta tarjeta usa la línea de otra: cámbiala en la tarjeta principal');
        if ('name' in data) check(typeof data.name === 'string' && data.name.trim(), 'Escribe un nombre para la cuenta');
        found(res, await Account.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true }));
    });

    // Préstamos: se crean como cuenta propia y se pagan con transferencias (más intereses como gasto o ingreso).
    api.post('/loans', async (req, res) => res.status(201).json(await createLoan(req.body)));
    api.patch('/loans/:id/schedule', async (req, res) => res.json(await rescheduleLoan(req.params.id, {
        nextPayment: req.body?.nextPayment || null, dueDay: req.body?.dueDay || null,
    })));
    api.post('/loans/:id/payments', async (req, res) => res.status(201).json(await payLoan(req.params.id, {
        amount: req.body?.amount, interest: req.body?.interest ?? 0, date: req.body?.date || today(timezone), accountId: req.body?.accountId || null,
    })));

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
        // Búsqueda en todo el historial por comercio, nota o monto exacto.
        const q = String(req.query.q || '').trim().slice(0, 80);
        if (q) {
            // Cada palabra debe aparecer en el comercio, la nota, la persona o ser el monto.
            const words = q.split(/\s+/).slice(0, 5).map((word) => {
                const text = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
                const cents = /^\d+([.,]\d{1,2})?$/.test(word) ? Math.round(Number(word.replace(',', '.')) * 100) : null;
                return { $or: [{ merchant: text }, { note: text }, { 'shares.with': text }, ...(cents ? [{ amount: cents }] : [])] };
            });
            return res.json(await Transaction.find({ $and: words }).sort({ createdAt: -1, date: -1 }).limit(300).lean());
        }
        const filter = req.query.status === 'pending'
            ? { status: 'pending' }
            : { date: { $regex: `^${monthOf(req)}` } };
        const list = await Transaction.find(filter).sort({ createdAt: -1, date: -1 }).lean();
        res.json(req.query.status === 'pending' ? list : await markOutside(list, today(timezone)));
    });
    api.post('/transactions', async (req, res) =>
        res.status(201).json(await createTransaction({
            ...pick(req.body, FIELDS), makeRecurring: req.body?.makeRecurring === true,
        })));
    api.patch('/transactions/:id', async (req, res) => found(res, await updateTransaction(req.params.id, req.body || {})));
    // Cambia la categoría, la cuenta o confirma varios movimientos a la vez. Valida cada uno.
    api.post('/transactions/batch', async (req, res) => {
        const ids = req.body?.ids;
        check(Array.isArray(ids) && ids.length > 0 && ids.length <= 200, 'Elige entre 1 y 200 movimientos');
        const changes = pick(req.body?.changes, ['categoryId', 'accountId', 'status']);
        check(Object.keys(changes).length > 0, 'No hay cambios');
        check(changes.status === undefined || changes.status === 'confirmed', 'Solo se pueden confirmar');
        if ('categoryId' in changes) changes.splits = [];
        const failed = [];
        let updated = 0;
        for (const id of ids) {
            try {
                if (await updateTransaction(String(id), changes)) updated += 1;
            } catch (error) {
                if (!(error instanceof ValidationError)) throw error;
                failed.push({ id, error: error.message });
            }
        }
        res.json({ updated, failed });
    });
    api.delete('/transactions/:id', async (req, res) => {
        const deleted = await Transaction.findByIdAndDelete(req.params.id);
        // Si se borra el ingreso de una devolución, el gasto vuelve a quedar pendiente de cobro.
        if (deleted?.sharedOf) {
            await Transaction.updateOne({ _id: deleted.sharedOf, 'shares.settlementId': deleted._id },
                { 'shares.$.settledAt': null, 'shares.$.settlementId': null });
        }
        found(res, deleted);
    });

    api.get('/overview', async (req, res) => {
        const currency = req.query.currency || 'PEN';
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        res.json(await loadOverview(today(timezone), currency));
    });
    api.get('/review', async (req, res) => res.json({ ...await reviewItems(today(timezone)), shared: await openShared() }));

    // Gastos compartidos: al devolverte el dinero se registra un ingreso en la cuenta elegida.
    api.post('/transactions/:id/settle', async (req, res) => {
        const date = req.body?.date || today(timezone);
        check(isDate(date), 'Fecha no válida');
        const amount = req.body?.amount ?? null;
        check(amount === null || (Number.isSafeInteger(amount) && amount > 0), 'Monto no válido');
        const person = req.body?.person ?? 0;
        check(Number.isInteger(person) && person >= 0, 'Persona no válida');
        const result = await settleShared(req.params.id, { date, accountId: req.body?.accountId || null, amount, person });
        return result ? res.status(201).json(result) : found(res, null);
    });

    // Estados de cuenta del banco: vista previa (archivo crudo) e importación de las filas elegidas.
    api.post('/statements/preview', express.raw({ type: () => true, limit: '4mb' }), async (req, res) => {
        check(Buffer.isBuffer(req.body) && req.body.length > 0, 'Elige un archivo');
        const invert = req.query.invert === undefined ? undefined : req.query.invert === '1';
        res.json(await previewStatement(req.body, {
            accountId: req.query.accountId, filename: String(req.query.filename || ''), invert, today: today(timezone),
            password: String(req.get('X-Pdf-Password') || ''),
        }));
    });
    api.post('/statements/import', express.json({ limit: '1mb' }), async (req, res) =>
        res.json(await importStatement({ accountId: req.body?.accountId, rows: req.body?.rows, historical: req.body?.historical })));

    // Tarjetas, flujo de caja, patrimonio y comparativas.
    const currencyOf = (req) => {
        const currency = req.query.currency || 'PEN';
        check(CURRENCIES.includes(currency), 'Moneda no válida');
        return currency;
    };
    api.get('/cards', async (req, res) => res.json(await loadCards(today(timezone))));
    api.get('/cashflow', async (req, res) => res.json(await loadCashflow(today(timezone), currencyOf(req))));
    api.get('/networth', async (req, res) => res.json(await loadNetWorth(today(timezone), 12)));
    api.get('/insights', async (req, res) => {
        const currency = currencyOf(req);
        const date = today(timezone);
        const from = isDate(req.query.from) ? req.query.from : `${date.slice(0, 4)}-01-01`;
        const to = isDate(req.query.to) ? req.query.to : date;
        const months = lastMonths(date.slice(0, 7), 6);
        const transactions = await Transaction.find({ type: 'expense', status: 'confirmed', currency,
            date: { $gte: from < `${months[0]}-01` ? from : `${months[0]}-01` } }).lean();
        res.json({ from, to, months, merchants: merchantTotals(transactions, { currency, from, to, limit: 20 }),
            categories: categoryByMonth(transactions, { currency, months }) });
    });

    // Productos, formas de pago y precios por tienda, leídos de los comprobantes.
    api.get('/insights/receipts', async (req, res) => {
        const currency = currencyOf(req);
        const date = today(timezone);
        const from = isDate(req.query.from) ? req.query.from : `${date.slice(0, 4)}-01-01`;
        const to = isDate(req.query.to) ? req.query.to : date;
        const transactions = await Transaction.find({ type: 'expense', status: 'confirmed', currency,
            date: { $gte: from, $lte: to }, receiptId: { $ne: null } }).lean();
        const list = await Receipt.find({ id: { $in: transactions.map((t) => t.receiptId) } },
            { id: 1, store: 1, payment: 1, items: 1 }).lean();
        res.json(receiptInsights(transactions, new Map(list.map((r) => [r.id, r])), { currency, from, to }));
    });

    // Las escrituras van de una en una, también entre instancias, para que no se creen periodos cruzados.
    const inTurn = (task) => withLock('budgets', task);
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
    api.get('/budgets/movements', async (req, res) => {
        const month = monthOf(req);
        const range = { $gte: `${addMonths(month, -1)}-01`, $lte: `${addMonths(month, 1)}-31` };
        const [budgets, transactions, plans] = await Promise.all([
            Budget.find().lean(), Transaction.find({ date: range }).lean(), Recurring.find().lean(),
        ]);
        const line = budgetProgress(budgets, transactions, month, plans, today(timezone), true)
            .find((l) => String(l.categoryId || '') === String(req.query.category || '') && l.currency === req.query.currency
                && String(l.id || '') === String(req.query.id || ''));
        const window = line?.cycle || { start: `${month}-01`, end: addDays(`${addMonths(month, 1)}-01`, -1) };
        return found(res, line && { line, window: { start: window.start, end: window.end } });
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
        res.json(receiptDetail(receipt, calls));
    });
    // Subida desde el panel: la imagen llega tal cual (el navegador la reduce) y el texto opcional en la cabecera.
    api.post('/receipts/upload', express.raw({ type: 'image/*', limit: '4mb' }), async (req, res) => {
        if (!Buffer.isBuffer(req.body) || !req.body.length) throw new ValidationError('Adjunta una imagen');
        const caption = decodeURIComponent(String(req.get('x-caption') || '')).slice(0, 1000);
        const result = await processReceiptImage(req.body, { caption, today: today(timezone) });
        const status = { unreadable: 422, duplicate: 409 }[result.status] || 200;
        res.status(status).json({
            status: result.status, message: result.message || '', detail: result.detail || '',
            receiptId: result.receipt?.id || result.duplicate?.id || null,
            transaction: result.transaction || null, suggested: result.suggested || [], unsure: Boolean(result.unsure),
            priceAlerts: result.priceAlerts || [],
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

    transferRoutes(api, { timezone, backupDir, cloud });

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
    api.post('/recurring/:id/pay', async (req, res) => {
        const plan = await Recurring.findById(req.params.id).lean();
        if (!plan) return found(res, null);
        const date = String(req.body?.date || '');
        check(isDate(date), 'Fecha no válida');
        // Evita registrar dos veces el mismo mes, también ante un doble clic.
        return withLock(`pay:${plan._id}:${date.slice(0, 7)}`, async () => {
            if (await Transaction.exists({ recurringId: plan._id, date: { $regex: `^${date.slice(0, 7)}` } })) {
                return res.status(409).json({ error: 'Ese mes ya tiene un pago registrado o por revisar' });
            }
            return res.status(201).json(await createTransaction({
                type: 'expense', date, amount: req.body.amount, currency: plan.currency,
                accountId: req.body.accountId || null, categoryId: plan.categoryId, merchant: plan.name, recurringId: plan._id,
            }));
        }, { waitMs: 0, busy: 'Ese pago ya se está registrando' });
    });

    // Metas de ahorro
    const goalData = async (body) => {
        const data = pick(body, ['name', 'currency', 'target', 'accountId', 'deadline', 'archived']);
        check(typeof data.name === 'string' && data.name.trim(), 'Escribe un nombre');
        check(CURRENCIES.includes(data.currency), 'Moneda no válida');
        check(Number.isSafeInteger(data.target) && data.target > 0, 'La meta debe ser mayor que cero');
        check(!data.deadline || isDate(data.deadline), 'Fecha límite no válida');
        check(!data.accountId || await Account.exists({ _id: String(data.accountId), currency: data.currency }),
            'La cuenta no existe o usa otra moneda');
        return { ...data, accountId: data.accountId || null, deadline: data.deadline || null, archived: Boolean(data.archived) };
    };
    api.get('/goals', async (req, res) => res.json(await loadGoals(today(timezone), { archived: req.query.archived === '1' })));
    api.post('/goals', async (req, res) => res.status(201).json(await Goal.create(await goalData(req.body))));
    api.patch('/goals/:id', async (req, res) => {
        const current = await Goal.findById(req.params.id).lean();
        if (!current) return found(res, null);
        // La moneda es fija: los aportes ya la usan.
        const data = await goalData({ ...current, accountId: current.accountId && String(current.accountId), ...req.body, currency: current.currency });
        found(res, await Goal.findByIdAndUpdate(req.params.id, data, { returnDocument: 'after', runValidators: true }));
    });
    api.delete('/goals/:id', async (req, res) => found(res, await Goal.findByIdAndDelete(req.params.id)));
    // Aporte manual (o retiro, con monto negativo) a una meta sin cuenta.
    api.post('/goals/:id/contributions', async (req, res) => {
        const goal = await Goal.findById(req.params.id);
        if (!goal) return found(res, null);
        check(!goal.accountId, 'Esta meta sigue el saldo de su cuenta: registra el movimiento en la cuenta');
        const { amount } = req.body || {};
        const date = req.body?.date || today(timezone);
        check(Number.isSafeInteger(amount) && amount !== 0, 'Monto no válido');
        check(isDate(date), 'Fecha no válida');
        goal.contributions.push({ date, amount });
        res.status(201).json(await goal.save());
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
        if (error instanceof BusyError) return res.status(409).json({ error: error.message });
        console.error(error);
        res.status(500).json({ error: 'Error interno' });
    });

    return app;
}

module.exports = { createApp };
