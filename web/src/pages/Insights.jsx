import { useState } from 'react';
import { byId, dayMonth, money, todayDate, useData } from '../lib';
import { Bar, Status } from '../ui';
import { useSort } from '../sort';

const monthName = (month) => new Intl.DateTimeFormat('es-PE', { month: 'short', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

// Cambio del último mes frente al promedio de los anteriores.
function Change({ last, average, show }) {
  if (!average) return <span className="muted">—</span>;
  const diff = last - average;
  const percent = Math.round((diff / average) * 100);
  return <span className={diff > 0 ? 'error' : 'positive'} title={`Promedio anterior: ${show(average)}`}>{diff > 0 ? '▲' : '▼'} {Math.abs(percent)}%</span>;
}

// Lo que se puede saber de los comprobantes: productos, formas de pago y dónde está más barato.
function ReceiptInsights({ currency, from, to, show }) {
  const sort = useSort();
  const { data, error } = useData([`/insights/receipts?currency=${currency}&from=${from}&to=${to}`]);
  if (!data) return <Status error={error} />;
  const [r] = data;
  const topProduct = r.products[0]?.total || 0;
  const topPayment = r.payments[0]?.total || 0;
  const columns = {
    name: ['Producto', (p) => p.name],
    cheapest: ['Más barato', (p) => p.cheapest.last],
    priciest: ['Más caro', (p) => p.priciest.last],
    difference: ['Diferencia', (p) => p.difference, 'num'],
  };
  return (
    <>
      <section className="card">
        <h2>Productos en los que más gastas</h2>
        <p className="muted">Según el detalle de {r.withItems} de {r.receipts} comprobantes con foto. Los registrados a mano no tienen productos.</p>
        {!r.products.length && <p className="muted">Aún no hay productos leídos en esas fechas.</p>}
        <ul className="ranking">
          {r.products.map((p) => (
            <li key={p.name}>
              <div className="ranking-head"><b>{p.name}</b><span><b>{show(p.total)}</b> <small className="muted">· {p.times} {p.times === 1 ? 'compra' : 'compras'} · prom. {show(p.average)} c/u · {p.stores.map((s) => s.store).join(', ')}</small></span></div>
              <Bar value={p.total} max={topProduct} />
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2>Por forma de pago</h2>
        {!r.payments.length && <p className="muted">Sin comprobantes en esas fechas.</p>}
        <ul className="ranking">
          {r.payments.map((p) => (
            <li key={p.label}>
              <div className="ranking-head"><b>{p.label}</b><span><b>{show(p.total)}</b> <small className="muted">· {p.count} {p.count === 1 ? 'pago' : 'pagos'}</small></span></div>
              <Bar value={p.total} max={topPayment} />
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <h2>Mismo producto, distinto precio</h2>
        <p className="muted">Último precio unitario visto en cada tienda.</p>
        {!r.compare.length && <p className="muted">Todavía no hay productos comprados en más de una tienda.</p>}
        {r.compare.length > 0 && (
          <div className="scroll"><table>
            <thead><tr>{sort.heads(columns)}</tr></thead>
            <tbody>{sort.rows(r.compare, columns).map((p) => (
              <tr key={p.name}>
                <td><b>{p.name}</b></td>
                <td>{p.cheapest.store} · {show(p.cheapest.last)}</td>
                <td>{p.priciest.store} · {show(p.priciest.last)}</td>
                <td className="num error">+{show(p.difference)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

export default function Insights({ currency }) {
  const year = todayDate().slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(todayDate());
  const sort = useSort();
  const { data, error } = useData([`/insights?currency=${currency}&from=${from}&to=${to}`, '/categories']);
  if (!data) return <Status error={error} />;
  const [insights, categories] = data;
  const names = byId(categories);
  const show = (cents) => money(cents, currency);
  const topMerchant = insights.merchants[0]?.total || 0;
  const columns = {
    name: ['Categoría', (c) => names.get(c.categoryId)?.name || 'Sin categoría'],
    ...Object.fromEntries(insights.months.map((m) => [m, [monthName(m), (c) => c.months[m] || null]])),
    change: ['vs. promedio', (c) => (c.average ? (c.last - c.average) / c.average : null)],
  };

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
            <thead><tr>{sort.heads(columns)}</tr></thead>
            <tbody>
              {sort.rows(insights.categories, columns).map((c) => (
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
      <ReceiptInsights currency={currency} from={from} to={to} show={show} />
    </>
  );
}
