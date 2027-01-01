const test = require('node:test');
const assert = require('node:assert/strict');
const { toCents, normalizeCurrency } = require('../src/domain/money');
const { validateTransaction } = require('../src/domain/validation');
const { parseUsage, usageReport } = require('../src/domain/usage');
const { toCsv } = require('../src/domain/csv');
const { recurringReport, periodRecurring, matchRecurring } = require('../src/domain/recurring');
const { nextExpected, periodViews, findPeriod, startError, seedBudgets, carryBudgets } = require('../src/domain/period');
const { budgetCycle, countdown, periodsOverlap, toDated } = require('../src/domain/cycle');
const { isDate, addMonths } = require('../src/domain/dates');
const { normalizeReceipt, receiptTotalCents, isAmbiguousPayment, matchAccount } = require('../src/domain/receipt');
const { accountBalances, accountStatement, creditStatus, budgetProgress, periodProgress, analyze } = require('../src/domain/finance');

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

const payPeriod = (id, start, over) => ({ _id: id, start, payDay: 28, budgets: [], ...over });

test('periodo por sueldo: fin estimado, contador, atraso y cierre en la fecha real', () => {
    assert.deepEqual([nextExpected('2026-11-28', 28), nextExpected('2026-11-26', 28), nextExpected('2026-12-01', 28),
        nextExpected('2027-01-29', 31)], ['2026-12-28', '2026-12-28', '2026-12-28', '2027-02-28']);

    const [open] = periodViews([payPeriod('a', '2026-11-28')], '2026-11-29');
    assert.deepEqual([open.end, open.expected, open.days, open.open], ['2026-12-27', '2026-12-28', 30, true]);
    assert.deepEqual(open.countdown, { phase: 'current', daysLeft: 29 });
    const late = periodViews([payPeriod('a', '2026-11-28')], '2026-12-30')[0];
    assert.deepEqual([late.end, late.countdown], ['2026-12-30', { phase: 'overdue', daysLeft: 2 }]);
    assert.equal(periodViews([payPeriod('a', '2026-11-28')], '2026-12-28')[0].countdown.phase, 'due');

    // Pagaron antes de lo esperado: el anterior se cierra la víspera, sin importar el orden de entrada.
    const views = periodViews([payPeriod('b', '2026-12-26'), payPeriod('a', '2026-11-28')], '2026-12-26');
    assert.deepEqual(views.map((v) => [v.id, v.start, v.end, v.open]), [['a', '2026-11-28', '2026-12-25', false], ['b', '2026-12-26', '2027-01-27', true]]);
    assert.deepEqual(['2026-11-27', '2026-11-28', '2026-12-25', '2026-12-26', '2027-05-01'].map((d) => findPeriod(views, d)?.id || null),
        [null, 'a', 'a', 'b', 'b']);
});

test('periodo por sueldo: fechas de pago válidas', () => {
    const periods = [payPeriod('a', '2026-11-28'), payPeriod('b', '2026-12-26')];
    assert.match(startError([], '2026-11-30', '2026-11-29'), /futuro/);
    assert.equal(startError([], '2026-11-28', '2026-11-29'), null);
    assert.match(startError(periods, '2026-12-27', '2027-02-01'), /posterior/);
    assert.equal(startError(periods, '2027-01-28', '2027-02-01'), null);
    assert.equal(startError(periods, '2026-12-28', '2027-02-01', 'b'), null, 'corregir el último');
    assert.match(startError(periods, '2026-12-20', '2027-02-01', 'a'), /anterior/);
    assert.match(startError(periods, '2026-12-01', '2027-02-01', 'b'), /posterior/);
});

