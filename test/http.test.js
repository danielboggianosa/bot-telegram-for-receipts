const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/api');

// Rutas que se protegen antes de tocar la base: Telegram y la tarea diaria.
async function withServer(options, run) {
    const server = createApp({ panelToken: '', timezone: 'America/Lima', ...options }).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        await run(base);
    } finally {
        server.close();
    }
}

const fakeBot = { telegram: { sendMessage: async () => ({}) }, handleUpdate: async () => {} };
const secret = 'x'.repeat(40);

test('aviso diario: apagado sin bot o sin secreto', async () => {
    await withServer({ cronSecret: secret }, async (base) => {
        assert.equal((await fetch(`${base}/api/cron/notices`)).status, 404);
    });
    await withServer({ webhook: { bot: fakeBot, secret, defer: () => {} }, cronSecret: 'corto' }, async (base) => {
        assert.equal((await fetch(`${base}/api/cron/notices`)).status, 404);
    });
});

test('aviso diario: rechaza una clave incorrecta', async () => {
    await withServer({ webhook: { bot: fakeBot, secret, defer: () => {} }, cronSecret: secret }, async (base) => {
        assert.equal((await fetch(`${base}/api/cron/notices`)).status, 401);
        const wrong = await fetch(`${base}/api/cron/notices`, { headers: { Authorization: `Bearer ${'y'.repeat(40)}` } });
        assert.equal(wrong.status, 401);
    });
});

test('webhook de Telegram: exige el secreto y un mensaje válido', async () => {
    await withServer({ webhook: { bot: fakeBot, secret, defer: () => {} } }, async (base) => {
        const post = (headers, body) => fetch(`${base}/api/telegram/webhook`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
        });
        assert.equal((await post({}, { update_id: 1 })).status, 401);
        assert.equal((await post({ 'x-telegram-bot-api-secret-token': 'otro' }, { update_id: 1 })).status, 401);
        assert.equal((await post({ 'x-telegram-bot-api-secret-token': secret }, { nada: true })).status, 400);
    });
    await withServer({ webhook: { bot: null, secret, defer: () => {} } }, async (base) => {
        const response = await fetch(`${base}/api/telegram/webhook`, { method: 'POST' });
        assert.equal(response.status, 404);
    });
});
