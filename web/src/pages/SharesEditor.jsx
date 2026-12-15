import { money } from '../lib';
import { amountToCents } from '../amount';
import AmountInput from '../AmountInput';
import { Icon } from '../ui';

// Personas que deben parte de un gasto. Acepta el formato antiguo (`shared`, una sola persona).
export const sharesOf = (t) => (t?.shares?.length ? t.shares : t?.shared ? [t.shared] : []);

export const shareRow = (s = {}) => ({
  with: s.with || '', amount: s.amount ? (s.amount / 100).toFixed(2) : '', settledAt: s.settledAt || null, settlementId: s.settlementId || null,
});

// Reparte lo que no está devuelto en partes iguales entre las personas pendientes y tú; el redondeo queda en tu parte.
export function splitEqually(rows, total) {
  const settled = rows.filter((r) => r.settledAt).reduce((sum, r) => sum + (amountToCents(r.amount) || 0), 0);
  const open = rows.filter((r) => !r.settledAt).length;
  const each = open ? Math.floor(Math.max(0, total - settled) / (open + 1)) : 0;
  return rows.map((r) => (r.settledAt ? r : { ...r, amount: (each / 100).toFixed(2) }));
}

export const toShares = (rows) => rows.map((r) => ({
  with: r.with.trim(), amount: amountToCents(r.amount) || 0, settledAt: r.settledAt || null, settlementId: r.settlementId || null,
}));

export default function SharesEditor({ rows, onChange, total, currency }) {
  const owed = rows.reduce((sum, r) => sum + (amountToCents(r.amount) || 0), 0);
  const mine = total - owed;
  const update = (index, patch) => onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const add = () => onChange(splitEqually([...rows, shareRow()], total));
  const remove = (index) => onChange(splitEqually(rows.filter((_, i) => i !== index), total));

  return (
    <div className="shares-editor">
      {rows.map((r, i) => (r.settledAt ? (
        <p key={i} className="muted"><Icon name="circle-check" /> {r.with} te devolvió {money(amountToCents(r.amount), currency)} el {r.settledAt}.</p>
      ) : (
        <div key={i} className="share-row">
          <input aria-label={`Persona ${i + 1}`} placeholder="Nombre" required maxLength="60" value={r.with} onChange={(e) => update(i, { with: e.target.value })} />
          <AmountInput label={`Cuánto te debe la persona ${i + 1}`} value={r.amount} onChange={(amount) => update(i, { amount })} currency={currency} />
          <button type="button" className="link" aria-label={`Quitar persona ${i + 1}`} onClick={() => remove(i)}><Icon name="xmark" /></button>
        </div>
      )))}
      <div className="share-actions">
        <button type="button" className="link" onClick={add}><Icon name="user-plus" /> Agregar persona</button>
        {rows.some((r) => !r.settledAt) && <button type="button" className="link" onClick={() => onChange(splitEqually(rows, total))}>Repartir en partes iguales</button>}
      </div>
      <p className={mine < 0 ? 'error' : 'muted'}>
        {mine < 0 ? `Entre todos te deben ${money(-mine, currency)} más que el gasto.` : `Tu parte: ${money(mine, currency)} · te deben ${money(owed, currency)}.`}
        {' '}En presupuestos y gráficos cuenta solo tu parte; el saldo de la cuenta baja por el total.
      </p>
    </div>
  );
}
