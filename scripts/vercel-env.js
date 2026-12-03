// Copia a Vercel (solo Production) las variables que la app en la nube comparte con tu .env.
// No muestra ningún valor. No incluye MONGODB_URI, PANEL_TOKEN ni TELEGRAM_WEBHOOK_SECRET: en la nube son otros.
//   node scripts/vercel-env.js            revisa qué se enviaría
//   node scripts/vercel-env.js --enviar   lo envía
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const dotenv = require('dotenv');

const NAMES = ['BOT_TOKEN', 'ALLOWED_TELEGRAM_IDS', 'APP_TIMEZONE', 'AWS_API_KEY', 'AWS_API_SECRET', 'AWS_REGION',
    'AWS_BUCKET', 'AWS_FOLDER', 'OPENAI_SECRET', 'OPENAI_MODEL', 'OPENAI_MAX_TOKENS'];
const DEFAULTS = { APP_TIMEZONE: 'America/Lima' };

const root = path.join(__dirname, '..');
const env = dotenv.parse(fs.readFileSync(path.join(root, '.env')));
const values = NAMES.map((name) => [name, env[name] || DEFAULTS[name] || '']);
const missing = values.filter(([, value]) => !value).map(([name]) => name);
if (missing.length) {
    console.error(`Faltan en .env: ${missing.join(', ')}. No se envió nada.`);
    process.exit(1);
}
if (process.argv[2] !== '--enviar') {
    console.log(`Se enviarían ${NAMES.length} variables a Production:\n  ${NAMES.join('\n  ')}\nPara enviarlas añade --enviar`);
    process.exit(0);
}
let failed = 0;
for (const [name, value] of values) {
    // El valor viaja por la entrada estándar: no queda en la línea de comandos ni en el historial.
    const result = spawnSync('vercel', ['env', 'add', name, '--environment', 'production', '--sensitive'],
        { cwd: root, input: value, encoding: 'utf8', timeout: 60_000 });
    if (result.status === 0) console.log(`OK     ${name}`);
    else {
        failed += 1;
        const reason = String(result.stderr || result.error?.message || '').split(value).join('[oculto]').trim();
        console.log(`FALLÓ  ${name}: ${reason.split('\n').slice(-3).join(' ')}`);
    }
}
console.log(failed ? `${failed} sin enviar.` : 'Todas enviadas.');
process.exit(failed ? 1 : 0);
