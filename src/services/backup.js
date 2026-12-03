const { createHash } = require('crypto');
const mongoose = require('mongoose');
const yazl = require('yazl');
const { Account, Category, Transaction, Budget, Receipt, AiUsage, Recurring, PayPeriod, Goal } = require('../models');
const { accountBalances } = require('../domain/finance');
const { toCsv } = require('../domain/csv');

const { EJSON } = mongoose.mongo.BSON;
const FORMAT = 'mis-finanzas-backup';
const VERSION = 1;
// El orden importa al leer: nombre del archivo y modelo.
const COLLECTIONS = {
    accounts: Account, categories: Category, transactions: Transaction,
    budgets: Budget, receipts: Receipt, aiusage: AiUsage, recurring: Recurring, payperiods: PayPeriod, goals: Goal,
};
// Colecciones añadidas después: los respaldos anteriores no las traen.
const OPTIONAL = ['recurring', 'payperiods', 'goals'];

const imageEntry = (key) => `imagenes/${key}`;
const money = (cents) => (cents === null || cents === undefined ? '' : cents / 100);
const decimal = (value) => (value === null || value === undefined ? '' : Number(value.toString()));

// Se leen documentos sin pasar por los esquemas para no perder campos antiguos.
async function readCollections() {
    const entries = await Promise.all(Object.entries(COLLECTIONS)
        .map(async ([name, model]) => [name, await model.collection.find().toArray()]));
    return Object.fromEntries(entries);
}

function csvFiles({ accounts, categories, transactions, budgets, receipts, aiusage, recurring, payperiods }) {
    const names = (list) => new Map(list.map((x) => [String(x._id), x.name]));
    const accountName = names(accounts);
    const categoryName = names(categories);
    const recurringName = names(recurring);
    const name = (map, id) => (id ? map.get(String(id)) || '' : '');
    const balances = accountBalances(accounts, transactions);
    const table = (columns, rows) => toCsv(columns.split(','), rows);

    return {
        'cuentas.csv': table('id,nombre,tipo,moneda,saldo_inicial,saldo_actual,linea_credito,ultimos4,medios_pago,archivada',
            accounts.map((a) => ({
                id: String(a._id), nombre: a.name, tipo: a.kind, moneda: a.currency, saldo_inicial: money(a.initialBalance),
                saldo_actual: money(balances.get(String(a._id))), linea_credito: money(a.creditLimit), ultimos4: a.last4,
                medios_pago: (a.paymentMethods || []).join('; '), archivada: Boolean(a.archived),
            }))),
        'movimientos.csv': table('id,fecha,tipo,estado,monto,moneda,cuenta,cuenta_destino,monto_destino,categoria,comercio,nota,recibo_id,recurrente',
            transactions.map((t) => ({
                id: String(t._id), fecha: t.date, tipo: t.type, estado: t.status, monto: money(t.amount), moneda: t.currency,
                cuenta: name(accountName, t.accountId), cuenta_destino: name(accountName, t.toAccountId),
                monto_destino: money(t.toAmount),
                categoria: t.splits?.length ? 'DIVIDIDO' : name(categoryName, t.categoryId),
                comercio: t.merchant, nota: t.note, recibo_id: t.receiptId, recurrente: name(recurringName, t.recurringId),
            }))),
        // Una fila por categoría: sirve para sumar gastos sin contar dos veces los divididos.
        'movimientos_por_categoria.csv': table('movimiento_id,fecha,tipo,estado,categoria,monto,moneda',
            transactions.filter((t) => t.type === 'expense' || t.type === 'income').flatMap((t) =>
                (t.splits?.length ? t.splits : [t]).map((part) => ({
                    movimiento_id: String(t._id), fecha: t.date, tipo: t.type, estado: t.status,
                    categoria: name(categoryName, part.categoryId), monto: money(part.amount), moneda: t.currency,
                })))),
        'recurrentes.csv': table('nombre,monto,moneda,categoria,cuenta,dia,mes_inicio,ultimo_mes',
            recurring.map((r) => ({
                nombre: r.name, monto: money(r.amount), moneda: r.currency, categoria: name(categoryName, r.categoryId),
                cuenta: name(accountName, r.accountId), dia: r.day, mes_inicio: r.startMonth, ultimo_mes: r.endMonth,
            }))),
        'categorias.csv': table('id,nombre,tipo',
            categories.map((c) => ({ id: String(c._id), nombre: c.name, tipo: c.kind }))),
        'presupuestos.csv': table('categoria,moneda,monto_mensual,fecha_inicio,fecha_fin',
            budgets.map((b) => ({
                categoria: name(categoryName, b.categoryId), moneda: b.currency, monto_mensual: money(b.amount),
                fecha_inicio: b.startDate, fecha_fin: b.endDate,
            }))),
        'presupuestos_por_sueldo.csv': table('inicio_periodo,dia_habitual,categoria,moneda,monto,solo_este_periodo',
            payperiods.flatMap((p) => (p.budgets.length ? p.budgets : [{}]).map((b) => ({
                inicio_periodo: p.start, dia_habitual: p.payDay, categoria: name(categoryName, b.categoryId),
                moneda: b.currency, monto: money(b.amount), solo_este_periodo: b.once,
            })))),
        'recibos.csv': table('recibo_id,comercio,numero,fecha_emision,total,moneda,medio_pago,categoria_sugerida,imagen,texto',
            receipts.map((r) => ({
                recibo_id: r.id, comercio: r.store?.name, numero: r.invoice?.number, fecha_emision: r.invoice?.issue_date,
                total: decimal(r.totals?.total_sale), moneda: r.payment?.currency, medio_pago: r.payment?.method,
                categoria_sugerida: r.category, imagen: r.image_key ? imageEntry(r.image_key) : '', texto: r.data_in_text,
            }))),
        'recibos_articulos.csv': table('recibo_id,codigo,descripcion,cantidad,precio_unitario,total',
            receipts.flatMap((r) => (r.items || []).map((i) => ({
                recibo_id: r.id, codigo: i.code || i.sku, descripcion: i.description, cantidad: i.quantity,
                precio_unitario: decimal(i.unit_price), total: decimal(i.total),
            })))),
        'tokens.csv': table('fecha,modelo,resultado,comercio,recibo_id,entrada,salida,total',
            aiusage.map((u) => ({
                fecha: u.date, modelo: u.model, resultado: u.status, comercio: u.merchant, recibo_id: u.receiptId,
                entrada: u.input, salida: u.output, total: u.total,
            }))),
    };
}