test('periodo por sueldo: presupuestos iniciales y copia al siguiente', () => {
    const old = (categoryId, amount, startDate, endDate = null) => ({ categoryId, currency: 'PEN', amount, startDate, endDate });
    const seeded = seedBudgets([
        old('food', 100, '2026-11-01', '2026-11-30'), old('food', 800, '2026-12-01'),
        old('gift', 50, '2026-11-01', '2026-11-30'), old('past', 70, '2026-09-01', '2026-10-31'), old('later', 70, '2027-02-01'),
    ], { start: '2026-11-28', end: '2026-12-27' });
    assert.deepEqual(seeded.map((b) => [b.categoryId, b.amount, b.once]).sort(), [['food', 800, false], ['gift', 50, true]]);
    assert.deepEqual(carryBudgets(seeded.map((b) => ({ ...b, _id: 'x' }))), [{ categoryId: 'food', currency: 'PEN', amount: 800, once: false }]);
});

test('periodo por sueldo: gasto, recurrentes y pagos atrasados', () => {
    const plan = (id, categoryId, day, amount) => ({ _id: id, name: id, categoryId, currency: 'PEN', amount, day, startMonth: '2026-11' });
    const plans = [plan('luz', 'services', 6, 300), plan('movil', 'services', 28, 40), plan('nube', 'tech', 21, 10), plan('previo', 'tech', 29, 25)];
    const [view] = periodViews([payPeriod('a', '2026-11-28', { budgets: [
        { _id: 'b1', categoryId: 'services', currency: 'PEN', amount: 500 },
        { _id: 'b2', categoryId: 'late', currency: 'PEN', amount: 300, once: true },
    ] })], '2026-11-29');
    const list = [
        // Luz de noviembre pagada tarde con el sueldo nuevo, en otra categoría: no paga la de diciembre.
        tx({ date: '2026-11-29', categoryId: 'late', amount: 290, recurringId: 'luz' }),
        // Pagado antes del cobro: no se vuelve a proyectar.
        tx({ date: '2026-11-27', categoryId: 'tech', amount: 25, recurringId: 'previo' }),
        tx({ date: '2026-11-27', categoryId: 'services', amount: 999 }),
        tx({ date: '2026-11-30', categoryId: 'services', amount: 100 }),
        tx({ date: '2027-01-15', categoryId: 'services', amount: 5 }),
    ];
    const lines = periodProgress(view, list, plans);
    // El cobro «previo» del 29 de noviembre está en el periodo, pero ya se pagó antes: no suma.
    assert.deepEqual(lines.map((l) => [l.categoryId, l.base, l.recurring, l.spent]),
        [['services', 500, 340, 105], ['late', 300, 0, 290], ['tech', 0, 10, 0]]);

    const report = periodRecurring(plans, list, view);
    assert.deepEqual(report.items.map((i) => [i.id, i.due, i.status, i.paidBefore]), [
        ['movil', '2026-11-28', 'due', false], ['previo', '2026-11-29', 'paid', true],
        ['luz', '2026-12-06', 'due', false], ['nube', '2026-12-21', 'due', false]]);
    assert.deepEqual(report.totals.map((t) => [t.count, t.expected, t.pending]), [[3, 350, 350]]);

    // El cerrado solo cuenta hasta la víspera del siguiente pago.
    const [closed] = periodViews([payPeriod('a', '2026-11-28', { budgets: view.budgets }), payPeriod('b', '2026-12-28')], '2027-01-20');
    assert.equal(periodProgress(closed, list, plans)[0].spent, 100);
});

test('periodo atrasado de varios meses: no se salta cobros intermedios', () => {
    const plan = { _id: 'p', name: 'P', categoryId: 'food', currency: 'PEN', amount: 10, day: 5, startMonth: '2026-01' };
    const [view] = periodViews([payPeriod('a', '2026-11-28')], '2027-02-10');
    assert.deepEqual(periodRecurring([plan], [], view).items.map((i) => i.due), ['2026-12-05', '2027-01-05', '2027-02-05']);
});

