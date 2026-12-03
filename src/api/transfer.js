// Exportación e importación de respaldos.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('crypto');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { Account, Category, Transaction, Budget, Receipt } = require('../models');
const { writeBackup } = require('../services/backup');
const { restoreBackup, previewBackup, BackupError } = require('../services/restore');
const { readImage, uploadImage, uploadFile, downloadFile, downloadUrl, uploadUrl, inFolder } = require('../services/storage');
const { withLock } = require('../services/locks');
const { today } = require('../domain/dates');
const { check } = require('../domain/validation');

const MB = 1024 * 1024;
const MAX_UPLOAD = 500 * MB;
// En la nube el archivo pasa por el disco temporal, que es limitado.
const MAX_CLOUD_UPLOAD = 400 * MB;
// En `temporal/` una regla del bucket puede borrar lo antiguo; `seguridad/` guarda las copias previas.
const temporary = (name) => inFolder(`respaldos/temporal/${name}`);
const isUploadKey = (key) => typeof key === 'string' && key.startsWith(temporary('importar-'))
    && /^[0-9a-f-]{36}\.zip$/.test(key.slice(temporary('importar-').length));
const zipName = (prefix) => `${prefix}-${new Date().toISOString().replace(/[:.]/g, '-')}.zip`;

// Ejecuta `handler` con la ruta de un archivo temporal y siempre lo borra.
async function withTempFile(handler) {
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'respaldo-'));
    try {
        return await handler(path.join(folder, 'respaldo.zip'));
    } finally {
        await fs.promises.rm(folder, { recursive: true, force: true });
    }
}

// Guarda el ZIP recibido en la petición y usa `handler`.
const withUpload = (req, handler) => withTempFile(async (file) => {
    check(req.is('application/zip'), 'Envía un archivo .zip');
    let size = 0;
    const limit = new Transform({
        transform(chunk, encoding, done) {
            size += chunk.length;
            done(size > MAX_UPLOAD ? new BackupError('El archivo supera los 500 MB') : null, chunk);
        },
    });
    await pipeline(req, limit, fs.createWriteStream(file));
    return handler(file);
});

// Trae del bucket el ZIP que el navegador subió con un enlace firmado.
const withStoredUpload = (key, handler) => withTempFile(async (file) => {
    check(isUploadKey(key), 'Archivo subido no válido');
    let fits;
    try {
        fits = await downloadFile(key, file, MAX_CLOUD_UPLOAD);
    } catch (error) {
        // Sin permiso para listar, S3 responde AccessDenied si el archivo no existe.
        if (['NoSuchKey', 'AccessDenied'].includes(error.name)) throw new BackupError('No se pudo leer el archivo subido. Súbelo otra vez y revisa los permisos del bucket.');
        throw error;
    }
    if (!fits) throw new BackupError('El archivo supera los 400 MB');
    return handler(file);
});

const backupToFile = async (file, options) => writeBackup(fs.createWriteStream(file, { mode: 0o600 }), options);

function transferRoutes(api, { timezone, backupDir, cloud }) {
    // Copia de los datos (sin imágenes) previa a un reemplazo.
    const saveSafetyCopy = async () => {
        const name = zipName('antes-de-importar');
        if (!cloud) {
            await fs.promises.mkdir(backupDir, { recursive: true });
            await backupToFile(path.join(backupDir, name), { readImage: null });
            return name;
        }
        const key = inFolder(`respaldos/seguridad/${name}`);
        await withTempFile(async (file) => {
            await backupToFile(file, { readImage: null });
            await uploadFile(key, file, 'application/zip');
        });
        return key;
    };
    const exportName = (withImages) => `mis-finanzas-${today(timezone)}-${withImages ? 'completo' : 'sin-imagenes'}.zip`;
    const restore = (req, file) => restoreBackup(file, {
        replace: req.query.confirm === 'REEMPLAZAR',
        uploadImage: req.query.images === '1' ? uploadImage : undefined,
        beforeReplace: saveSafetyCopy,
    });
    // Una sola importación a la vez, aunque haya varias instancias.
    const importing = (task) => withLock('import', task, { waitMs: 0, ttlMs: 60_000, busy: 'Ya hay una importación en curso' });

    api.get('/export', async (req, res) => {
        const withImages = req.query.images !== '0';
        res.set({
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename="${exportName(withImages)}"`,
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
    // Genera el ZIP en el bucket y devuelve un enlace válido por 5 minutos.
    api.post('/export/link', async (req, res) => {
        const withImages = req.query.images !== '0';
        const filename = exportName(withImages);
        const key = temporary(`exportar-${randomUUID()}.zip`);
        const size = await withTempFile(async (file) => {
            await backupToFile(file, { readImage: withImages ? readImage : null });
            return uploadFile(key, file, 'application/zip');
        });
        res.set('Cache-Control', 'private, no-store').json({ url: await downloadUrl(key, filename, 300), filename, size });
    });
    api.get('/export/summary', async (req, res) => {
        const [accounts, transactions, categories, budgets, receipts, images] = await Promise.all([
            Account.countDocuments(), Transaction.countDocuments(), Category.countDocuments(), Budget.countDocuments(),
            Receipt.countDocuments(), Receipt.countDocuments({ image_key: { $nin: [null, ''] } }),
        ]);
        res.json({ accounts, transactions, categories, budgets, receipts, images, cloud });
    });

    api.post('/import/preview', async (req, res) => res.json(await withUpload(req, previewBackup)));
    api.post('/import', async (req, res) => res.json(await importing(() => withUpload(req, (file) => restore(req, file)))));

    // En la nube el ZIP se sube primero al bucket y luego se revisa o importa por su clave.
    api.post('/import/upload', async (req, res) => {
        const key = temporary(`importar-${randomUUID()}.zip`);
        res.json({ key, url: await uploadUrl(key, 'application/zip', 600) });
    });
    api.post('/import/stored/preview', async (req, res) =>
        res.json(await withStoredUpload(req.body?.key, previewBackup)));
    api.post('/import/stored', async (req, res) =>
        res.json(await importing(() => withStoredUpload(req.body?.key, (file) => restore(req, file)))));
}

module.exports = { transferRoutes };
