const yauzl = require('yauzl');
const { parseCsv } = require('../domain/statement');
const { ValidationError } = require('../domain/validation');

// Convierte un CSV o un Excel moderno (.xlsx) en filas de texto. El .xls antiguo no se admite.

const MAX_XML = 20 * 1024 * 1024;
const unescape = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const textOf = (xml) => unescape([...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
const columnIndex = (ref) => [...ref.replace(/\d/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

async function readXlsx(buffer) {
    let zip;
    try {
        zip = await yauzl.fromBufferPromise(buffer, { lazyEntries: true });
    } catch {
        throw new ValidationError('No pude abrir el archivo. Guárdalo como .xlsx o .csv e inténtalo otra vez.');
    }
    const entries = new Map();
    for await (const entry of zip.eachEntry()) entries.set(entry.fileName, entry);
    const read = async (name) => {
        const entry = entries.get(name);
        if (!entry) return '';
        if (entry.uncompressedSize > MAX_XML) throw new ValidationError('La hoja es demasiado grande');
        const chunks = [];
        for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk);
        return Buffer.concat(chunks).toString('utf8');
    };
    const shared = [...(await read('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
    // La primera hoja del libro.
    const sheetName = [...entries.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))[0];
    if (!sheetName) throw new ValidationError('El Excel no tiene hojas');
    const sheet = await read(sheetName);
    zip.close();
    const rows = [];
    for (const [, body] of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
        const row = [];
        for (const [, attrs, inner = ''] of body.matchAll(/<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1];
            const type = attrs.match(/t="(\w+)"/)?.[1];
            const raw = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
            let value = '';
            if (type === 's') value = shared[Number(raw)] ?? '';
            else if (type === 'inlineStr') value = textOf(inner);
            else if (raw !== undefined) value = unescape(raw);
            row[ref ? columnIndex(ref) : row.length] = String(value).trim();
        }
        if (row.some(Boolean)) rows.push(Array.from(row, (c) => c ?? ''));
    }
    return rows;
}

async function readSpreadsheet(buffer, filename = '') {
    const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
    if (isZip) return readXlsx(buffer);
    if (buffer[0] === 0xd0 && buffer[1] === 0xcf) {
        throw new ValidationError('Es un Excel antiguo (.xls). Ábrelo y guárdalo como .xlsx o .csv.');
    }
    if (/\.pdf$/i.test(filename) || buffer.subarray(0, 4).toString() === '%PDF') {
        throw new ValidationError('Por ahora solo leo CSV y Excel. Descarga el estado de cuenta en uno de esos formatos.');
    }
    // Algunos bancos exportan en Latin-1: si no es UTF-8 válido, se lee así.
    const utf8 = buffer.toString('utf8');
    return parseCsv(utf8.includes('�') ? buffer.toString('latin1') : utf8);
}

module.exports = { readSpreadsheet };
