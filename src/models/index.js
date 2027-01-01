const mongoose = require('mongoose');
const { CURRENCIES } = require('../domain/money');
const { toDated } = require('../domain/cycle');

const { Schema } = mongoose;
const ref = (model) => ({ type: Schema.Types.ObjectId, ref: model, default: null });
const currency = { type: String, enum: CURRENCIES, required: true };

const Account = mongoose.model('Account', new Schema({
    name: { type: String, required: true, trim: true, maxlength: 60 },
    kind: { type: String, enum: ['cash', 'bank', 'card', 'wallet', 'loan'], required: true },
    // Solo préstamos. «borrowed»: te prestaron (el saldo negativo es lo que debes); «lent»: prestaste (el positivo es lo que te deben).
    loan: {
        type: new Schema({
            direction: { type: String, enum: ['borrowed', 'lent'], required: true },
            with: { type: String, required: true, trim: true, maxlength: 60 },
            principal: { type: Number, required: true, min: 1 },
            startDate: { type: String, required: true },
            installments: { type: Number, default: null, min: 1, max: 600 },
            installmentAmount: { type: Number, default: null, min: 1 },
            dueDay: { type: Number, default: null, min: 1, max: 31 },
            // Fecha acordada para el próximo pago (un aplazamiento). Se borra al registrar un pago.
            nextPayment: { type: String, default: null },
        }, { _id: false }),
        default: null,
    },
    currency,
    initialBalance: { type: Number, default: 0 },
    // Solo para tarjetas de crédito.
    creditLimit: { type: Number, default: null },
    // Tarjeta en otra moneda que usa la línea de crédito de otra tarjeta (p. ej. los dólares de una tarjeta en soles).
    sharesLimitWith: ref('Account'),
    last4: { type: String, default: '', match: /^(\d{4})?$/ },
    paymentMethods: [String],
    // Solo tarjetas de crédito: día de cierre del estado de cuenta y día límite de pago.
    statementDay: { type: Number, default: null, min: 1, max: 31 },
    dueDay: { type: Number, default: null, min: 1, max: 31 },
    archived: { type: Boolean, default: false },
}, { timestamps: true }));

const Category = mongoose.model('Category', new Schema({
    name: { type: String, required: true, unique: true, trim: true, maxlength: 60 },
    kind: { type: String, enum: ['expense', 'income'], default: 'expense' },
}));

const transactionSchema = new Schema({
    type: { type: String, required: true },
    status: { type: String, default: 'confirmed' },
    date: { type: String, required: true, index: true },
    amount: { type: Number, required: true },
    currency,
    accountId: ref('Account'),
    toAccountId: ref('Account'),
    toAmount: { type: Number, default: null },
    categoryId: ref('Category'),
    // Reparto del monto entre varias categorías; si existe, categoryId queda vacío.
    splits: [{ _id: false, categoryId: ref('Category'), amount: Number }],
    merchant: { type: String, default: '', maxlength: 200 },
    note: { type: String, default: '', maxlength: 500 },
    receiptId: { type: String },
    recurringId: ref('Recurring'),
    // Gasto compartido: cuánto me debe cada persona y cuándo lo devolvió (con el ingreso que lo registró).
    shares: {
        type: [new Schema({
            with: { type: String, required: true, trim: true, maxlength: 60 },
            amount: { type: Number, required: true, min: 1 },
            settledAt: { type: String, default: null },
            settlementId: ref('Transaction'),
        }, { _id: false })],
        default: [],
    },
    // Fila del estado de cuenta del banco de la que salió este movimiento, para no importarla dos veces.
    importKey: { type: String, default: undefined },
    // Histórico: movimiento pasado cargado después (p. ej. un estado de cuenta antiguo).
    // Sirve para el análisis, pero no toca saldos, presupuestos ni Inicio.
    historical: { type: Boolean, default: false },
    // Ingreso que registra la devolución de un gasto compartido (el gasto original).
    sharedOf: ref('Transaction'),
    createdBy: { type: Number, default: null },
}, { timestamps: true });
transactionSchema.index({ receiptId: 1 }, { unique: true, sparse: true });
transactionSchema.index({ importKey: 1 }, { unique: true, sparse: true });
// Consultas frecuentes: saldos (confirmados), pagos de recurrentes y listas por orden de registro.
transactionSchema.index({ status: 1, createdAt: -1 });
transactionSchema.index({ recurringId: 1 });
transactionSchema.index({ createdAt: -1 });
const Transaction = mongoose.model('Transaction', transactionSchema);

