// Los errores de red de Telegram incluyen el token en la dirección: nunca debe llegar a los registros.
const redact = (text) => String(text).replace(/bot\d+:[\w-]+/g, 'bot[TOKEN]');
const errorText = (error) => redact(error?.stack || error?.message || error);

module.exports = { redact, errorText };
