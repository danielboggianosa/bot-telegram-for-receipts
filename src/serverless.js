// Entrada para plataformas sin servidor: no abre puertos ni consulta a Telegram.
const mongoose = require('mongoose');
const { waitUntil } = require('@vercel/functions');
const { config } = require('./config');
const { connectDatabase } = require('./db');
const { createApp } = require('./api');
const { createBot } = require('./bot');
const { errorText } = require('./domain/redact');

// La conexión se reutiliza mientras la instancia siga viva. Si falla, el siguiente intento empieza de cero.
let ready;
const connect = () => {
    ready ||= connectDatabase(config.mongoUri, { maxPoolSize: 5, serverSelectionTimeoutMS: 10_000 })
        .catch(async (error) => {
            ready = null;
            await mongoose.disconnect().catch(() => {});
            throw error;
        });
    return ready;
};

const bot = config.botToken ? createBot() : null;
const app = createApp({
    ...config,
    webhook: { bot, secret: config.webhookSecret, defer: waitUntil },
});

module.exports = async (req, res) => {
    try {
        await connect();
    } catch (error) {
        console.error('No se pudo conectar a la base:', errorText(error));
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ error: 'La base de datos no está disponible' }));
    }
    return app(req, res);
};
