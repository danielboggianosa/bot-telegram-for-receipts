require('dotenv').config({ quiet: true });

const env = process.env;

function mongoUri() {
    if (env.MONGODB_URI) return env.MONGODB_URI;
    const user = encodeURIComponent(env.MONGODB_USER || '');
    const password = encodeURIComponent(env.MONGODB_PASSWORD || '');
    return `mongodb+srv://${user}:${password}@${env.MONGODB_HOST}/${env.MONGODB_DATABASE}?retryWrites=true&w=majority`;
}

const config = {
    botToken: env.BOT_TOKEN,
    allowedTelegramIds: (env.ALLOWED_TELEGRAM_IDS || '').split(',').map((s) => s.trim()).filter(Boolean),
    panelToken: env.PANEL_TOKEN || '',
    port: Number(env.PORT) || 3000,
    timezone: env.APP_TIMEZONE || 'America/Lima',
    mongoUri: mongoUri(),
    aws: {
        accessKeyId: env.AWS_API_KEY,
        secretAccessKey: env.AWS_API_SECRET,
        region: env.AWS_REGION,
        bucket: env.AWS_BUCKET,
        folder: env.AWS_FOLDER,
    },
    openAi: {
        apiKey: env.OPENAI_SECRET,
        model: env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: Number(env.OPENAI_TEMPERATURE) || 0,
        maxTokens: Number(env.OPENAI_MAX_TOKENS) || 2000,
    },
};

module.exports = { config };
