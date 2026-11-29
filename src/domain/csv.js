// CSV para hojas de cálculo. Los textos que empiezan como una fórmula se neutralizan,
// porque vienen de recibos y Excel podría ejecutarlos.
function cell(value) {
    if (value === null || value === undefined) return '';
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// La marca BOM permite que Excel reconozca los acentos.
const toCsv = (columns, rows) =>
    `﻿${[columns, ...rows.map((row) => columns.map((c) => row[c]))].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

module.exports = { toCsv };
