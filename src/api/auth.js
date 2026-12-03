const { timingSafeEqual, createHash } = require('crypto');
const { AuthFailure } = require('../models');

const MAX_FAILURES = 20;
const WINDOW = 15 * 60 * 1000;
// Un panel público necesita una clave que no se pueda adivinar.
const MIN_CLOUD_TOKEN = 32;

const hash = (value) => createHash('sha256').update(String(value)).digest();
const sameSecret = (given, expected) => timingSafeEqual(hash(given), hash(expected));

// En Vercel la plataforma escribe esta cabecera; fuera de ella las cabeceras no son de fiar.
const clientIp = (req, cloud) => (cloud
    && String(req.get('x-vercel-forwarded-for') || req.get('x-forwarded-for') || '').split(',')[0].trim())
    || req.socket.remoteAddress || 'desconocida';

// Exige la clave del panel y frena a quien falla muchas veces desde la misma dirección.
function panelAuth({ panelToken, cloud }) {
    const usable = Boolean(panelToken) && (!cloud || panelToken.length >= MIN_CLOUD_TOKEN);
    if (panelToken && !usable) console.warn(`PANEL_TOKEN debe tener al menos ${MIN_CLOUD_TOKEN} caracteres en la nube.`);

    return async (req, res, next) => {
        const id = hash(clientIp(req, cloud)).toString('hex');
        const record = await AuthFailure.findById(id).lean();
        const active = record && record.expiresAt > new Date();
        if (active && record.count >= MAX_FAILURES) {
            res.set('Retry-After', String(Math.ceil((record.expiresAt - Date.now()) / 1000)));
            return res.status(429).json({ error: 'Demasiados intentos fallidos. Espera unos minutos.' });
        }
        const token = (req.get('authorization') || '').replace(/^Bearer /, '');
        if (usable && sameSecret(token, panelToken)) return next();
        if (token) {
            if (record && !active) await AuthFailure.deleteOne({ _id: id, expiresAt: record.expiresAt });
            await AuthFailure.updateOne({ _id: id },
                { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + WINDOW) } }, { upsert: true })
                .catch((error) => { if (error.code !== 11000) throw error; });
        }
        return res.status(401).json({ error: 'Clave incorrecta' });
    };
}

module.exports = { panelAuth, sameSecret };
