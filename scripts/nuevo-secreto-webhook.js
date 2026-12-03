// Genera el secreto del webhook y lo guarda igual en Vercel (Production) y en .env, sin mostrarlo.
// Después hay que volver a desplegar y registrar el webhook.
//   node scripts/nuevo-secreto-webhook.js
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const { spawnSync } = require('child_process');

const NAME = 'TELEGRAM_WEBHOOK_SECRET';
const root = path.join(__dirname, '..');
const file = process.env.ENV_FILE || path.join(root, '.env');
const secret = randomBytes(32).toString('hex');

const text = fs.readFileSync(file, 'utf8');
const line = new RegExp(`^${NAME}=.*$`, 'gm');
if ((text.match(line) || []).length > 1) {
    console.error(`.env tiene varias líneas ${NAME}. Deja solo una. No se cambió nada.`);
    process.exit(1);
}
// Primero Vercel: si falla, .env queda como estaba.
const result = spawnSync('vercel', ['env', 'add', NAME, '--environment', 'production', '--sensitive', '--force'],
    { cwd: root, input: secret, encoding: 'utf8', timeout: 60_000 });
if (result.status !== 0) {
    console.error(`Vercel no lo guardó: ${String(result.stderr || result.error?.message || '').split(secret).join('[oculto]').trim()}`);
    process.exit(1);
}
const entry = `${NAME}=${secret}`;
const updated = text.match(line) ? text.replace(line, entry) : `${text.replace(/\n?$/, '\n')}${entry}\n`;
fs.writeFileSync(`${file}.nuevo`, updated, { mode: 0o600 });
fs.renameSync(`${file}.nuevo`, file);
console.log('Secreto nuevo guardado en Vercel y en .env.');