// Compromiso mensual. No genera gastos: los pagos son movimientos vinculados a él.
const Recurring = mongoose.model('Recurring', new Schema({
    name: { type: String, required: true, trim: true, maxlength: 100 },
    amount: { type: Number, required: true, min: 1 },
    currency,
    categoryId: ref('Category'),
    accountId: ref('Account'),
    day: { type: Number, default: 1, min: 1, max: 31 },
    startMonth: { type: String, required: true },
    endMonth: { type: String, default: null },
}, { timestamps: true }));

// Presupuesto de ciclo mensual. El ciclo empieza el día de `startDate` (sin ella, el día 1);
// `endDate` es el último día vigente. Vacío significa sin límite por ese lado.
const budgetSchema = new Schema({
    categoryId: { ...ref('Category'), required: true },
    currency,
    amount: { type: Number, required: true, min: 1 },
    startDate: { type: String, default: null },
    endDate: { type: String, default: null },
});
// Los cruces de periodos se validan al guardar; el índice frena además un doble envío.
budgetSchema.index({ categoryId: 1, currency: 1, startDate: 1 }, { unique: true });
const Budget = mongoose.model('Budget', budgetSchema);

// Meta de ahorro. Con cuenta, lo ahorrado es su saldo; sin cuenta, la suma de los aportes.
const Goal = mongoose.model('Goal', new Schema({
    name: { type: String, required: true, trim: true, maxlength: 80 },
    currency,
    target: { type: Number, required: true, min: 1 },
    accountId: ref('Account'),
    deadline: { type: String, default: null },
    contributions: [{ _id: false, date: { type: String, required: true }, amount: { type: Number, required: true } }],
    archived: { type: Boolean, default: false },
}, { timestamps: true }));

// Lo aprendido de las correcciones: un comercio se asocia a una categoría y a una cuenta.
const MerchantRule = mongoose.model('MerchantRule', new Schema({
    key: { type: String, required: true, unique: true },
    categoryId: ref('Category'),
    accountId: ref('Account'),
}, { timestamps: true }));

// Avisos automáticos ya enviados, para no repetirlos. Se borran solos a los 60 días.
const Notice = mongoose.model('Notice', new Schema({
    _id: String,
    createdAt: { type: Date, default: Date.now, expires: 60 * 86400 },
}));

// Periodo de sueldo a sueldo. Existe al menos uno cuando se usa este modo; el final lo marca el siguiente.
// Cada periodo guarda sus propios montos para conservar el historial.
const PayPeriod = mongoose.model('PayPeriod', new Schema({
    start: { type: String, required: true, unique: true },
    // Día del mes en que normalmente se espera el pago.
    payDay: { type: Number, required: true, min: 1, max: 31 },
    budgets: [{
        categoryId: { ...ref('Category'), required: true },
        currency,
        amount: { type: Number, required: true, min: 1 },
        // De una sola vez: no se copia al periodo siguiente.
        once: { type: Boolean, default: false },
    }],
}, { timestamps: true }));

// Estado compartido entre instancias del servidor. No forma parte de los respaldos.
const Lock = mongoose.model('Lock', new Schema({
    _id: String,
    owner: String,
    expiresAt: Date,
}, { versionKey: false }));

// Intentos fallidos de acceso por dirección IP; se borran solos al vencer.
const AuthFailure = mongoose.model('AuthFailure', new Schema({
    _id: String,
    count: Number,
    expiresAt: { type: Date, expires: 0 },
}, { versionKey: false }));

// Mensajes de Telegram ya recibidos, para no procesar dos veces un reintento.
const TelegramUpdate = mongoose.model('TelegramUpdate', new Schema({
    _id: Number,
    createdAt: { type: Date, default: Date.now, expires: 3 * 24 * 60 * 60 },
}, { versionKey: false }));

// Respuesta que el bot espera por chat (una nota, una división). Vence sola a los 15 minutos.
const BotState = mongoose.model('BotState', new Schema({
    _id: Number,
    action: { type: String, required: true },
    transactionId: { type: String, required: true },
    expiresAt: { type: Date, expires: 0 },
}, { versionKey: false }));

const text = (...names) => Object.fromEntries(names.map((n) => [n, String]));
const decimal = (...names) => Object.fromEntries(names.map((n) => [n, Schema.Types.Decimal128]));

