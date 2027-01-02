import { useState } from 'react';
import { money, shortDate, todayDate } from '../lib';
import { useSort } from '../sort';

// Etiquetas del eje: valores redondos para leer la escala sin esfuerzo.
function niceMax(value) {
  if (value <= 0) return 100;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value);
  return step * power;
}

const weekday = (date) => new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/**
 * Gasto por día, en barras: todo el gasto o el de una categoría.
 * `daily` viene de /api/overview. El selector ordena las categorías de mayor a menor gasto.
 */
// Quita de cada día los pagos recurrentes (alquiler, servicios…), que aplastan las demás barras.
function withoutRecurring(day) {
  const categories = {};
  for (const [id, cents] of Object.entries(day.categories)) {
    const left = cents - (day.recurringCategories?.[id] || 0);
    if (left > 0) categories[id] = left;
  }
  return { ...day, total: day.total - (day.recurring || 0), categories };
}

export default function DailyChart({ daily: allDays, names, currency, unit, skipRecurring = true }) {
  const [categoryId, setCategoryId] = useState('all');
  const [active, setActive] = useState(null);
  const sort = useSort();
  const [hideRecurring, setHideRecurring] = useState(skipRecurring);
  const recurringTotal = allDays.reduce((a, d) => a + (d.recurring || 0), 0);
  const hiding = hideRecurring && recurringTotal > 0;
  const daily = hiding ? allDays.map(withoutRecurring) : allDays;
  const totals = new Map();
  for (const day of daily) for (const [id, cents] of Object.entries(day.categories)) totals.set(id, (totals.get(id) || 0) + cents);
  const options = [...totals].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  // Si la categoría elegida no tiene gasto en esta vista (otro mes o moneda), se vuelve a «Todas».
  const selected = categoryId === 'all' || options.includes(categoryId) ? categoryId : 'all';
  const amountOf = (day) => (selected === 'all' ? day.total : day.categories[selected] || 0);
  const values = daily.map(amountOf);
  const total = values.reduce((a, v) => a + v, 0);
  const top = niceMax(Math.max(...values, 0));
  const peak = daily[values.indexOf(Math.max(...values))];
  const withSpend = values.filter((v) => v > 0).length;
  // El promedio cuenta solo los días que ya pasaron (incluido hoy).
  const elapsed = Math.max(1, daily.filter((d) => d.date <= todayDate()).length);
  const label = (id) => (id === 'none' ? 'Sin categoría' : names.get(id)?.name || 'Sin categoría');
  const show = (cents) => money(cents, currency);
  const step = daily.length > 20 ? 5 : daily.length > 10 ? 2 : 1;
  const current = active === null ? null : daily[active];
  const columns = { day: ['Día', (d) => d.date], spent: ['Gasto', amountOf] };

  return (
    <section className="card daily-chart">
      <div className="daily-head">
        <h2>Gastos por día</h2>
        <select aria-label="Categoría del gráfico" value={selected} onChange={(e) => { setCategoryId(e.target.value); setActive(null); }}>
          <option value="all">Todas las categorías</option>
          {options.map((id) => <option key={id} value={id}>{label(id)}</option>)}
        </select>
      </div>
      {recurringTotal > 0 && (
        <label className="daily-toggle">
          <input type="checkbox" checked={hideRecurring} onChange={(e) => { setHideRecurring(e.target.checked); setActive(null); }} />
          Sin pagos recurrentes <span className="muted">({show(recurringTotal)} en recurrentes)</span>
        </label>
      )}
      {total === 0 ? <p className="muted">No hay gastos {hiding ? 'variables ' : ''}{selected === 'all' ? '' : `en ${label(selected)} `}en este {unit}.</p> : <>
        <p className="daily-summary">
          <b>{show(total)}</b> en {withSpend} {withSpend === 1 ? 'día' : 'días'}
          {' · '}promedio {show(Math.round(total / elapsed))} por día{elapsed < daily.length ? ' hasta hoy' : ''}
          {' · '}el día más alto fue el {shortDate(peak.date)} ({show(Math.max(...values))})
        </p>
        <div className="daily-plot" onMouseLeave={() => setActive(null)}>
          <div className="daily-axis" aria-hidden="true">
            <span>{show(top)}</span><span>{show(top / 2)}</span><span>{show(0)}</span>
          </div>
          <div className="daily-bars" role="list" aria-label={`Gasto por día${selected === 'all' ? '' : ` en ${label(selected)}`}`}>
            {daily.map((day, i) => (
              <button type="button" role="listitem" key={day.date} className={`daily-bar ${active === i ? 'active' : ''}`}
                aria-label={`${shortDate(day.date)}: ${show(values[i])}`}
                onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} onClick={() => setActive(i)}>
                <span className="daily-fill" style={{ height: values[i] ? `max(3px, ${(values[i] / top) * 100}%)` : 0 }} />
              </button>
            ))}
            {current && (
              <div className="daily-tip" role="status" style={{ left: `${((active + 0.5) / daily.length) * 100}%` }}>
                <b>{weekday(current.date)} {shortDate(current.date)}</b>
                <span>{show(amountOf(current))}</span>
                {selected === 'all' && Object.entries(current.categories).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, cents]) => (
                  <small key={id}>{label(id)}: {show(cents)}</small>
                ))}
              </div>
            )}
          </div>
          <div className="daily-labels" aria-hidden="true">
            {daily.map((day, i) => <span key={day.date}>{i === 0 || (Number(day.date.slice(8)) % step === 0 && i < daily.length - 2) || i === daily.length - 1 ? Number(day.date.slice(8)) : ''}</span>)}
          </div>
        </div>
        <details>
          <summary>Ver como tabla</summary>
          <table className="daily-table">
            <thead><tr>{sort.heads(columns)}</tr></thead>
            <tbody>{sort.rows(daily.filter((d, i) => values[i] > 0), columns).map((day) => (
              <tr key={day.date}><td>{weekday(day.date)} {shortDate(day.date)}</td><td>{show(amountOf(day))}</td></tr>
            ))}</tbody>
          </table>
        </details>
      </>}
    </section>
  );
}
