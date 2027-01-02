import { byId, dayMonth, money, todayDate, useData } from '../lib';
import { Bar, Icon, Status } from '../ui';
import { useSort } from '../sort';
import DailyChart from './DailyChart';
import { byDay } from './daily';

// Un presupuesto en su propia vista: resumen, gasto diario y sus movimientos.
export default function BudgetDetail({ path, unit, onBack }) {
  const sort = useSort();
  const { data, error } = useData([path, '/categories', '/accounts']);
  const back = <button type="button" className="link back" onClick={onBack}><Icon name="arrow-left" /> Volver a Presupuestos</button>;
  if (!data) return <>{back}<Status error={error} /></>;
  const [{ line: b, window }, categories, accounts] = data;
  const names = byId(categories);
  const accountNames = byId(accounts);
  const name = b.categoryId ? names.get(b.categoryId)?.name : 'Recurrentes sin categoría';
  const show = (cents) => money(cents, b.currency);
  const today = todayDate();
  const daysLeft = today >= window.start && today <= window.end
    ? Math.round((Date.parse(`${window.end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1 : 0;

  const columns = {
    date: ['Fecha', (t) => t.date],
    detail: ['Detalle', (t) => t.merchant || t.note || 'Gasto'],
    account: ['Cuenta', (t) => accountNames.get(t.accountId)?.name],
    amount: ['Monto', (t) => t.amount, 'num'],
  };

  return (
    <>
      {back}
      <section className="card">
        <h2>{name} ({b.currency})</h2>
        <p>Del {dayMonth(window.start)} al {dayMonth(window.end)}</p>
        <p><b>{show(b.spent)}</b> de {show(b.limit)} · {b.remaining >= 0 ? `quedan ${show(b.remaining)}` : `excedido en ${show(-b.remaining)}`}
          {daysLeft > 0 && b.remaining > 0 && ` · ${show(Math.floor(b.remaining / daysLeft))} por día en los ${daysLeft} que faltan`}</p>
        <Bar value={b.spent} max={b.limit} level={b.level} />
        {b.recurring > 0 && (
          <small className="muted breakdown">
            <Icon name="rotate" /> {b.id ? `Presupuesto ${show(b.base)} + recurrentes ${show(b.recurring)}` : `Solo recurrentes ${show(b.recurring)}`}: {b.recurringNames.join(', ')}
          </small>
        )}
      </section>
      <DailyChart daily={byDay(b.movements, window)} names={names} currency={b.currency} unit={unit} skipRecurring={false} />
      <section className="card">
        <h2>Movimientos ({b.movements.length})</h2>
        {!b.movements.length ? <p className="muted">Todavía no hay gastos en este presupuesto.</p> : (
          <>{sort.select(columns)}<div className="scroll"><table className="cards statement">
            <thead><tr>{sort.heads(columns)}</tr></thead>
            <tbody>{sort.rows(b.movements, columns).map((t) => (
              <tr key={t._id}>
                <td className="c-date">{t.date}</td><td className="c-detail">{t.merchant || t.note || 'Gasto'}</td>
                <td className="c-category">{accountNames.get(t.accountId)?.name || '—'}</td>
                <td className="num c-amount">{show(t.amount)}</td>
              </tr>
            ))}</tbody>
          </table></div></>
        )}
      </section>
    </>
  );
}