const README = `Respaldo de Mis finanzas

datos/     Copia completa en MongoDB Extended JSON. Es la que usa la restauración.
csv/       Tablas para Excel u otra aplicación. Montos en unidades (no en céntimos).
imagenes/  Fotos de los comprobantes. La columna "imagen" de recibos.csv indica cada ruta.
manifest.json  Cantidades, sumas de verificación e imágenes que no se pudieron incluir.

Para restaurar en otra instalación, consulta el README del proyecto.
No incluye el archivo .env ni claves. Contiene datos personales y financieros: guárdalo en un lugar seguro.
`;

// Escribe el ZIP en `output`. `readImage` es null para exportar sin imágenes.
async function writeBackup(output, { readImage }) {
    const data = await readCollections();
    const zip = new yazl.ZipFile();
    const done = new Promise((resolve, reject) => {
        zip.outputStream.on('error', reject);
        zip.on('error', reject);
        output.on('error', reject);
        output.on('finish', resolve);
        output.on('close', resolve);
    });
    zip.outputStream.pipe(output);

    const manifest = {
        format: FORMAT, version: VERSION, createdAt: new Date().toISOString(),
        counts: {}, checksums: {}, imagesIncluded: Boolean(readImage), images: 0, missingImages: [],
    };
    const add = (path, content, options) => zip.addBuffer(Buffer.from(content), path, options);

    for (const [name, documents] of Object.entries(data)) {
        const json = EJSON.stringify(documents, null, 2, { relaxed: false });
        manifest.counts[name] = documents.length;
        manifest.checksums[name] = createHash('sha256').update(json).digest('hex');
        add(`datos/${name}.json`, json);
    }
    for (const [file, content] of Object.entries(csvFiles(data))) add(`csv/${file}`, content);

    if (readImage) {
        const keys = [...new Set(data.receipts.map((r) => r.image_key).filter(Boolean))];
        for (const key of keys) {
            if (output.destroyed) return manifest;
            try {
                // Las fotos ya están comprimidas.
                add(imageEntry(key), await readImage(key), { compress: false });
                manifest.images += 1;
            } catch (error) {
                manifest.missingImages.push({ key, error: error.name });
            }
        }
    }

    add('manifest.json', JSON.stringify(manifest, null, 2));
    add('LEEME.txt', README);
    zip.end();
    await done;
    return manifest;
}

module.exports = { OPTIONAL, writeBackup, readCollections, COLLECTIONS, FORMAT, VERSION, imageEntry };
