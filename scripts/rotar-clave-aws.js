// Crea una clave nueva para el usuario de la app y la guarda en .env sin mostrarla.
// No desactiva ni borra la anterior: se hace después de comprobar que la nueva funciona.
//   node scripts/rotar-clave-aws.js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const USER = 'recibos-bot-app';
const PROFILE = process.env.PERFIL || 'cuevatech_dev';
const FILE = process.env.ENV_FILE || path.join(__dirname, '..', '.env');

const aws = (...args) => {
    const result = spawnSync('aws', ['iam', ...args, '--user-name', USER, '--profile', PROFILE, '--output', 'json'],
        { encoding: 'utf8', timeout: 60_000 });
    // La salida estándar puede contener el secreto: nunca se muestra.
    if (result.status !== 0) throw new Error(String(result.stderr || result.error?.message || 'Falló AWS').trim());
    return result.stdout ? JSON.parse(result.stdout) : null;
};

function main() {
    let text = fs.readFileSync(FILE, 'utf8');
    for (const name of ['AWS_API_KEY', 'AWS_API_SECRET']) {
        if ((text.match(new RegExp(`^${name}=.*$`, 'gm')) || []).length !== 1) {
            throw new Error(`.env debe tener exactamente una línea ${name}=. No se creó nada.`);
        }
    }
    fs.accessSync(FILE, fs.constants.W_OK);
    const current = aws('list-access-keys').AccessKeyMetadata;
    if (current.length >= 2) throw new Error('El usuario ya tiene 2 claves (el máximo). No se creó nada.');

    const { AccessKeyId: id, SecretAccessKey: secret } = aws('create-access-key').AccessKey;
    try {
        text = text.replace(/^AWS_API_KEY=.*$/m, () => `AWS_API_KEY=${id}`)
            .replace(/^AWS_API_SECRET=.*$/m, () => `AWS_API_SECRET=${secret}`);
        // Escritura completa o nada, con permisos solo para tu usuario.
        const temporary = `${FILE}.nuevo`;
        fs.writeFileSync(temporary, text, { mode: 0o600 });
        fs.renameSync(temporary, FILE);
    } catch (error) {
        aws('delete-access-key', '--access-key-id', id);
        throw new Error(`No se pudo guardar en .env; la clave nueva se eliminó. ${error.code || ''}`);
    }
    console.log(`Clave nueva guardada en .env (termina en ${id.slice(-4)}).`);
    for (const key of current) console.log(`Clave anterior, todavía ${key.Status}: ${key.AccessKeyId}`);
}

try {
    main();
} catch (error) {
    console.error(error.message);
    process.exit(1);
}
