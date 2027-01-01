import { useState } from 'react';
import { api, byId, dayMonth, days, money, shortDate, useData } from '../lib';
import DailyChart from './DailyChart';
import { Bar, Icon, Modal, Stat, Status, useAction } from '../ui';
import LinkPayment from './LinkPayment';
import { PeriodHeader } from './PayPeriod';
import { GoalCard } from './Goals';
import ReceiptUpload from './ReceiptUpload';

const STATUS = { paid: 'Pagado', due: 'Pendiente', review: 'Por revisar', overdue: 'Vencido' };

// Gasto acumulado del periodo frente al anterior, con la proyección al cierre y el tope presupuestado.
function PaceChart({ overview, show }) {
  const { series, projected, projectedClose, window } = overview;
  const width = 640;
  const height = 220;
  const pad = { top: 12, right: 12, bottom: 24, left: 12 };
  const top = Math.max(projected, projectedClose, ...series.map((p) => Math.max(p.current || 0, p.previous || 0, p.forecast || 0)), 1);
  const x = (i) => pad.left + (i / Math.max(1, series.length - 1)) * (width - pad.left - pad.right);
  const y = (v) => height - pad.bottom - (v / top) * (height - pad.top - pad.bottom);
  const line = (key) => series.map((p, i) => (p[key] === null ? null : `${x(i)},${y(p[key])}`)).filter(Boolean).join(' ');
  const last = window.elapsed - 1;
  const spentNow = series[last]?.current || 0;
  const hasPrevious = series.some((p) => p.previous !== null);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`Gastado ${show(spentNow)} en ${days(window.elapsed)}. Estimas cerrar en ${show(projectedClose)}.`}>
        {projected > 0 && <>
          <line className="limit" x1={pad.left} x2={width - pad.right} y1={y(projected)} y2={y(projected)} />
          <text className="limit-label" x={width - pad.right} y={y(projected) - 4} textAnchor="end">Proyectado {show(projected)}</text>
        </>}
        {hasPrevious && <polyline className="previous" points={line('previous')} />}
        <polyline className="forecast" points={`${x(last)},${y(spentNow)} ${line('forecast')}`} />
        <polyline className="current" points={line('current')} />
        <circle className="current" cx={x(last)} cy={y(spentNow)} r="4" />
        <text className="axis" x={pad.left} y={height - 6}>{dayMonth(window.start)}</text>
        <text className="axis" x={width - pad.right} y={height - 6} textAnchor="end">{dayMonth(window.end)}</text>
      </svg>
      <figcaption>
        <span><i className="key current" /> Este {overview.period ? 'periodo' : 'mes'}</span>
        {hasPrevious && <span><i className="key previous" /> Anterior</span>}
        <span><i className="key forecast" /> Estimado (fijos + ritmo variable)</span>
      </figcaption>
    </figure>
  );
}

