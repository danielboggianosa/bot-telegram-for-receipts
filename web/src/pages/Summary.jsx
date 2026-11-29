import { byId, money, useData } from '../lib';
import { Bar, Status } from '../ui';

export default function Summary({ month, currency }) {
  const { data, error } = useData([`/analytics?month=${month}&currency=${currency}`, '/categories']);
  if (!data) return <Status error={error} />;
  const [report, categories] = data;
  const names = byId(categories);
  const show = (cents) => money(cents, currency);
  const change = report.previousExpense
    ? Math.round(((report.expense - report.previousExpense) / report.previousExpense) * 100)
    : null;
  const trendMax = Math.max(...report.trend.flatMap((t) => [t.expense, t.income]), 1);

  return (
    <>
      <section className="tiles">
        <div className="card"><span>Gastos</span><strong>{show(report.expense)}</strong>
          <small>{change === null ? 'Sin datos del mes anterior' : `${change > 0 ? '+' : ''}${change}% frente al mes anterior`}</small></div>
        <div className="card"><span>Ingresos</span><strong>{show(report.income)}</strong></div>
        <div className="card"><span>Balance</span><strong>{show(report.income - report.expense)}</strong></div>
      </section>

      <section className="card">
        <h2>Gastos por categoría</h2>
        {!report.byCategory.length && <p className="muted">No hay gastos confirmados este mes.</p>}
        {report.byCategory.map((c) => (
          <div className="row" key={c.categoryId}>
            <div><b>{names.get(c.categoryId)?.name || 'Sin categoría'}</b>
              <span>{show(c.total)} <small className="muted">(antes {show(c.previous)})</small></span></div>
            <Bar value={c.total} max={report.byCategory[0].total} />
          </div>
        ))}
      </section>

      <section className="card">
        <h2>Últimos 6 meses</h2>
        {report.trend.map((t) => (
          <div className="row" key={t.month}>
            <div><b>{t.month}</b><span>Gastos {show(t.expense)} · Ingresos {show(t.income)}</span></div>
            <Bar value={t.expense} max={trendMax} />
            <Bar value={t.income} max={trendMax} level="income" />
          </div>
        ))}
      </section>

      <div className="columns">
        <section className="card">
          <h2>Comercios con más gasto</h2>
          {!report.topMerchants.length && <p className="muted">Sin datos.</p>}
          <ul>{report.topMerchants.map((m) => (
            <li key={m.merchant}><span>{m.merchant} <small className="muted">×{m.count}</small></span><b>{show(m.total)}</b></li>
          ))}</ul>
        </section>
        <section className="card">
          <h2>Gastos recurrentes</h2>
          {!report.recurring.length && <p className="muted">Se detectan tras 3 meses con montos similares.</p>}
          <ul>{report.recurring.map((r) => (
            <li key={r.merchant}><span>{r.merchant} <small className="muted">{r.months} meses</small></span><b>{show(r.typicalAmount)}</b></li>
          ))}</ul>
        </section>
      </div>
    </>
  );
}
