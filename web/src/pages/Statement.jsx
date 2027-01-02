import { byId, money, useData } from '../lib';
import { Bar, CategoryCell, Status } from '../ui';
import { useSort } from '../sort';
import DailyChart from './DailyChart';
import { byDay } from './daily';

export default function Statement({ account, accounts, month }) {
  const { data, error } = useData([`/accounts/${account._id}/statement?month=${month}`, '/categories']);
  const sort = useSort();
  if (!data) return <Status error={error} />;
  const [statement, categories] = data;
  const names = byId(accounts);
  const categoryNames = byId(categories);
  const show = (cents) => money(cents, account.currency);

  const describe = (t) => {
    if (t.type === 'adjustment') return 'Ajuste de saldo';
    if (t.type !== 'transfer') return t.merchant || t.note || (t.type === 'income' ? 'Ingreso' : 'Gasto');
    return t.toAccountId === account._id
      ? `Transferencia desde ${names.get(t.accountId)?.name || 'otra cuenta'}`
      : `Transferencia a ${names.get(t.toAccountId)?.name || 'otra cuenta'}`;
  };

  // Gastos cargados a esta cuenta; las transferencias no son gasto.
  const expenses = statement.entries.filter((t) => t.type === 'expense' && t.change < 0);
  const [year, number] = month.split('-').map(Number);
  const daily = byDay(expenses, { start: `${month}-01`, end: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) });
  const totals = new Map();
  for (const day of daily) for (const [id, cents] of Object.entries(day.categories)) totals.set(id, (totals.get(id) || 0) + cents);
  const byCategory = [...totals].sort((a, b) => b[1] - a[1]);

  const columns = {
    date: ['Fecha', (t) => t.date],
    detail: ['Detalle', describe],
    category: ['Categoría', (t) => categoryNames.get(t.categoryId)?.name],
    amount: ['Monto', (t) => t.change, 'num'],
    balance: ['Saldo', (t) => t.balance, 'num'],
  };

  return (
    <>
    <DailyChart daily={daily} names={categoryNames} currency={account.currency} unit="mes" skipRecurring={false} />
    {byCategory.length > 0 && (
      <section className="card">
        <h2>Gasto por categoría</h2>
        {byCategory.map(([id, cents]) => (
          <div className="category-total" key={id}>
            <span>{categoryNames.get(id)?.name || 'Sin categoría'} <b>{show(cents)}</b></span>
            <Bar value={cents} max={byCategory[0][1]} level="ok" />
          </div>
        ))}
      </section>
    )}
    <section className="card">
      <h2>{account.name} · movimientos de {month}</h2>
      <p>Saldo al empezar el mes <b>{show(statement.opening)}</b> · Entradas <b>{show(statement.inflow)}</b> · Salidas <b>{show(statement.outflow)}</b> · Saldo al cierre <b>{show(statement.closing)}</b></p>
      {!statement.entries.length ? <p className="muted">No hay movimientos confirmados este mes. Puedes cambiar el mes arriba.</p> : (
        <>{sort.select(columns)}<div className="scroll"><table className="cards statement">
          <thead><tr>{sort.heads(columns)}</tr></thead>
          <tbody>{sort.rows(statement.entries, columns).map((t) => (
            <tr key={t._id}>
              <td className="c-date">{t.date}</td><td className="c-detail">{describe(t)}</td>
              <td className="c-category"><CategoryCell transaction={t} names={categoryNames} /></td>
              <td className={`num c-amount ${t.change > 0 ? 'in' : ''}`}>{t.change > 0 ? '+' : '−'}{show(Math.abs(t.change))}</td>
              <td className="num c-balance">{show(t.balance)}</td>
            </tr>
          ))}</tbody>
        </table></div></>
      )}
    </section>
    </>
  );
}
