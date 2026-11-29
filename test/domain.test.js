const test = require('node:test');
const assert = require('node:assert/strict');
const { toCents, normalizeCurrency } = require('../src/domain/money');
const { validateTransaction } = require('../src/domain/validation');
const { parseUsage, usageReport } = require('../src/domain/usage');
const { toCsv } = require('../src/domain/csv');
const { recurringReport, matchRecurring } = require('../src/domain/recurring');
const { budgetCycle, countdown, periodsOverlap, toDated } = require('../src/domain/cycle');
const { isDate, addMonths } = require('../src/domain/dates');
const { normalizeReceipt, receiptTotalCents, isAmbiguousPayment, matchAccount } = require('../src/domain/receipt');
const { accountBalances, accountStatement, creditStatus, budgetProgress, analyze } = require('../src/domain/finance');

const tx = (over) => ({ type: 'expense', status: 'confirmed', currency: 'PEN', amount: 1000, date: '2026-11-10', merchant: '', categoryId: 'food', ...over });

test('montos, monedas y fechas', () => {
    assert.equal(toCents('S/ 1,234.56'), 123456);
    assert.equal(toCents(0.1 + 0.2), 30);
    assert.equal(toCents(''), null);
    assert.equal(normalizeCurrency('Dólares (USD)'), 'USD');
    assert.equal(normalizeCurrency('Soles (PEN)'), 'PEN');
    assert.equal(isDate('2026-02-30'), false);
    assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('recibos', () => {
    const receipt = normalizeReceipt({ totals: { total_sale: '1,200.50' }, payment: { method: 'Yape', currency: 'soles' } });
    assert.equal(receiptTotalCents(receipt), 120050);
    assert.equal(isAmbiguousPayment(receipt), true);
    const accounts = [
        { _id: 'a', currency: 'PEN', last4: '1111', paymentMethods: ['visa'] },
        { _id: 'b', currency: 'PEN', last4: '', paymentMethods: ['visa'] },
    ];
    assert.equal(matchAccount(accounts, { card: '**** 1111' }, 'PEN')._id, 'a');
    assert.equal(matchAccount(accounts, { method: 'Visa' }, 'PEN'), null, 'coincidencia ambigua');
});

test('saldos: transferencias y pendientes', () => {
    const accounts = [{ _id: 'a', initialBalance: 10000 }, { _id: 'b', initialBalance: 0 }];
    const balances = accountBalances(accounts, [
        tx({ accountId: 'a' }),
        tx({ accountId: 'a', type: 'transfer', amount: 3700, toAccountId: 'b', toAmount: 1000 }),
        tx({ accountId: 'a', status: 'pending', amount: 999 }),
        tx({ accountId: 'b', type: 'income', amount: 500 }),
    ]);
    assert.deepEqual([...balances.values()], [5300, 1500]);
});

test('estado de cuenta: saldo arrastrado y transferencias entrantes', () => {
    const statement = accountStatement({ _id: 'b', initialBalance: 1000 }, [
        tx({ accountId: 'b', date: '2026-10-31', amount: 200 }),
        tx({ accountId: 'a', toAccountId: 'b', type: 'transfer', amount: 3700, toAmount: 1000, date: '2026-11-02' }),
        tx({ accountId: 'b', date: '2026-11-03', amount: 300 }),
        tx({ accountId: 'b', date: '2026-11-04', status: 'pending' }),
        tx({ accountId: 'a', date: '2026-11-04' }),
        tx({ accountId: 'b', date: '2026-12-01' }),
    ], '2026-11');
    assert.deepEqual([statement.opening, statement.inflow, statement.outflow, statement.closing], [800, 1000, 300, 1500]);
    assert.deepEqual(statement.entries.map((e) => [e.change, e.balance]), [[-300, 1500], [1000, 1800]]);
});

test('línea de crédito: usado y disponible', () => {
    const card = { kind: 'card', creditLimit: 100000 };
    assert.deepEqual(creditStatus(card, -30000), { limit: 100000, used: 30000, available: 70000, level: 'ok' });
    assert.equal(creditStatus(card, -120000).available, -20000);
    assert.equal(creditStatus(card, -120000).level, 'exceeded');
    assert.deepEqual([creditStatus(card, 5000).used, creditStatus(card, 5000).available], [0, 105000]);
    assert.equal(creditStatus({ kind: 'bank' }, -1), null);
    assert.equal(creditStatus({ kind: 'card' }, -1), null);
});

test('ajustes de saldo: cambian el saldo, no los análisis', () => {
    const list = [tx({ type: 'adjustment', accountId: 'a', amount: 500 }), tx({ type: 'adjustment', accountId: 'a', amount: -200 })];
    assert.equal(accountBalances([{ _id: 'a', initialBalance: 1000 }], list).get('a'), 1300);
    assert.equal(accountStatement({ _id: 'a', initialBalance: 1000 }, list, '2026-11').closing, 1300);
    const report = analyze(list, '2026-11', 'PEN');
    assert.deepEqual([report.expense, report.income], [0, 0]);
});

test('división por categorías: un movimiento, varios presupuestos', () => {
    const split = tx({ amount: 1000, categoryId: null, merchant: 'Wong', accountId: 'a',
        splits: [{ categoryId: 'food', amount: 700 }, { categoryId: 'home', amount: 300 }] });
    const report = analyze([split], '2026-11', 'PEN');
    assert.equal(report.expense, 1000);
    assert.deepEqual(report.byCategory.map((c) => [c.categoryId, c.total]), [['food', 700], ['home', 300]]);
    assert.deepEqual([report.topMerchants[0].total, report.topMerchants[0].count], [1000, 1]);
    const progress = budgetProgress(
        ['food', 'home'].map((categoryId) => ({ _id: categoryId, categoryId, currency: 'PEN', amount: 1000 })),
        [split], '2026-11');
    assert.deepEqual(progress.map((p) => p.spent), [700, 300]);
    assert.equal(accountBalances([{ _id: 'a', initialBalance: 5000 }], [split]).get('a'), 4000);
});

test('división por categorías: reglas', () => {
    const accounts = new Map();
    const part = (categoryId, amount) => ({ categoryId, amount });
    const check = (splits, over) => () => validateTransaction(tx({ splits, ...over }), accounts);
    assert.doesNotThrow(check([part('a', 600), part('b', 400)]));
    assert.throws(check([part('a', 600), part('b', 300)]), /sumar el monto total/);
    assert.throws(check([part('a', 1000)]), /al menos dos/);
    assert.throws(check([part('a', 500), part('a', 500)]), /No repitas/);
    assert.throws(check([part('a', 1100), part('b', -100)]), /mayor que cero/);
    assert.throws(check([part('a', 500), part(null, 500)]), /necesita una categoría/);
    assert.throws(check([part('a', 500), part('b', 500)], { type: 'adjustment', accountId: 'x' }), /se pueden dividir/);
});

test('consumo de tokens: por mes, global y promedio por recibo', () => {
    const parsed = parseUsage({ prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500,
        completion_tokens_details: { reasoning_tokens: 200 }, prompt_tokens_details: { cached_tokens: 100 } });
    assert.deepEqual(parsed, { input: 1000, output: 500, total: 1500, cached: 100, reasoning: 200 });
    assert.equal(parseUsage(undefined).total, 0);
    const report = usageReport([
        { ...parsed, date: '2026-11-02', model: 'm', status: 'saved' },
        { ...parsed, date: '2026-11-03', model: 'm', status: 'unreadable' },
        { ...parsed, date: '2026-10-03', model: 'm', status: 'saved' },
    ], '2026-11');
    assert.deepEqual([report.global.calls, report.global.total, report.month.total, report.averagePerReceipt], [3, 4500, 3000, 1500]);
    assert.deepEqual(report.byMonth.map((m) => m.key), ['2026-11', '2026-10']);
});

test('CSV: escapa separadores y neutraliza fórmulas, sin tocar números negativos', () => {
    const csv = toCsv(['a', 'b'], [{ a: '=HYPERLINK("x")', b: -5 }, { a: 'uno, "dos"\nsalto', b: null }]);
    assert.equal(csv, '\uFEFFa,b\r\n"\'=HYPERLINK(""x"")",-5\r\n"uno, ""dos""\nsalto",\r\n');
});

test('calculadora de montos del panel', async () => {
    const { amountToCents } = await import('../web/src/amount.js');
    const cases = { '3+4+5': 1200, ' 10.50 + 0.1+0.2 ': 1080, '1,200+300.5': 150050, '3*4.5+1': 1450, '2 x 3': 600,
        '10/4': 250, '20-5': 1500, '5-8': -300, '12': 1200, '.5': 50 };
    for (const [text, cents] of Object.entries(cases)) assert.equal(amountToCents(text), cents, text);
    for (const text of ['', '3+', '+3', '3,50', '3++4', 'abc', '1/0', '0/0', '2**3', '(1+2)', 'alert(1)', '1e5']) {
        assert.equal(amountToCents(text), null, text);
    }
});

test('recurrentes: estado mes a mes y vínculo de recibos', () => {
    const plan = (over) => ({ _id: 'n', name: 'Netflix', currency: 'PEN', amount: 4000, startMonth: '2026-09', endMonth: null, ...over });
    const plans = [plan(), plan({ _id: 'g', name: 'Gimnasio', amount: 9000 }), plan({ _id: 'v', name: 'Viejo', endMonth: '2026-10' })];
    const list = [
        tx({ recurringId: 'n', amount: 4500, date: '2026-11-03' }),
        tx({ recurringId: 'g', date: '2026-11-04', status: 'pending' }),
        tx({ recurringId: 'n', date: '2026-10-03', amount: 4000 }),
    ];
    const report = recurringReport(plans, list, '2026-11');
    assert.deepEqual(report.items.map((i) => [i.id, i.status, i.paid]), [['n', 'paid', 4500], ['g', 'review', 0]]);
    assert.deepEqual(report.totals, [{ currency: 'PEN', count: 2, paidCount: 1, expected: 13000, paid: 4500, pending: 9000 }]);
    assert.equal(report.months.length, 6);
    const netflix = report.history.find((r) => r.id === 'n').months;
    assert.deepEqual(netflix.slice(-3).map((m) => [m.active, m.status]), [[true, 'due'], [true, 'paid'], [true, 'paid']]);
    assert.equal(netflix[0].active, false);

    const receipt = { merchant: ' netflix ', currency: 'PEN', date: '2026-12-03' };
    assert.equal(matchRecurring(plans, list, receipt)._id, 'n');
    assert.equal(matchRecurring(plans, list, { ...receipt, date: '2026-11-09' }), null, 'ya pagado');
    assert.equal(matchRecurring(plans, list, { ...receipt, currency: 'USD' }), null);
    assert.equal(matchRecurring([plan(), plan({ _id: 'otro' })], [], receipt), null, 'ambiguo');
});

test('los recurrentes se suman a lo proyectado', () => {
    const plan = (over) => ({ _id: 'p1', name: 'Luz', categoryId: 'food', currency: 'PEN', amount: 300, startMonth: '2026-01', endMonth: null, ...over });
    const progress = budgetProgress(
        [{ _id: 'b', categoryId: 'food', currency: 'PEN', amount: 1000 }],
        [tx({ amount: 900 }), tx({ amount: 50, categoryId: 'fun', recurringId: 'p2' }),
            tx({ amount: 70, categoryId: null, recurringId: 'p3' }), tx({ amount: 999, categoryId: null })],
        '2026-11',
        [plan(), plan({ _id: 'p2', categoryId: 'fun', amount: 50 }), plan({ _id: 'p3', categoryId: null, amount: 70 }),
            plan({ _id: 'p4', endMonth: '2026-10', amount: 5000 }), plan({ _id: 'p5', startMonth: '2026-12', amount: 5000 }),
            plan({ _id: 'p6', currency: 'USD', amount: 20 })],
    );
    const find = (categoryId, currency = 'PEN') => progress.find((p) => p.categoryId === categoryId && p.currency === currency);
    assert.deepEqual([find('food').base, find('food').recurring, find('food').limit, find('food').spent, find('food').level],
        [1000, 300, 1300, 900, 'ok']);
    assert.deepEqual([find('fun').id, find('fun').limit, find('fun').spent, find('fun').level], [null, 50, 50, 'ok']);
    assert.deepEqual([find(null).limit, find(null).spent], [70, 70]);
    assert.deepEqual([find('food', 'USD').limit, find('food', 'USD').spent], [20, 0]);
    assert.equal(progress.length, 4);
});

test('ciclos por fecha: duración, mes corto, contador y fin', () => {
    const cycle = (budget, month, today) => budgetCycle(budget, month, today);
    const mid = { startDate: '2026-11-15', endDate: null };
    assert.deepEqual(cycle(mid, '2026-11', '2026-11-29'), { start: '2026-11-15', end: '2026-12-14', days: 30, last: false });
    assert.equal(cycle(mid, '2026-12').days, 31);
    assert.deepEqual([cycle(mid, '2026-12', '2026-12-05').start, cycle(mid, '2026-12').start], ['2026-11-15', '2026-12-15']);
    assert.equal(cycle(mid, '2026-10'), null);
    assert.deepEqual([cycle({ startDate: '2026-01-31' }, '2026-01').end, cycle({ startDate: '2026-01-31' }, '2026-02').start,
        cycle({ startDate: '2026-01-31' }, '2026-02').end], ['2026-02-27', '2026-02-28', '2026-03-30']);
    assert.equal(cycle({}, '2026-11').days, 30);

    const current = cycle(mid, '2026-11', '2026-11-29');
    assert.deepEqual(countdown(current, '2026-11-29'), { phase: 'current', daysLeft: 16 });
    assert.equal(countdown(current, '2026-12-14').daysLeft, 1);
    assert.deepEqual(countdown(current, '2026-11-10'), { phase: 'upcoming', daysLeft: 5 });
    assert.equal(countdown(current, '2026-12-15').phase, 'closed');

    const ending = cycle({ startDate: '2026-11-15', endDate: '2026-11-20' }, '2026-11');
    assert.deepEqual([ending.end, ending.days, ending.last], ['2026-11-20', 6, true]);
    assert.equal(periodsOverlap({ endDate: '2026-11-14' }, mid), false);
    assert.equal(periodsOverlap({ endDate: '2026-11-15' }, mid), true);
    assert.deepEqual(toDated({ startMonth: '2026-11', endMonth: '2027-02' }), { startDate: '2026-11-01', endDate: '2027-02-28' });
});

test('cada presupuesto cuenta lo gastado y los recurrentes de su ciclo', () => {
    const budget = { _id: 'b', categoryId: 'food', currency: 'PEN', amount: 1000, startDate: '2026-11-15', endDate: null };
    const list = ['2026-11-14', '2026-11-15', '2026-12-14', '2026-12-15'].map((date, i) => tx({ date, amount: 10 ** i }));
    const plan = { _id: 'p', name: 'Luz', categoryId: 'food', currency: 'PEN', amount: 300, day: 5, startMonth: '2026-01' };
    const [line] = budgetProgress([budget], list, '2026-11', [plan], '2026-11-29');
    assert.deepEqual([line.spent, line.base, line.recurring, line.limit], [110, 1000, 300, 1300]);
    assert.equal(budgetProgress([budget], list, '2026-12', [], '2026-12-20')[0].spent, 1000);
});

test('ningún cobro recurrente se pierde ni se cuenta dos veces por los ciclos', () => {
    const budget = (over) => ({ _id: 'b', categoryId: 'food', currency: 'PEN', amount: 1000, startDate: '2026-11-15', endDate: null, ...over });
    const plan = (over) => ({ _id: 'p', name: 'Internet', categoryId: 'food', currency: 'PEN', amount: 100, day: 5, startMonth: '2026-01', ...over });
    const summary = (lines) => lines.map((l) => [l.id, l.base, l.recurring, l.spent]);
    const view = (budgets, month, today, list = []) => summary(budgetProgress(budgets, list, month, [plan()], today));

    // Primer ciclo: el cobro del 5 de noviembre es anterior al presupuesto y va aparte.
    const paid = [tx({ date: '2026-11-05', amount: 100, recurringId: 'p' }), tx({ date: '2026-11-06', amount: 999 })];
    assert.deepEqual(view([budget()], '2026-11', '2026-11-29', paid), [['b', 1000, 100, 0], [null, 0, 100, 100]]);
    // El mes siguiente no lo repite: el 5 de diciembre está en el primer ciclo y el 5 de enero en el segundo.
    assert.deepEqual(view([budget()], '2026-12'), [['b', 1000, 100, 0]]);

    // Presupuesto que viene de antes: el 5 de noviembre pertenece al ciclo de octubre.
    const older = budget({ startDate: '2026-09-15' });
    assert.deepEqual(view([older], '2026-11', '2026-11-29'), [['b', 1000, 100, 0]]);
    // Si termina el 14 de noviembre, noviembre no vuelve a sumar lo que ya está en el ciclo de octubre.
    const ended = budget({ startDate: '2026-09-15', endDate: '2026-11-14' });
    assert.deepEqual(view([ended], '2026-10'), [['b', 1000, 100, 0]]);
    assert.deepEqual(view([ended], '2026-11'), []);

    // Hueco entre dos presupuestos: el cobro sin cobertura aparece aparte.
    const gap = [budget({ _id: 'a', startDate: '2026-09-15', endDate: '2026-11-01' }), budget()];
    assert.deepEqual(view(gap, '2026-11', '2026-11-29'), [['b', 1000, 100, 0], [null, 0, 100, 0]]);

    // Presupuesto que aún no empieza, visto hoy: los cobros del mes siguen visibles.
    assert.deepEqual(view([budget({ startDate: '2026-11-03' })], '2026-11', '2026-11-01'), [[null, 0, 100, 0]]);
});

test('presupuestos separan moneda, mes y estado', () => {
    const [progress] = budgetProgress(
        [{ _id: '1', categoryId: 'food', currency: 'PEN', amount: 1000 }],
        [tx({ amount: 800 }), tx({ currency: 'USD' }), tx({ date: '2026-10-01' }), tx({ status: 'pending' }), tx({ type: 'transfer' })],
        '2026-11',
    );
    assert.equal(progress.spent, 800);
    assert.equal(progress.level, 'warning');
});

test('análisis y gastos recurrentes', () => {
    const report = analyze([
        ...['2026-09-05', '2026-10-05', '2026-11-05'].map((date) => tx({ date, merchant: 'Netflix', amount: 4490 })),
        ...['2026-09-01', '2026-10-01', '2026-11-01'].map((date, i) => tx({ date, merchant: 'Tienda', amount: (i + 1) * 5000 })),
        tx({ type: 'transfer', amount: 99999 }),
    ], '2026-11', 'PEN');
    assert.equal(report.expense, 19490);
    assert.equal(report.previousExpense, 14490);
    assert.equal(report.trend.length, 6);
    assert.deepEqual(report.recurring.map((r) => r.merchant), ['Netflix']);
});