test('análisis por periodo de sueldo', () => {
    const list = [tx({ date: '2026-11-27', amount: 1 }), tx({ date: '2026-11-28', type: 'income', amount: 5000 }),
        tx({ date: '2026-12-10', amount: 200 }), tx({ date: '2026-12-28', amount: 4 })];
    const report = analyze(list, '2026-12', 'PEN', [{ key: '2026-11-28', until: '2026-12-27', start: '2026-11-28', end: '2026-12-27' }]);
    assert.deepEqual([report.expense, report.income, report.previousExpense, report.trend.length], [200, 5000, 0, 1]);
});

test('gasto por día: todos los días del mes, total y por categoría', () => {
    const { dailySpending } = require('../src/domain/finance');
    const list = [
        tx({ date: '2026-11-03', amount: 1200, categoryId: 'food' }),
        tx({ date: '2026-11-03', amount: 500, categoryId: null }),
        tx({ date: '2026-11-30', amount: 1000, categoryId: null, splits: [{ categoryId: 'food', amount: 700 }, { categoryId: 'home', amount: 300 }] }),
        tx({ date: '2026-10-31', amount: 400 }),
    ];
    const daily = dailySpending(list, { start: '2026-11-01', end: '2026-11-31' });
    assert.equal(daily.length, 30);
    assert.deepEqual([daily[0].date, daily.at(-1).date], ['2026-11-01', '2026-11-30']);
    assert.deepEqual(daily[2], { date: '2026-11-03', total: 1700, categories: { food: 1200, none: 500 }, recurring: 0, recurringCategories: {} });
    assert.deepEqual(daily[3], { date: '2026-11-04', total: 0, categories: {}, recurring: 0, recurringCategories: {} });
    assert.deepEqual(daily[29].categories, { food: 700, home: 300 });
    assert.equal(daily.reduce((a, d) => a + d.total, 0), 2700);
});

test('gasto por día: separa los pagos recurrentes', () => {
    const { dailySpending } = require('../src/domain/finance');
    const [day] = dailySpending([
        tx({ date: '2026-11-01', amount: 90000, categoryId: 'home', recurringId: 'r1' }),
        tx({ date: '2026-11-01', amount: 2500, categoryId: 'food' }),
    ], { start: '2026-11-01', end: '2026-11-01' });
    assert.deepEqual([day.total, day.recurring, day.recurringCategories], [92500, 90000, { home: 90000 }]);
});