// Días del periodo con los cobros recurrentes y el día de pago.
function Calendar({ overview, show, onPay, names }) {
  const { window, calendar, today, period } = overview;
  const [selected, setSelected] = useState(null);
  const spentOn = (overview.expenses || []).filter((t) => t.date === selected);
  const agenda = selected ? calendar.filter((c) => c.date === selected) : calendar;
  const first = new Date(`${window.start}T00:00:00Z`);
  const offset = (first.getUTCDay() + 6) % 7;
  const cells = Array.from({ length: window.days }, (_, i) => new Date(first.getTime() + i * 86400000).toISOString().slice(0, 10));
  const byDate = new Map();
  for (const c of calendar) byDate.set(c.date, [...(byDate.get(c.date) || []), c]);
  return (
    <>
      <div className="calendar" role="grid" aria-label="Calendario del periodo">
        {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => <span key={i} className="weekday" aria-hidden="true">{d}</span>)}
        {Array.from({ length: offset }, (_, i) => <span key={`e${i}`} />)}
        {cells.map((date) => {
          const items = byDate.get(date) || [];
          const payday = period?.expected === date;
          return (
            <button type="button" key={date} role="gridcell" aria-pressed={selected === date}
              onClick={() => setSelected(selected === date ? null : date)}
              className={`day ${date === today ? 'today' : ''} ${date < today ? 'past' : ''} ${selected === date ? 'selected' : ''}`}
              title={[...items.map((c) => `${c.name}: ${STATUS[c.status]}`), payday ? 'Día de pago' : ''].filter(Boolean).join('\n')}>
              <span className="number">{Number(date.slice(8))}</span>
              <span className="dots">
                {payday && <Icon name="sack-dollar" />}
                {items.map((c) => <i key={c.planId} className={`dot ${c.status}`} />)}
              </span>
            </button>
          );
        })}
      </div>
      {selected && (
        <p className="agenda-filter">
          <b>{dayMonth(selected)}</b>{period?.expected === selected && <> · <Icon name="sack-dollar" /> Día de pago</>}
          <button type="button" className="link" onClick={() => setSelected(null)}>Ver todo el periodo</button>
        </p>
      )}
      <ul className="agenda">
        {!agenda.length && <li className="muted">{selected ? 'Sin cobros programados este día.' : 'No hay cobros recurrentes en este periodo.'}</li>}
        {agenda.map((c) => (
          <li key={`${c.planId}${c.date}`}>
            <span><b>{dayMonth(c.date)}</b> {c.name} <span className={`badge status ${c.status}`}>{STATUS[c.status]}</span></span>
            <span className="agenda-end"><b>{show(c.amount)}</b>
              {['due', 'overdue'].includes(c.status) && <button type="button" className="link" onClick={() => onPay(c)}>Ya pagué</button>}</span>
          </li>
        ))}
      </ul>
      {selected && (
        <ul className="agenda">
          <li className="muted"><b>Gastos registrados ese día</b>{spentOn.length ? <b>{show(spentOn.reduce((a, t) => a + t.amount, 0))}</b> : null}</li>
          {!spentOn.length && <li className="muted">Ninguno.</li>}
          {spentOn.map((t) => (
            <li key={t.id}>
              <span>{t.merchant || t.note || 'Gasto'} {t.categoryId && <span className="muted">· {names.get(t.categoryId)?.name}</span>}</span>
              <span className="agenda-end"><b>{show(t.amount)}</b></span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function Home({ currency, currentPeriod, goTo }) {
  const { data, error, reload } = useData([`/overview?currency=${currency}`, '/categories', '/goals', '/accounts', '/cards']);
  const [run, actionError] = useAction();
  // Apagado por defecto; se recuerda en este navegador.
  const [paying, setPaying] = useState(null);
  const [countCards, setCountCards] = useState(() => localStorage.getItem('countCards') === '1');
  if (!data) return <Status error={error} />;
  const [overview, categories, { goals: allGoals }, accounts, cards] = data;
  const cardsDue = cards.filter((c) => c.currency === currency && c.statement?.toPay > 0 && c.statement.daysToDue <= 5);
  const goals = allGoals.filter((g) => g.currency === currency);
  const accountNames = byId(accounts);
  const names = byId(categories);
  const show = (cents) => money(cents, currency);
  const { window, review } = overview;
  const pocket = countCards ? overview.pocketWithCards : overview.pocket;
  const toggleCards = (on) => {
    localStorage.setItem('countCards', on ? '1' : '');
    setCountCards(on);
  };
  const unit = overview.period ? 'periodo' : 'mes';
  const ahead = overview.spent - overview.expectedByNow;
  const overdue = overview.calendar.filter((c) => c.status === 'overdue');
  const toReview = review.pending + review.noAccount + review.uncategorized;

  // «Ya pagué»: se elige el movimiento existente o se registra uno nuevo.
  const pay = (item) => setPaying(item);
  const paid = () => {
    setPaying(null);
    reload();
  };
  const register = () => run(async () => {
    const item = paying;
    setPaying(null);
    await api(`/recurring/${item.planId}/pay`, { method: 'POST', body: { date: overview.today, amount: item.amount, accountId: item.accountId } });
    reload();
  });

  // El navegador guarda la página como PDF; el título del documento da nombre al archivo.
  const exportPdf = () => {
    const before = document.title;
    document.title = `Resumen ${window.start} a ${window.end} (${currency})`;
    globalThis.print();
    document.title = before;
  };

  return (
    <>
      {actionError}
      {paying && (
        <Modal title={`Pago de ${paying.name}`} onClose={() => setPaying(null)}>
          <LinkPayment plan={{ _id: paying.planId, name: paying.name, amount: paying.amount, currency }} month={paying.date.slice(0, 7)} onDone={paid} />
          <p className="muted">Si aún no está en Movimientos:</p>
          <div className="actions">
            <button type="button" onClick={register}>Registrar hoy {show(paying.amount)}</button>
          </div>
        </Modal>
      )}
      <div className="page-tools no-print">
        <ReceiptUpload onDone={reload} onReview={() => goTo?.('Movimientos')} />
        <button type="button" className="secondary" onClick={exportPdf}><Icon name="file-pdf" /> Exportar PDF</button>
      </div>
      <p className="print-only print-title">Resumen del {unit} {shortDate(window.start)} – {shortDate(window.end)} · {currency} · generado el {shortDate(overview.today)}</p>
      {currentPeriod && <PeriodHeader period={currentPeriod} />}
      {!overview.period && <p className="muted">Mostrando el mes {overview.month}. Con periodos por sueldo (en Presupuestos), esto sigue tu fecha de pago.</p>}

      {overview.pocket.cardDebt > 0 && (
        <label className="check no-print">
          <input type="checkbox" checked={countCards} onChange={(e) => toggleCards(e.target.checked)} />
          <span>Restar deuda de tarjetas ({show(overview.pocket.cardDebt)})</span>
        </label>
      )}
      <section className="tiles">
        <Stat tone={pocket.free < 0 ? 'danger' : 'success'} icon="wallet" label={pocket.free < 0 ? 'Te falta' : 'Libre en tus cuentas'}
          value={show(Math.abs(pocket.free))}>
          <small>En cuentas {show(pocket.money)}{countCards && pocket.cardDebt > 0 && ` − tarjetas ${show(pocket.cardDebt)}`}
            {pocket.fixed > 0 && ` − pagos fijos ${show(pocket.fixed)}`}{pocket.loans > 0 && ` − préstamos ${show(pocket.loans)}`}</small>
        </Stat>
        <Stat tone={pocket.leftToday < 0 || pocket.free < 0 ? 'warning' : 'primary'} icon="calendar-day" label="Puedes gastar hoy" value={show(Math.max(0, pocket.leftToday))}>
          {pocket.daily > 0 && <Bar value={pocket.spentToday} max={pocket.daily} />}
          <small>{pocket.daily > 0
            ? `hoy llevas ${show(pocket.spentToday)} de ${show(pocket.daily)}${pocket.leftToday < 0 ? ` · ${show(-pocket.leftToday)} de más` : ''}${pocket.tomorrow !== null ? ` · desde mañana ${show(pocket.tomorrow)} por día` : ''}`
            : `no hay dinero libre: hoy llevas ${show(pocket.spentToday)}`}</small>
        </Stat>
        <Stat tone={overview.projectedClose > overview.projected && overview.projected ? 'warning' : 'info'} icon="chart-line"
          label="Estimas cerrar en" value={show(overview.projectedClose)}>
          <small>{overview.previousSpent !== null ? `el ${unit} anterior cerró en ${show(overview.previousSpent)}` : `gastado: ${show(overview.spent)}`}</small>
        </Stat>
      </section>

      {overview.projected > 0 && (
        <section className="card pace">
          <h2>Ritmo de gasto</h2>
          <div className="row total">
            <div><b>Gastado {show(overview.spent)}</b>
              <span>{ahead > 0 ? `${show(ahead)} por encima` : `${show(-ahead)} por debajo`} de lo esperado al día {window.elapsed}</span></div>
            <div className="pace-bar">
              <Bar value={overview.spent} max={overview.projected} level={overview.spent > overview.projected ? 'exceeded' : ahead > 0 ? 'warning' : 'ok'} />
              <span className="marker" style={{ left: `${Math.min(100, (overview.expectedByNow / overview.projected) * 100)}%` }}
                title={`Esperado a hoy: ${show(overview.expectedByNow)}`} />
            </div>
          </div>
          <p className="muted">{overview.available >= 0 ? `Del presupuesto te quedan ${show(overview.available)}` : `Presupuesto excedido en ${show(-overview.available)}`} de {show(overview.projected)} · {days(window.daysLeft)} restantes.</p>
          {overview.outside > 0 && <p className="muted">Incluye {show(overview.outside)} en categorías sin presupuesto.</p>}
        </section>
      )}

      {overview.budgetsToday.length > 0 && (
        <section className="card today-budgets">
          <h2>Hoy por presupuesto</h2>
          <p className="muted">Lo que queda de cada presupuesto repartido entre los días que faltan. No mira cuánto hay en tus cuentas.</p>
          {overview.budgetsToday.map((b) => (
            <div className="row" key={b.categoryId}>
              <div>
                <b>{names.get(b.categoryId)?.name}</b>
                <span>{b.leftToday < 0 ? <b className="error">{show(-b.leftToday)} de más hoy</b> : <>hoy <b>{show(b.leftToday)}</b></>}
                  {' '}· quedan {show(Math.max(0, b.remaining))}</span>
              </div>
            </div>
          ))}
        </section>
      )}

      {(overview.alerts.length > 0 || overdue.length > 0 || toReview > 0 || cardsDue.length > 0) && (
        <section className="card alerts">
          <h2>Para atender</h2>
          <ul>
            {toReview > 0 && (
              <li><span><Icon name="inbox" /> {toReview} {toReview === 1 ? 'movimiento' : 'movimientos'} por revisar
                <small className="muted"> ({review.pending} por confirmar, {review.noAccount} sin cuenta, {review.uncategorized} sin categoría)</small></span>
              <button type="button" className="link" onClick={() => goTo('Revisión')}>Revisar</button></li>
            )}
            {cardsDue.map((c) => (
              <li key={c.accountId}><span><Icon name="credit-card" /> Pagar {c.name}: {show(c.statement.toPay)}
                {c.statement.daysToDue < 0 ? ` (venció el ${dayMonth(c.statement.due)})` : ` hasta el ${dayMonth(c.statement.due)}`}</span>
                <button type="button" className="link" onClick={() => goTo('Cuentas')}>Pagar</button></li>
            ))}
            {overdue.map((c) => (
              <li key={c.planId}><span><Icon name="triangle-exclamation" /> {c.name} venció el {dayMonth(c.date)}</span>
                <button type="button" className="link" onClick={() => pay(c)}>Ya pagué</button></li>
            ))}
            {overview.alerts.map((a) => (
              <li key={a.categoryId}>
                <span><Icon name={a.level === 'exceeded' ? 'circle-exclamation' : 'gauge-high'} /> {names.get(a.categoryId)?.name || 'Recurrentes sin categoría'}:
                  {' '}{show(a.spent)} de {show(a.limit)}</span>
                <button type="button" className="link" onClick={() => goTo('Presupuestos')}>Ver</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {goals.length > 0 && (
        <section className="card">
          <h2>Metas de ahorro <button type="button" className="link no-print" onClick={() => goTo('Metas')}>Ver todas</button></h2>
          <div className="goals compact">
            {goals.map((g) => <GoalCard key={g._id} goal={g} unit={unit} accountName={accountNames.get(g.accountId)?.name} />)}
          </div>
        </section>
      )}

      <DailyChart daily={overview.daily} names={names} currency={currency} unit={unit} />

      <div className="columns">
        <section className="card">
          <h2>Gasto acumulado</h2>
          <PaceChart overview={overview} show={show} />
        </section>
        <section className="card">
          <h2>Calendario del {unit}</h2>
          <Calendar overview={overview} show={show} onPay={pay} names={names} />
        </section>
      </div>
    </>
  );
}
