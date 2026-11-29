// Uso: node src/scripts/restore.js <respaldo.zip> [--images]
const mongoose = require('mongoose');
const { config } = require('../config');
const { restoreBackup } = require('../services/restore');
const { uploadImage } = require('../services/storage');

async function main() {
    const [path, ...flags] = process.argv.slice(2);
    if (!path) throw new Error('Indica la ruta del archivo .zip');
    await mongoose.connect(config.mongoUri);
    const result = await restoreBackup(path, { uploadImage: flags.includes('--images') ? uploadImage : undefined });
    console.log('Datos restaurados:', result.counts);
    if (flags.includes('--images')) console.log('Imágenes:', result.images.uploaded, 'subidas,', result.images.failed.length, 'con error', result.images.failed);
}

main()
    .catch((error) => {
        console.error(`No se pudo restaurar: ${error.message}`);
        process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