test('gasto por día: un periodo de sueldo muestra todos sus días', () => {
    const { dailySpending } = require('../src/domain/finance');
    const days = dailySpending([tx({ date: '2026-12-02', amount: 300 })], { start: '2026-11-28', end: '2026-12-03' });
    assert.deepEqual(days.map((d) => d.date), ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
    assert.equal(days[4].total, 300);
});

test('movimientos históricos: cuentan en el análisis, no en saldos ni presupuestos', () => {
    const { buildOverview } = require('../src/domain/overview');
    const old = tx({ date: '2026-11-10', amount: 5000, accountId: 'a', historical: true });
    const now = tx({ date: '2026-11-11', amount: 1000, accountId: 'a' });
    assert.equal(accountBalances([{ _id: 'a', initialBalance: 10000 }], [old, now]).get('a'), 9000);
    const [line] = budgetProgress([{ categoryId: 'food', currency: 'PEN', limit: 20000 }], [old, now], '2026-11');
    assert.equal(line.spent, 1000);
    const overview = buildOverview({ window: { start: '2026-11-01', end: '2026-11-30' }, today: '2026-11-20', currency: 'PEN', lines: [], transactions: [old, now] });
    assert.equal(overview.daily.reduce((a, d) => a + d.total, 0), 1000);
    assert.equal(analyze([old, now], '2026-11', 'PEN').expense, 6000);
});

test('línea compartida: la deuda en dólares se descuenta del disponible en soles', () => {
    const { creditStatuses } = require('../src/domain/finance');
    const pen = { _id: 'p', kind: 'card', currency: 'PEN', creditLimit: 160000 };
    const usd = { _id: 'u', kind: 'card', currency: 'USD', creditLimit: null, sharesLimitWith: 'p' };
    const other = { _id: 'o', kind: 'card', currency: 'PEN', creditLimit: 50000 };
    const balances = new Map([['p', -100000], ['u', -557], ['o', -1000]]);
    const rates = (from, to) => (from === 'USD' && to === 'PEN' ? { rate: 3.75, date: '2026-12-09' } : null);
    const credits = creditStatuses([pen, usd, other], balances, rates);
    const shared = credits.get('p');
    assert.equal(credits.get('u'), shared);
    assert.deepEqual([shared.limit, shared.used, shared.available], [160000, 102089, 57911]);
    assert.deepEqual(shared.shared.parts.map((p) => [p.currency, p.used, p.converted ?? null]), [['PEN', 100000, null], ['USD', 557, 2089]]);
    assert.deepEqual(shared.shared.rate, { from: 'USD', to: 'PEN', rate: 3.75, date: '2026-12-09' });
    assert.equal(credits.get('o').available, 49000);
    // Sin tipo de cambio no se inventa: se avisa y la deuda en dólares no se convierte.
    const without = creditStatuses([pen, usd], balances).get('p');
    assert.deepEqual([without.available, without.shared.missingRate], [60000, true]);
});

test('préstamos: lo pendiente sale del saldo y los pagos son transferencias', () => {
    const { loanStatus, accountBalances, LOAN_START } = require('../src/domain/finance');
    const loan = { _id: 'L', kind: 'loan', initialBalance: 0, loan: { direction: 'borrowed', with: 'BCP', principal: 300000, startDate: '2026-10-05', installments: 12, installmentAmount: 27000, dueDay: 5 } };
    const bank = { _id: 'B', kind: 'bank', initialBalance: 0 };
    const t = (over) => ({ type: 'transfer', status: 'confirmed', currency: 'PEN', ...over });
    const list = [
        t({ date: '2026-10-05', amount: 300000, accountId: 'L', toAccountId: 'B', note: LOAN_START }),
        t({ date: '2026-11-05', amount: 25000, accountId: 'B', toAccountId: 'L' }),
        t({ date: '2026-12-05', amount: 25000, accountId: 'B', toAccountId: 'L' }),
    ];
    const balances = accountBalances([loan, bank], list);
    const status = loanStatus(loan, balances.get('L'), list, '2026-12-14');
    assert.deepEqual([status.pending, status.paid, status.payments, status.installmentsLeft, status.nextDue], [250000, 50000, 2, 10, '2027-01-05']);
    // Si prestaste, lo pendiente es el saldo positivo y los pagos salen de la cuenta del préstamo.
    const lent = { ...loan, _id: 'P', loan: { ...loan.loan, direction: 'lent', principal: 10000, installmentAmount: null } };
    const back = [t({ date: '2026-12-01', amount: 10000, accountId: 'B', toAccountId: 'P', note: LOAN_START }), t({ date: '2026-12-10', amount: 4000, accountId: 'P', toAccountId: 'B' })];
    const s2 = loanStatus(lent, accountBalances([lent, bank], back).get('P'), back, '2026-12-14');
    assert.deepEqual([s2.pending, s2.paid, s2.payments, s2.settled], [6000, 4000, 1, false]);
});

test('fuera de presupuesto: solo la parte de categorías sin línea, y tu parte si fue compartido', () => {
    const { outsideAmounts } = require('../src/domain/finance');
    const lines = [{ categoryId: 'food', currency: 'PEN' }, { categoryId: 'tech', currency: 'USD' }];
    const e = (over) => ({ type: 'expense', status: 'confirmed', currency: 'PEN', date: '2026-12-10', ...over });
    const result = outsideAmounts([
        e({ _id: '1', categoryId: 'food', amount: 1000 }),
        e({ _id: '2', categoryId: 'bars', amount: 3000, shares: [{ with: 'Ana', amount: 1000 }] }),
        e({ _id: '3', categoryId: null, amount: 500 }),
        e({ _id: '4', categoryId: null, amount: 700, recurringId: 'r' }),
        e({ _id: '5', categoryId: null, amount: 4000, splits: [{ categoryId: 'food', amount: 1500 }, { categoryId: 'gifts', amount: 2500 }] }),
        e({ _id: '6', categoryId: 'tech', amount: 900 }),
        e({ _id: '7', categoryId: 'bars', amount: 800, historical: true }),
    ], lines);
    assert.deepEqual([...result.entries()].map(([id, v]) => [id, v.amount]), [['2', 2000], ['3', 500], ['5', 2500], ['6', 900]]);
    // En un gasto dividido solo queda fuera la parte de la categoría sin presupuesto, con su categoría.
    assert.deepEqual(result.get('5').parts, [{ categoryId: 'gifts', amount: 2500 }]);
    const both = outsideAmounts([e({ _id: '8', categoryId: null, amount: 1440,
        splits: [{ categoryId: 'clean', amount: 1190 }, { categoryId: 'care', amount: 250 }] })], lines);
    assert.deepEqual(both.get('8').parts, [{ categoryId: 'clean', amount: 1190 }, { categoryId: 'care', amount: 250 }]);
});

test('préstamos: un aplazamiento cambia el próximo pago hasta que pasa', () => {
    const { loanStatus } = require('../src/domain/finance');
    const loan = { _id: 'L', kind: 'loan', loan: { direction: 'borrowed', principal: 60000, startDate: '2026-12-01', dueDay: 28, nextPayment: '2027-02-15' } };
    const s = loanStatus(loan, -60000, [], '2027-01-01');
    assert.deepEqual([s.nextDue, s.deferred], ['2027-02-15', true]);
    const later = loanStatus(loan, -60000, [], '2027-02-16');
    assert.deepEqual([later.nextDue, later.deferred], ['2027-02-28', false]);
});

test('estado de cuenta: la fecha decide el mes y el registro decide el orden', () => {
    const { accountStatement } = require('../src/domain/finance');
    const t = (_id, date, createdAt) => ({ _id, date, createdAt, type: 'expense', status: 'confirmed', accountId: 'b', amount: 100 });
    const { entries } = accountStatement({ _id: 'b', initialBalance: 1000 }, [
        t('viejo', '2026-12-20', '2026-12-20T10:00:00Z'), t('tarde', '2026-12-05', '2026-12-21T10:00:00Z'),
        t('otroMes', '2026-11-30', '2026-12-22T10:00:00Z'),
    ], '2026-12');
    assert.deepEqual(entries.map((e) => [e._id, e.balance]), [['tarde', 700], ['viejo', 800]]);
});

test('presupuestos: el detalle trae los movimientos que suman, solo cuando se pide', () => {
    const { budgetProgress } = require('../src/domain/finance');
    const budgets = [{ _id: 'b', categoryId: 'c', currency: 'PEN', amount: 1000 }];
    const list = [
        { _id: '1', type: 'expense', status: 'confirmed', currency: 'PEN', date: '2026-12-02', amount: 300, categoryId: 'c' },
        { _id: '2', type: 'expense', status: 'confirmed', currency: 'PEN', date: '2026-12-03', amount: 500, splits: [{ categoryId: 'c', amount: 200 }, { categoryId: 'x', amount: 300 }] },
    ];
    const [line] = budgetProgress(budgets, list, '2026-12', [], null, true);
    assert.deepEqual([line.spent, line.movements.map((t) => t.amount).sort()], [500, [200, 300]]);
    // La parte de un gasto dividido no arrastra las demás categorías al gráfico.
    assert.ok(line.movements.every((t) => !t.splits && t.categoryId === 'c'));
    assert.equal(budgetProgress(budgets, list, '2026-12')[0].movements, undefined);
});
