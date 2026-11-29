// Consumo de tokens que informa OpenAI en cada respuesta.
function parseUsage(usage) {
    const input = usage?.prompt_tokens || 0;
    const output = usage?.completion_tokens || 0;
    return {
        input,
        output,
        total: usage?.total_tokens || input + output,
        // Ya están incluidos en entrada y salida: no se suman al total.
        cached: usage?.prompt_tokens_details?.cached_tokens || 0,
        reasoning: usage?.completion_tokens_details?.reasoning_tokens || 0,
    };
}

function sumUsage(entries) {
    const empty = { calls: 0, input: 0, output: 0, total: 0, cached: 0, reasoning: 0 };
    return entries.reduce((sum, e) => {
        for (const field of ['input', 'output', 'total', 'cached', 'reasoning']) sum[field] += e[field] || 0;
        sum.calls += 1;
        return sum;
    }, empty);
}

// Promedio de tokens de las llamadas que terminaron en un recibo guardado.
function usageReport(entries, month) {
    const group = (list, keyOf) => [...new Set(list.map(keyOf))]
        .map((k) => ({ key: k, ...sumUsage(list.filter((e) => keyOf(e) === k)) }));
    const inMonth = entries.filter((e) => e.date.startsWith(month));
    const saved = entries.filter((e) => e.status === 'saved');
    return {
        global: sumUsage(entries),
        month: sumUsage(inMonth),
        averagePerReceipt: saved.length ? Math.round(sumUsage(saved).total / saved.length) : 0,
        byModel: group(entries, (e) => e.model),
        byMonth: group(entries, (e) => e.date.slice(0, 7)).sort((a, b) => b.key.localeCompare(a.key)),
    };
}

module.exports = { parseUsage, sumUsage, usageReport };
