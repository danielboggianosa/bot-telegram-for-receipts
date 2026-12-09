const { ExchangeRate } = require('../models');

// Tipo de cambio de referencia del día (dólar → sol), de una fuente pública sin clave.
// Es el promedio del mercado: el banco usa el suyo, así que el disponible calculado es aproximado.
const SOURCE = 'https://open.er-api.com/v6/latest/USD';

async function fetchUsdPen() {
    const response = await fetch(SOURCE, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    const data = await response.json();
    const rate = Number(data?.rates?.PEN);
    return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/**
 * Devuelve `rates(from, to)` → `{ rate, date }` o null. Busca el tipo de cambio de hoy una vez al día;
 * si la fuente falla, usa el último guardado (con su fecha, para que se vea que es antiguo).
 */
async function loadRates(today, fetchRate = fetchUsdPen) {
    let latest = await ExchangeRate.findOne({ base: 'USD', quote: 'PEN' }).sort({ date: -1 }).lean();
    if (!latest || latest.date < today) {
        const rate = await fetchRate().catch(() => null);
        if (rate) {
            latest = await ExchangeRate.findOneAndUpdate({ base: 'USD', quote: 'PEN', date: today },
                { rate, source: SOURCE }, { upsert: true, returnDocument: 'after' }).lean();
        }
    }
    return (from, to) => {
        if (!latest) return null;
        if (from === 'USD' && to === 'PEN') return { rate: latest.rate, date: latest.date };
        if (from === 'PEN' && to === 'USD') return { rate: 1 / latest.rate, date: latest.date };
        return null;
    };
}

module.exports = { loadRates };
