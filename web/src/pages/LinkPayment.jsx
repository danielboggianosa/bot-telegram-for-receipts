import { api, money, shortDate, useData } from '../lib';
import { Status, useAction } from '../ui';

const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Gastos del mes del cobro que aún no son pago de ningún recurrente; primero los que más se parecen.
export function candidates(list, plan) {
  const score = (t) => (plain(t.merchant) === plain(plan.name) ? 2 : 0) + (t.amount === plan.amount ? 1 : 0);
  return list.filter((t) => t.type === 'expense' && t.status === 'confirmed' && !t.recurringId && !t.historical && t.currency === plan.currency)
    .sort((a, b) => score(b) - score(a) || b.date.localeCompare(a.date))
    .map((t) => ({ ...t, likely: score(t) > 0 }));
}

// Marca como pagado un cobro con un movimiento que ya registraste, sin duplicarlo.
export default function LinkPayment({ plan, month, onDone }) {
  const { data, error } = useData([`/transactions?month=${month}`]);
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const all = candidates(data[0], plan);
  const likely = all.filter((t) => t.likely);
  const others = all.filter((t) => !t.likely);
  const link = (id) => run(async () => {
    await api(`/transactions/${id}`, { method: 'PATCH', body: { recurringId: plan._id } });
    onDone();
  });
  const label = (t) => `${shortDate(t.date)} · ${t.merchant || t.note || 'Gasto'} · ${money(t.amount, t.currency)}`;

  return (
    <div className="link-payment">
      {actionError}
      <h3>¿Ya lo registraste?</h3>
      {likely.map((t) => (
        <div className="row" key={t._id}>
          <span>{label(t)}</span>
          <button type="button" className="secondary" onClick={() => link(t._id)}>Es este</button>
        </div>
      ))}
      {others.length > 0 && (
        <label>{likely.length ? 'U otro gasto del mes' : 'Elige el gasto del mes'}
          <select aria-label="Gasto ya registrado" value="" onChange={(e) => e.target.value && link(e.target.value)}>
            <option value="">Elige un movimiento…</option>
            {others.map((t) => <option key={t._id} value={t._id}>{label(t)}</option>)}
          </select>
        </label>
      )}
      {!all.length && <p className="muted">No hay gastos sin vincular en ese mes.</p>}
    </div>
  );
}
