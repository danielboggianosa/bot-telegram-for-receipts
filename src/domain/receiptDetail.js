const { plainDecimals } = require('./decimals');
const { sumUsage } = require('./usage');

// Lo que el panel recibe al abrir un comprobante. Los montos se guardan como Decimal128
// y deben salir como números: si no, el visor del panel se rompe.
function receiptDetail(receipt, calls = []) {
    return plainDecimals({
        id: receipt.id,
        merchant: receipt.store?.name || '',
        number: receipt.invoice?.number || '',
        text: receipt.data_in_text || '',
        hasImage: Boolean(receipt.image_key),
        caption: receipt.caption || '',
        store: receipt.store || null,
        invoice: receipt.invoice || null,
        payment: receipt.payment || null,
        client: receipt.client || null,
        items: receipt.items || [],
        totals: receipt.totals || null,
        raw: receipt.raw || null,
        usage: calls.length ? sumUsage(calls) : null,
    });
}

module.exports = { receiptDetail };
