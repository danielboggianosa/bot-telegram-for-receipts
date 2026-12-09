const { ValidationError } = require('../domain/validation');

// Lee el texto de un PDF con la posición de cada palabra, agrupado en líneas de arriba abajo.
// La contraseña (si el banco protege el PDF) solo se usa para abrirlo; no se guarda.
async function readPdfLines(buffer, password = '') {
    const { getDocumentProxy } = await import('unpdf');
    let pdf;
    try {
        pdf = await getDocumentProxy(new Uint8Array(buffer), { password: password || undefined });
    } catch (error) {
        if (error?.name === 'PasswordException') {
            throw new ValidationError(password ? 'La contraseña del PDF no es correcta' : 'El PDF tiene contraseña: escríbela para abrirlo');
        }
        throw new ValidationError('No pude abrir el PDF');
    }
    const lines = [];
    for (let p = 1; p <= pdf.numPages; p += 1) {
        const { items } = await (await pdf.getPage(p)).getTextContent();
        const rows = [];
        for (const item of items) {
            const s = item.str.trim();
            if (!s) continue;
            const y = item.transform[5];
            let row = rows.find((r) => Math.abs(r.y - y) <= 2);
            if (!row) rows.push(row = { y, words: [] });
            row.words.push({ x: item.transform[4], s });
        }
        rows.sort((a, b) => b.y - a.y);
        for (const row of rows) lines.push(row.words.sort((a, b) => a.x - b.x));
    }
    await pdf.cleanup?.();
    if (!lines.length) throw new ValidationError('El PDF no tiene texto (parece escaneado). Descarga el estado de cuenta en CSV o Excel.');
    return lines;
}

module.exports = { readPdfLines };
