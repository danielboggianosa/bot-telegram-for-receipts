import { dayMonth, money, shortDate, useData } from '../lib';
import { Icon, Stat, Status } from '../ui';
import { useSort } from '../sort';

const monthName = (month) => new Intl.DateTimeFormat('es-PE', { month: 'short', year: '2-digit', timeZone: 'UTC' })
  .format(new Date(`${month}-01T00:00:00Z`));

// Patrimonio neto por mes: barras de lo que tienes y línea de lo neto.
function NetWorthChart({ rows, show }) {
  const width = 640;
  const height = 220;
  const pad = { top: 16, right: 12, bottom: 26, left: 12 };
  const top = Math.max(1, ...rows.map((r) => Math.max(r.assets, r.net)));
  const bottom = Math.min(0, ...rows.map((r) => Math.min(r.net, -r.debt)));
  const span = top - bottom;
  const step = (width - pad.left - pad.right) / rows.length;
  const y = (v) => pad.top + ((top - v) / span) * (height - pad.top - pad.bottom);
  const x = (i) => pad.left + step * i + step / 2;
  const last = rows.at(-1);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Patrimonio neto actual ${show(last.net)}`}>
        <line className="limit" x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} />
        {rows.map((r, i) => (
          <g key={r.month}>
            <rect className="bar-assets" x={x(i) - step * 0.3} width={step * 0.6} y={y(r.assets)} height={Math.max(0, y(0) - y(r.assets))}>
              <title>{`${monthName(r.month)}: tienes ${show(r.assets)}, debes ${show(r.debt)}, neto ${show(r.net)}`}</title>
            </rect>
            {r.debt > 0 && <rect className="bar-debt" x={x(i) - step * 0.3} width={step * 0.6} y={y(0)} height={Math.max(0, y(-r.debt) - y(0))} />}
            <text className="axis" x={x(i)} y={height - 8} textAnchor="middle">{monthName(r.month)}</text>
          </g>
        ))}
        <polyline className="current" points={rows.map((r, i) => `${x(i)},${y(r.net)}`).join(' ')} />
        {rows.map((r, i) => <circle key={r.month} className="current" cx={x(i)} cy={y(r.net)} r="3" />)}
      </svg>
      <figcaption>
        <span><i className="key assets" /> En cuentas</span>
        <span><i className="key debt" /> Deuda de tarjetas</span>
        <span><i className="key current" /> Neto</span>
      </figcaption>
    </figure>
  );
}

export default function Wealth({ currency, goTo }) {
  const sort = useSort();
  const { data, error } = useData([`/cashflow?currency=${currency}`, '/networth']);
  if (!data) return <Status error={error} />;
  const [flow, networth] = data;
  const show = (cents) => money(cents, currency);
  const rows = networth.filter((r) => r.currency === currency);
  const last = rows.at(-1);
  const yearAgo = rows[0];
  const short = flow.accounts.filter((a) => a.short);

  const columns = {
    name: ['Cuenta', (a) => a.name],
    balance: ['Hoy', (a) => a.balance],
    items: ['Pagos que vienen', (a) => (a.items.length ? a.items.reduce((sum, i) => sum + i.amount, 0) : null)],
    projected: ['Esperado', (a) => a.projected],
  };

  return (
    <>
      <section className="tiles">
        <Stat tone={last && last.net < 0 ? 'danger' : 'success'} icon="scale-balanced" label="Patrimonio neto" value={last ? show(last.net) : '—'}>
          {last && yearAgo && rows.length > 1 && <small>{last.net >= yearAgo.net ? '+' : ''}{show(last.net - yearAgo.net)} desde {monthName(yearAgo.month)}</small>}
        </Stat>
        <Stat tone="primary" icon="wallet" label="Hoy en cuentas" value={show(flow.totalBalance)}>
          <small>sin contar tarjetas de crédito</small>
        </Stat>
        <Stat tone={flow.totalProjected < 0 ? 'danger' : 'info'} icon="forward" label={`Esperado al ${dayMonth(flow.end)}`} value={show(flow.totalProjected)}>
          <small>después de recurrentes y tarjetas pendientes</small>
        </Stat>
      </section>

      {short.length > 0 && (
        <p className="error" role="alert"><Icon name="triangle-exclamation" /> {short.map((a) => a.name).join(', ')} {short.length === 1 ? 'quedaría' : 'quedarían'} en negativo antes del {shortDate(flow.end)}. Mueve dinero o cambia la cuenta de esos pagos.</p>
      )}

      <section className="card">
        <h2>Hasta el {shortDate(flow.end)}</h2>
        <p className="muted">Saldo de hoy menos los recurrentes sin pagar y los pagos de tarjeta que vencen antes del fin del periodo.</p>
        <div className="scroll">
          <table className="flow">
            <thead><tr>{sort.heads(columns)}</tr></thead>
            <tbody>
              {sort.rows(flow.accounts, columns).map((a) => (
                <tr key={a.accountId} className={a.short ? 'short' : ''}>
                  <td><b>{a.name}</b></td>
                  <td>{show(a.balance)}</td>
                  <td>{a.items.length ? a.items.map((i) => <div key={`${i.name}${i.date}`}>{dayMonth(i.date)} {i.name}: {show(i.amount)}</div>) : <span className="muted">—</span>}</td>
                  <td className={a.projected < 0 ? 'error' : ''}><b>{show(a.projected)}</b></td>
                </tr>
              ))}
              {!flow.accounts.length && <tr><td colSpan="4" className="muted">No tienes cuentas en {currency}.</td></tr>}
            </tbody>
          </table>
        </div>
        {flow.unassigned.length > 0 && <>
          <h3 className="subhead">Sin cuenta asignada</h3>
          <ul>
            {flow.unassigned.map((i) => <li key={`${i.name}${i.date}`}><span>{dayMonth(i.date)} {i.name}</span><b>{show(i.amount)}</b></li>)}
          </ul>
          <p className="muted">Asigna la cuenta habitual en Recurrentes para saber de dónde saldrá. Los pagos de tarjeta salen de la cuenta que elijas al pagar.</p>
          <button type="button" className="link" onClick={() => goTo('Recurrentes')}>Ir a Recurrentes</button>
        </>}
      </section>

      <section className="card">
        <h2>Patrimonio mes a mes</h2>
        {rows.length ? <NetWorthChart rows={rows} show={show} /> : <p className="muted">Sin cuentas en {currency}.</p>}
      </section>
    </>
  );
}
