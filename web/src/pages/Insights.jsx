import { useState } from 'react';
import { byId, dayMonth, money, todayDate, useData } from '../lib';
import { Bar, Status } from '../ui';

const monthName = (month) => new Intl.DateTimeFormat('es-PE', { month: 'short', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

// Cambio del último mes frente al promedio de los anteriores.
function Change({ last, average, show }) {
  if (!average) return <span className="muted">—</span>;
  const diff = last - average;
  const percent = Math.round((diff / average) * 100);
  return <span className={diff > 0 ? 'error' : 'positive'} title={`Promedio anterior: ${show(average)}`}>{diff > 0 ? '▲' : '▼'} {Math.abs(percent)}%</span>;
}

export default function Insights({ currency }) {
  const year = todayDate().slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(todayDate());
  const { data, error } = useData([`/insights?currency=${currency}&from=${from}&to=${to}`, '/categories']);
  if (!data) return <Status error={error} />;
  const [insights, categories] = data;
  const names = byId(categories);
  const show = (cents) => money(cents, currency);
  const topMerchant = insights.merchants[0]?.total || 0;

  return (
    <>
      <section className="card">
        <h2>Por comercio</h2>
        <div className="filters inline">
          <label className="field"><span>Desde</span><input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="field"><span>Hasta</span><input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        </div>
        {!insights.merchants.length && <p className="muted">Sin gastos en {currency} en esas fechas.</p>}
        <ul className="ranking">
          {insights.merchants.map((m) => (
            <li key={m.key}>
              <div className="ranking-head"><b>{m.name}</b><span><b>{show(m.total)}</b> <small className="muted">· {m.count} {m.count === 1 ? 'vez' : 'veces'} · último {dayMonth(m.last)}</small></span></div>
              <Bar value={m.total} max={topMerchant} />
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Por categoría, últimos 6 meses</h2>
        <p className="muted">La última columna compara este mes con el promedio de los cinco anteriores.</p>
        <div className="scroll">
          <table className="compare">
            <thead><tr><th>Categoría</th>{insights.months.map((m) => <th key={m}>{monthName(m)}</th>)}<th>vs. promedio</th></tr></thead>
            <tbody>
              {insights.categories.map((c) => (
                <tr key={c.categoryId || 'none'}>
                  <td><b>{names.get(c.categoryId)?.name || 'Sin categoría'}</b></td>
                  {insights.months.map((m) => <td key={m}>{c.months[m] ? show(c.months[m]) : <span className="muted">—</span>}</td>)}
                  <td><Change last={c.last} average={c.average} show={show} /></td>
                </tr>
              ))}
              {!insights.categories.length && <tr><td colSpan={insights.months.length + 2} className="muted">Sin gastos en {currency}.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
