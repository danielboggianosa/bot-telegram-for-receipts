const { isDate } = require('./dates');
const { addDays } = require('./cycle');

// Interpreta lo que el usuario escribe en Telegram: «35.50 restaurantes BCP almuerzo con cliente».
// Lo que no se reconoce como monto, fecha, categoría o cuenta queda como descripción.

const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Palabra completa, aunque lleve tildes o signos alrededor.
const wordPattern = (words) => new RegExp(`(^|[^a-z0-9])(${words})(?=$|[^a-z0-9])`, 'g');

// Palabras que delatan la categoría aunque no se escriba su nombre. Solo se usan si esa categoría existe.
const KEYWORDS = {
    alimentacion: ['supermercado', 'mercado', 'bodega', 'minimarket', 'tottus', 'plaza vea', 'wong', 'metro', 'makro', 'vivanda', 'mass', 'tambo', 'oxxo', 'verduras', 'frutas', 'pan', 'panaderia'],
    restaurantes: ['restaurante', 'almuerzo', 'cena', 'desayuno', 'menu', 'cafe', 'cafeteria', 'starbucks', 'pizza', 'pollo', 'chifa', 'cevicheria', 'delivery', 'rappi', 'pedidosya', 'kfc', 'mcdonalds', 'bembos'],
    transporte: ['taxi', 'uber', 'cabify', 'didi', 'indrive', 'bus', 'micro', 'combi', 'metropolitano', 'pasaje', 'gasolina', 'combustible', 'grifo', 'peaje', 'estacionamiento', 'cochera'],
    vivienda: ['alquiler', 'renta', 'mantenimiento', 'condominio'],
    servicios: ['luz', 'agua', 'internet', 'telefono', 'celular', 'movistar', 'claro', 'entel', 'bitel', 'gas', 'cable', 'sedapal', 'enel', 'luz del sur', 'calidda'],
    salud: ['farmacia', 'botica', 'inkafarma', 'mifarma', 'medico', 'doctor', 'clinica', 'consulta', 'medicinas', 'dentista', 'analisis'],
    educacion: ['colegio', 'universidad', 'curso', 'libro', 'libros', 'matricula', 'pension'],
    ropa: ['ropa', 'zapatillas', 'zapatos', 'polo', 'camisa', 'pantalon'],
    entretenimiento: ['cine', 'netflix', 'spotify', 'disney', 'hbo', 'concierto', 'entradas', 'juego', 'videojuego'],
    tecnologia: ['laptop', 'computadora', 'cargador', 'audifonos', 'mouse', 'teclado'],
};

const STOPWORDS = new Set(['con', 'en', 'de', 'del', 'por', 'para', 'a', 'y', 'al', 'pague', 'pago', 'cuenta', 'tarjeta']);

// Montos: 35, 35.50, 35,50, 1,200.50 y sumas o restas como 20+15.5.
const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const PREFIX = String.raw`(us\$|\$|s\/\.?|usd|pen)?\s*`;
const SUFFIX = String.raw`(?:\s*(soles|sol|dolares|dolar|usd|pen))?`;
const AMOUNT = new RegExp(`(^|[^\\w/.,-])${PREFIX}((?:${NUMBER})(?:\\s*[+-]\\s*(?:${NUMBER}))*)${SUFFIX}(?=$|[^\\w/])`);

function numberCents(text) {
    const value = /,\d{3}/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.');
    return Math.round(Number(value) * 100);
}

// Suma los términos en céntimos para evitar errores de redondeo.
function evaluate(expression) {
    const terms = expression.replace(/\s+/g, '').match(/[+-]?[^+-]+/g) || [];
    return terms.reduce((total, term) => {
        const sign = term.startsWith('-') ? -1 : 1;
        return total + sign * numberCents(term.replace(/^[+-]/, ''));
    }, 0);
}

function currencyOf(prefix = '', suffix = '') {
    const marks = `${prefix} ${suffix}`;
    if (/us\$|\$|usd|dolar/.test(marks)) return 'USD';
    if (/s\/|pen|sol/.test(marks)) return 'PEN';
    return null;
}

function findDate(text, today) {
    const iso = text.match(/(^|\s)(\d{4}-\d{2}-\d{2})(?=$|\s|[,.;])/);
    if (iso && isDate(iso[2])) return { date: iso[2], match: iso[2] };

    const short = text.match(/(^|\s)(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?=$|\s|[,.;])/);
    if (short) {
        const [, , day, month, rawYear] = short;
        const pad = (n) => String(n).padStart(2, '0');
        let year = rawYear ? Number(rawYear.length === 2 ? `20${rawYear}` : rawYear) : Number(today.slice(0, 4));
        let date = `${year}-${pad(month)}-${pad(day)}`;
        // Sin año, una fecha futura se entiende del año pasado.
        if (!rawYear && date > today) {
            year -= 1;
            date = `${year}-${pad(month)}-${pad(day)}`;
        }
        if (isDate(date)) return { date, match: short[0].trim() };
    }

    const words = { anteayer: -2, ayer: -1, hoy: 0 };
    for (const [word, delta] of Object.entries(words)) {
        if (wordPattern(word).test(text)) return { date: addDays(today, delta), match: word };
    }
    return null;
}

