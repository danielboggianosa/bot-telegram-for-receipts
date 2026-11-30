const { randomUUID } = require('crypto');
const { setTimeout: sleep } = require('timers/promises');
const { Lock } = require('../models');

class BusyError extends Error {}

// Intenta tomar el candado: solo se logra si no existe o si ya venció.
async function acquire(key, owner, ttlMs) {
    try {
        await Lock.updateOne({ _id: key, expiresAt: { $lt: new Date() } },
            { owner, expiresAt: new Date(Date.now() + ttlMs) }, { upsert: true });
        return true;
    } catch (error) {
        if (error.code === 11000) return false;
        throw error;
    }
}

// Ejecuta `task` sin que otra instancia use la misma clave a la vez.
// Espera hasta `waitMs`. El candado se renueva mientras dura la tarea y vence solo si el proceso muere.
async function withLock(key, task, { waitMs = 15_000, ttlMs = 30_000, busy = 'Hay otra operación en curso. Vuelve a intentarlo.' } = {}) {
    const owner = randomUUID();
    const deadline = Date.now() + waitMs;
    while (!await acquire(key, owner, ttlMs)) {
        if (Date.now() >= deadline) throw new BusyError(busy);
        await sleep(100 + Math.random() * 100);
    }
    const renewal = setInterval(() => {
        Lock.updateOne({ _id: key, owner }, { expiresAt: new Date(Date.now() + ttlMs) }).exec().catch(() => {});
    }, ttlMs / 3);
    try {
        return await task();
    } finally {
        clearInterval(renewal);
        await Lock.deleteOne({ _id: key, owner });
    }
}

module.exports = { withLock, BusyError };
