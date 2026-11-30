const mongoose = require('mongoose');
const { migrate, seedCategories } = require('./models');
const { withLock } = require('./services/locks');

// Conecta y deja la base lista. Los índices únicos deben existir antes de recibir peticiones.
async function connectDatabase(uri, options) {
    await mongoose.connect(uri, options);
    await Promise.all(Object.values(mongoose.models).filter((m) => m.modelName !== 'Budget').map((m) => m.init()));
    // Varias instancias pueden arrancar a la vez: solo una migra y crea las categorías.
    await withLock('startup', async () => {
        await migrate();
        await seedCategories();
    }, { waitMs: 30_000 });
}

module.exports = { connectDatabase };
