// En presupuestos, gráficos y análisis un gasto compartido cuenta solo por tu parte.
// Los saldos de las cuentas siguen usando el monto completo, que es lo que salió.

// Personas que deben parte de un gasto. Acepta el formato antiguo (`shared`, una sola persona).
const sharesOf = (t) => (t.shares?.length ? t.shares : t.shared ? [t.shared] : []);
const owedTotal = (t) => sharesOf(t).reduce((total, s) => total + s.amount, 0);

// Reparte un monto en partes iguales entre `people` personas más tú; el redondeo queda en tu parte.
const equalShare = (total, people) => (people > 0 ? Math.floor(total / (people + 1)) : 0);

function ownShare(t) {
    const owed = t.type === 'expense' ? owedTotal(t) : 0;
    if (!owed) return t;
    const amount = Math.max(0, t.amount - owed);
    if (!t.splits?.length) return { ...t, amount };
    // Cada categoría baja en proporción; lo que sobra del redondeo va a la última.
    let left = amount;
    const splits = t.splits.map((s, i) => {
        const part = i === t.splits.length - 1 ? left : Math.round((s.amount * amount) / t.amount);
        left -= part;
        return { ...s, amount: part };
    });
    return { ...t, amount, splits };
}

// El ingreso que registra una devolución no es un ingreso tuyo: solo compensa el gasto.
const isRefund = (t) => t.type === 'income' && Boolean(t.sharedOf);

// Movimientos confirmados listos para presupuestos y análisis.
const forSpending = (list) => list.filter((t) => t.status === 'confirmed' && !isRefund(t)).map(ownShare);

// Los movimientos históricos solo cuentan para el análisis del pasado.
const live = (list) => list.filter((t) => !t.historical);

module.exports = { ownShare, isRefund, forSpending, live, sharesOf, owedTotal, equalShare };
