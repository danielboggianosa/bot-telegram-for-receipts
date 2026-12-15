const { createHash } = require('crypto');
const mongoose = require('mongoose');
const yauzl = require('yauzl');
const { OPTIONAL, COLLECTIONS, FORMAT, VERSION, imageEntry, readCollections } = require('./backup');
const { DEFAULT_CATEGORIES, migrateShares } = require('../models');
const { toDated } = require('../domain/cycle');

const { EJSON } = mongoose.mongo.BSON;

// Límites por archivo ya descomprimido, para no agotar la memoria con un ZIP malicioso.
const MAX_DATA = 100 * 1024 * 1024;
const MAX_IMAGE = 20 * 1024 * 1024;
// Las rutas de imágenes del respaldo se usan como claves en S3.
const isImageKey = (key) => typeof key === 'string' && /^[\w\-./]{1,300}\.jpe?g$/i.test(key)
    && !key.startsWith('/') && !key.split('/').includes('..');

class BackupError extends Error {}
const ensure = (condition, message) => {
    if (!condition) throw new BackupError(message);
};

// Abre el ZIP y devuelve una función para leer cada archivo por su ruta.
async function openZip(path) {
    const entries = new Map();
    let zip;
    try {
        zip = await yauzl.openPromise(path, { lazyEntries: true, autoClose: false });
        for await (const entry of zip.eachEntry()) entries.set(entry.fileName, entry);
    } catch {
        zip?.close();
        throw new BackupError('El archivo no es un ZIP válido');
    }
    const read = async (name, limit = MAX_DATA) => {
        const entry = entries.get(name);
        if (!entry) return null;
        ensure(entry.uncompressedSize <= limit, `${name} es demasiado grande`);
        const chunks = [];
        for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk);
        return Buffer.concat(chunks);
    };
    return { read, close: () => zip.close() };
}

// Valida todo el contenido antes de que se escriba algo.
async function loadBackup(zip) {
    let manifest;
    try {
        manifest = JSON.parse((await zip.read('manifest.json')).toString());
    } catch {
        throw new BackupError('El archivo no es un respaldo de Mis finanzas');
    }
    ensure(manifest?.format === FORMAT && manifest.version === VERSION, 'El archivo no es un respaldo compatible');

    const data = {};
    for (const name of Object.keys(COLLECTIONS)) {
        const json = await zip.read(`datos/${name}.json`);
        if (!json && !manifest.checksums?.[name] && OPTIONAL.includes(name)) {
            data[name] = [];
            continue;
        }
        ensure(json && createHash('sha256').update(json).digest('hex') === manifest.checksums?.[name],
            `El archivo datos/${name}.json falta o está dañado`);
        data[name] = EJSON.parse(json.toString(), { relaxed: false });
        ensure(Array.isArray(data[name]), `datos/${name}.json no es válido`);
    }
    // Los respaldos anteriores guardaban los periodos por mes.
    data.budgets = data.budgets.map(toDated);
    const keys = [...new Set(data.receipts.map((r) => r.image_key).filter(Boolean))];
    ensure(keys.every(isImageKey), 'El respaldo tiene rutas de imagen no válidas');
    return { manifest, data, keys };
}

// Vacía significa sin registros propios: las categorías iniciales no cuentan.
async function destinationIsEmpty() {
    for (const [name, model] of Object.entries(COLLECTIONS)) {
        if (name !== 'categories' && await model.collection.countDocuments()) return false;
    }
    const defaults = Object.values(DEFAULT_CATEGORIES).flat();
    return !await COLLECTIONS.categories.collection.countDocuments({ name: { $nin: defaults } });
}

async function replaceCollections(data) {
    for (const [name, model] of Object.entries(COLLECTIONS)) {
        await model.init();
        await model.collection.deleteMany({});
        if (data[name].length) await model.collection.insertMany(data[name]);
    }
    // Un respaldo antiguo trae los gastos compartidos con una sola persona.
    await migrateShares();
}

async function previewBackup(path) {
    const zip = await openZip(path);
    try {
        const { manifest, data, keys } = await loadBackup(zip);
        return {
            createdAt: manifest.createdAt,
            counts: Object.fromEntries(Object.entries(data).map(([name, list]) => [name, list.length])),
            referencedImages: keys.length,
            includedImages: manifest.images,
            destinationEmpty: await destinationIsEmpty(),
        };
    } finally {
        zip.close();
    }
}

// Sin `replace` solo escribe sobre una base vacía. `beforeReplace` guarda una copia de seguridad.
async function restoreBackup(path, { uploadImage, replace = false, beforeReplace } = {}) {
    const zip = await openZip(path);
    try {
        const { data, keys } = await loadBackup(zip);
        const empty = await destinationIsEmpty();
        ensure(empty || replace, 'La base de datos de destino ya tiene datos');
        const safetyCopy = !empty && beforeReplace ? await beforeReplace() : null;

        // Si algo falla se repone lo que había.
        const previous = await readCollections();
        try {
            await replaceCollections(data);
        } catch (error) {
            console.error('Falló la importación, se repone el estado anterior:', error.message);
            await replaceCollections(previous);
            throw new BackupError('No se pudo importar; se conservaron los datos anteriores');
        }

        const images = { uploaded: 0, failed: [] };
        if (uploadImage) {
            for (const key of keys) {
                try {
                    const image = await zip.read(imageEntry(key), MAX_IMAGE);
                    if (!image) throw new BackupError('no está en el respaldo');
                    await uploadImage(key, image);
                    images.uploaded += 1;
                } catch (error) {
                    images.failed.push({ key, error: error instanceof BackupError ? error.message : error.name });
                }
            }
        }
        const counts = Object.fromEntries(Object.entries(data).map(([name, list]) => [name, list.length]));
        return { counts, images, safetyCopy };
    } finally {
        zip.close();
    }
}

module.exports = { restoreBackup, previewBackup, BackupError };
