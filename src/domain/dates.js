// Las fechas son cadenas YYYY-MM-DD y los meses YYYY-MM, sin conversiones de zona horaria.
function isDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

const isMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value));

function today(timezone) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
}

function addMonths(month, delta) {
    const [year, number] = month.split('-').map(Number);
    return new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7);
}

function lastMonths(month, count) {
    return Array.from({ length: count }, (_, i) => addMonths(month, i - count + 1));
}

module.exports = { isDate, isMonth, today, addMonths, lastMonths };