// Devuelve la categoría solo si hay una única candidata: primero por nombre y luego por palabra clave.
function findCategory(text, categories) {
    const byName = categories.map((c) => {
        const name = plain(c.name);
        // Acepta singular y plural: «restaurante» para «Restaurantes».
        const stem = name.length > 5 ? name.replace(/s$/, '') : name;
        const found = text.match(wordPattern(`${escape(name)}|${escape(stem)}(?:es|s)?`));
        return found ? { category: c, match: found[0].replace(/^[^a-z0-9]/, ''), by: 'name' } : null;
    }).filter(Boolean);
    if (byName.length === 1) return byName[0];
    if (byName.length > 1) return null;

    const byKeyword = categories.filter((c) => {
        const words = KEYWORDS[plain(c.name)];
        return words && wordPattern(words.map(escape).join('|')).test(text);
    });
    return byKeyword.length === 1 ? { category: byKeyword[0], match: null, by: 'keyword' } : null;
}

// Cuenta por su nombre o por los últimos dígitos de la tarjeta («*1234», «tarjeta 1234»).
function findAccount(text, accounts) {
    const active = accounts.filter((a) => !a.archived);
    const byName = active.filter((a) => plain(a.name).trim() && wordPattern(escape(plain(a.name).trim())).test(text));
    if (byName.length === 1) return { account: byName[0], match: plain(byName[0].name).trim() };

    const digits = text.match(/(?:\*|tarjeta\s+|terminada en\s+)(\d{4})\b/);
    if (digits) {
        const byCard = active.filter((a) => a.last4 === digits[1]);
        if (byCard.length === 1) return { account: byCard[0], match: digits[0] };
    }

    const byMethod = active.filter((a) => (a.paymentMethods || [])
        .some((m) => plain(m).trim() && wordPattern(escape(plain(m).trim())).test(text)));
    if (byMethod.length === 1) {
        const method = byMethod[0].paymentMethods.find((m) => wordPattern(escape(plain(m).trim())).test(text));
        return { account: byMethod[0], match: plain(method).trim() };
    }
    return null;
}

function tidy(text) {
    const words = text.replace(/[,;:|]+/g, ' ').replace(/\s+-\s+/g, ' ').replace(/\s+/g, ' ').trim().split(' ');
    while (words.length && STOPWORDS.has(plain(words[0]))) words.shift();
    while (words.length && STOPWORDS.has(plain(words.at(-1)))) words.pop();
    return words.join(' ').replace(/^[\s.\-–]+|[\s\-–]+$/g, '');
}

// Quita del texto original (con tildes) el fragmento equivalente al encontrado en la versión sin tildes.
function cut(original, normalized, fragment) {
    if (!fragment) return { original, normalized };
    const at = normalized.indexOf(fragment);
    if (at < 0) return { original, normalized };
    const end = at + fragment.length;
    return {
        original: `${original.slice(0, at)} ${original.slice(end)}`,
        normalized: `${normalized.slice(0, at)} ${normalized.slice(end)}`,
    };
}

/**
 * @returns {{ amount: number|null, currency: string|null, date: string|null, category: object|null,
 *   categoryBy: string|null, account: object|null, description: string }}
 */
function parseText(input, { categories = [], accounts = [], today }) {
    // Las tildes se quitan carácter por carácter, así las posiciones coinciden con el original.
    let original = String(input || '').normalize('NFC').trim().replace(/\s+/g, ' ');
    let normalized = Array.from(original, (ch) => plain(ch) || ' ').join('');
    if (normalized.length !== original.length) {
        original = normalized;
    }
    const result = { amount: null, currency: null, date: null, category: null, categoryBy: null, account: null };

    const date = findDate(normalized, today);
    if (date) {
        result.date = date.date;
        ({ original, normalized } = cut(original, normalized, date.match));
    }

    const amount = normalized.match(AMOUNT);
    if (amount) {
        const cents = evaluate(amount[3]);
        if (cents > 0) {
            result.amount = cents;
            result.currency = currencyOf(amount[2], amount[4]);
            ({ original, normalized } = cut(original, normalized, amount[0].slice(amount[1].length)));
        }
    }

    const account = findAccount(normalized, accounts);
    if (account) {
        result.account = account.account;
        ({ original, normalized } = cut(original, normalized, account.match));
    }

    const category = findCategory(normalized, categories);
    if (category) {
        result.category = category.category;
        result.categoryBy = category.by;
        ({ original, normalized } = cut(original, normalized, category.match));
    }

    return { ...result, description: tidy(original) };
}

// Elige categorías por nombre aproximado, para «/presupuesto alimen» o «/pague movistar».
function matchByName(items, query, nameOf = (i) => i.name) {
    const wanted = plain(query).trim();
    if (!wanted) return [];
    const exact = items.filter((i) => plain(nameOf(i)).trim() === wanted);
    if (exact.length) return exact;
    return items.filter((i) => {
        const name = plain(nameOf(i));
        return name.includes(wanted) || wanted.includes(name.trim());
    });
}

module.exports = { parseText, matchByName, plain };
