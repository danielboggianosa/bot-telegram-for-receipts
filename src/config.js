require('dotenv').config({ quiet: true });

const env = process.env;

function mongoUri() {
    if (env.MONGODB_URI) return env.MONGODB_URI;
    const user = encodeURIComponent(env.MONGODB_USER || '');
    const password = encodeURIComponent(env.MONGODB_PASSWORD || '');
    return `mongodb+srv://${user}:${password}@${env.MONGODB_HOST}/${env.MONGODB_DATABASE}?retryWrites=true&w=majority`;
}

const config = {
    // En la nube no hay procesos permanentes ni disco que se conserve. CLOUD_MODE=1 lo reproduce en pruebas.
    cloud: env.VERCEL === '1' || env.CLOUD_MODE === '1',
    // BOT_MODE=off evita que esta instalación consulte a Telegram.
    botMode: env.BOT_MODE || 'polling',
    webhookSecret: env.TELEGRAM_WEBHOOK_SECRET || '',
    // Vercel lo envía al ejecutar las tareas programadas (vercel.json → crons).
    cronSecret: env.CRON_SECRET || '',
    botToken: env.BOT_TOKEN,
    allowedTelegramIds: (env.ALLOWED_TELEGRAM_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
    panelToken: env.PANEL_TOKEN || '',
    port: Number(env.PORT) || 3000,
    timezone: env.APP_TIMEZONE || 'America/Lima',
    backupDir: env.BACKUP_DIR || 'backups',
    mongoUri: mongoUri(),
    aws: {
        accessKeyId: env.AWS_API_KEY,
        secretAccessKey: env.AWS_API_SECRET,
        region: env.AWS_REGION,
        bucket: env.AWS_BUCKET,
        folder: env.AWS_FOLDER,
        // Solo para pruebas con un almacenamiento compatible con S3.
        endpoint: env.AWS_ENDPOINT || '',
    },
    openAi: {
        apiKey: env.OPENAI_SECRET,
        model: env.OPENAI_MODEL || 'gpt-4o-mini',
        maxTokens: Number(env.OPENAI_MAX_TOKENS) || 8000,
    },
};

module.exports = { config };
