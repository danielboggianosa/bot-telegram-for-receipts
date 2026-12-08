import { byId, dayMonth, money, useData } from '../lib';
import { Bar, Stat, Status } from '../ui';
import { PeriodHeader } from './PayPeriod';
import DailyChart from './DailyChart';

export default function Summary({ month, currency, period, goTo }) {
  const range = period ? `period=${period.id}` : `month=${month}`;
  const { data, error } = useData([`/analytics?${range}&currency=${currency}`, '/categories']);
  const unit = period ? 'periodo' : 'mes';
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
      {period && (
        <PeriodHeader period={period}>
          {['due', 'overdue'].includes(period.countdown.phase)
            && <button type="button" onClick={() => goTo('Presupuestos')}>Confirmar mi pago</button>}
        </PeriodHeader>
      )}
      <section className="tiles">
        <Stat tone="primary" icon="receipt" label="Gastos" value={show(report.expense)}>
          <small>{change === null ? `Sin datos del ${unit} anterior` : `${change > 0 ? '+' : ''}${change}% frente al ${unit} anterior`}</small>
        </Stat>
        <Stat tone="success" icon="arrow-trend-up" label="Ingresos" value={show(report.income)} />
        <Stat tone="info" icon="scale-balanced" label="Balance" value={show(report.income - report.expense)} />
      </section>

      <DailyChart daily={report.daily} byCategory={report.byCategory} names={names} currency={currency} unit={unit} />

      <section className="card">
        <h2>Gastos por categoría</h2>
        {!report.byCategory.length && <p className="muted">No hay gastos confirmados en este {unit}.</p>}
        {report.byCategory.map((c) => (
          <div className="row" key={c.categoryId}>
            <div><b>{names.get(c.categoryId)?.name || 'Sin categoría'}</b>
              <span>{show(c.total)} <small className="muted">(antes {show(c.previous)})</small></span></div>
            <Bar value={c.total} max={report.byCategory[0].total} />
          </div>
        ))}
      </section>

      <section className="card">
        <h2>{period ? 'Periodos de sueldo' : 'Últimos 6 meses'}</h2>
        {report.trend.map((t) => (
          <div className="row" key={t.month}>
            <div><b>{t.until ? `${dayMonth(t.month)} – ${dayMonth(t.until)}` : t.month}</b><span>Gastos {show(t.expense)} · Ingresos {show(t.income)}</span></div>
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
          <h2>Recurrentes detectados</h2>
          {!report.recurring.length && <p className="muted">Se detectan tras 3 meses con montos similares.</p>}
          <ul>{report.recurring.map((r) => (
            <li key={r.merchant}><span>{r.merchant} <small className="muted">{r.months} meses</small></span><b>{show(r.typicalAmount)}</b></li>
          ))}</ul>
        </section>
      </div>
    </>
  );
}