// Usa la misma colección que la versión anterior, así que los recibos existentes siguen sirviendo.
const Receipt = mongoose.model('Receipt', new Schema({
    id: { type: String, required: true, unique: true },
    store: text('name', 'address', 'city', 'country', 'telephone'),
    invoice: text('invoice_type', 'number', 'issue_date', 'issue_time'),
    items: [{
        ...text('code', 'sku', 'description', 'imei_series'),
        quantity: Number,
        ...decimal('unit_price', 'discount', 'total'),
    }],
    totals: decimal('free_operations', 'exempt_operations', 'net_tax', 'total_discounts', 'total_discount',
        'subtotal', 'taxable_operations', 'sale_value', 'igv', 'total_sale'),
    payment: { ...text('method', 'card', 'currency', 'amount_in_words'), ...decimal('amount') },
    cashier: text('register_number', 'attendant'),
    client: text('ruc', 'name', 'address', 'email'),
    return_policy: text('timeframe', 'condition', 'restrictions'),
    website: String,
    warranty_policy: text('cellphones_electric_vehicles', 'accessories', 'power_banks_tv_box_others',
        'bluetooth_headphones', 'cables_wired_headphones', 'return_period', 'money_return'),
    document_details: text('document_type', 'document_number', 'document_date'),
    category: String,
    subcategory: String,
    category_confidence: String,
    category_options: [String],
    data_in_text: String,
    // Respuesta completa de la IA y texto del usuario: datos que el esquema no recoge quedan aquí para análisis.
    raw: { type: Schema.Types.Mixed, default: null },
    caption: { type: String, default: '' },
    image_key: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
    chat: { id: Number, first_name: String, last_name: String, username: String, type: { type: String } },
}));

// Una fila por llamada a OpenAI, termine o no en un recibo.
const AiUsage = mongoose.model('AiUsage', new Schema({
    date: { type: String, required: true, index: true },
    model: String,
    status: { type: String, enum: ['saved', 'unreadable', 'duplicate', 'error', 'text'], default: 'error' },
    receiptId: { type: String, default: null, index: true },
    merchant: { type: String, default: '' },
    input: Number,
    output: Number,
    total: Number,
    cached: Number,
    reasoning: Number,
}, { timestamps: true }));

// Tipo de cambio de referencia por día (cuántas unidades de `quote` vale 1 de `base`).
const ExchangeRate = mongoose.model('ExchangeRate', new Schema({
    date: { type: String, required: true },
    base: { type: String, required: true },
    quote: { type: String, required: true },
    rate: { type: Number, required: true },
    source: { type: String, default: '' },
}, { timestamps: true }).index({ base: 1, quote: 1, date: -1 }, { unique: true }));

const DEFAULT_CATEGORIES = {
    expense: ['Alimentación', 'Restaurantes', 'Transporte', 'Vivienda', 'Servicios', 'Salud', 'Educación',
        'Ropa', 'Entretenimiento', 'Tecnología', 'Otros'],
    income: ['Sueldo', 'Otros ingresos'],
};

// Pasa a fechas los presupuestos guardados con meses y actualiza los índices antiguos.
// Antes un gasto se compartía con una sola persona (`shared`); ahora con varias (`shares`).
async function migrateShares() {
    await Transaction.collection.updateMany({ shared: { $type: 'object' } }, [{ $set: { shares: ['$shared'] } }, { $unset: 'shared' }]);
    await Transaction.collection.updateMany({ shared: null }, { $unset: { shared: '' } });
}

async function migrate() {
    await migrateShares();
    const old = await Budget.collection.find({ $or: [{ startMonth: { $exists: true } }, { endMonth: { $exists: true } }] }).toArray();
    // El índice anterior podría impedir la conversión: se quita antes.
    if (old.length) await Budget.collection.dropIndexes();
    for (const budget of old) await Budget.collection.replaceOne({ _id: budget._id }, toDated(budget));
    await Budget.syncIndexes();
}

async function seedCategories() {
    if (await Category.exists({})) return;
    await Category.insertMany(Object.entries(DEFAULT_CATEGORIES)
        .flatMap(([kind, names]) => names.map((name) => ({ name, kind }))));
}

module.exports = { MerchantRule, Notice, Goal, BotState, Lock, AuthFailure, TelegramUpdate, migrate, migrateShares, PayPeriod, Recurring, DEFAULT_CATEGORIES, Account, Category, Transaction, Budget, Receipt, AiUsage, ExchangeRate, seedCategories };
