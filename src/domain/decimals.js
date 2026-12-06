// Mongo guarda montos como Decimal128; en JSON salen como {"$numberDecimal": "..."} y el panel no puede mostrarlos.
const isDecimal = (value) => value?._bsontype === 'Decimal128' || (value && typeof value === 'object' && '$numberDecimal' in value);

function plainDecimals(value) {
    if (isDecimal(value)) return Number(value.toString === Object.prototype.toString ? value.$numberDecimal : value.toString());
    if (Array.isArray(value)) return value.map(plainDecimals);
    if (value && typeof value === 'object' && !(value instanceof Date) && value.constructor === Object) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plainDecimals(v)]));
    }
    return value;
}

module.exports = { plainDecimals };
