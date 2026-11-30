const express = require('express');
const { TelegramUpdate } = require('../models');
const { errorText } = require('../domain/redact');
const { sameSecret } = require('./auth');

const MIN_SECRET = 32;

// Recibe los mensajes de Telegram. Responde enseguida y deja el trabajo en segundo plano con `defer`.
// `defer` debe mantener viva la función hasta que termine la promesa.
function telegramWebhook({ bot, secret, defer }) {
    const router = express.Router();
    const enabled = Boolean(bot) && secret.length >= MIN_SECRET;

    router.post('/', async (req, res) => {
        if (!enabled) return res.status(404).json({ error: 'No encontrado' });
        // Solo Telegram conoce el secreto con el que se registró el webhook.
        if (!sameSecret(req.get('x-telegram-bot-api-secret-token') || '', secret)) {
            return res.status(401).json({ error: 'No autorizado' });
        }
        const update = req.body;
        if (!Number.isSafeInteger(update?.update_id)) return res.status(400).json({ error: 'Mensaje no válido' });
        try {
            await TelegramUpdate.create({ _id: update.update_id });
        } catch (error) {
            // Repetido: ya se está procesando o se procesó.
            if (error.code === 11000) return res.json({ ok: true });
            throw error;
        }
        defer(Promise.resolve()
            .then(() => bot.handleUpdate(update))
            .catch((error) => console.error('No se pudo procesar el mensaje:', errorText(error))));
        return res.json({ ok: true });
    });

    return router;
}

module.exports = { telegramWebhook };
