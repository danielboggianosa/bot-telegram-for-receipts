import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import { money } from '../lib';
import { Icon } from '../ui';

let nextRow = 0;
export const splitRow = (categoryId = '', amount = '') => ({ id: nextRow++, categoryId, amount });
const cents = (value) => Math.max(0, amountToCents(value) || 0);
const decimal = (value) => (value / 100).toFixed(2);

// `total` en céntimos. Devuelve lo que falta asignar (negativo si sobra).
export const unassigned = (rows, total) => total - rows.reduce((sum, r) => sum + cents(r.amount), 0);

export const hasEmptyRows = (rows) => rows.some((r) => !r.categoryId || cents(r.amount) <= 0);

export default function SplitEditor({ rows, onChange, categories, total, currency, onRemoveSplit }) {
  const pending = unassigned(rows, total);
  const update = (id, changes) => onChange(rows.map((r) => (r.id === id ? { ...r, ...changes } : r)));
  const empty = hasEmptyRows(rows);
  const used = new Set(rows.map((r) => r.categoryId));
  // Suma a la fila lo que falta (o le resta lo que sobra).
  const fill = (row) => update(row.id, { amount: decimal(cents(row.amount) + pending) });

  return (
    <fieldset className="split">
      <legend>División por categorías</legend>
      {rows.map((row, index) => (
        <div className="split-row" key={row.id}>
          <select aria-label={`Categoría ${index + 1}`} value={row.categoryId} required
            onChange={(e) => update(row.id, { categoryId: e.target.value })}>
            <option value="">Elige categoría…</option>
            {categories.filter((c) => c._id === row.categoryId || !used.has(c._id))
              .map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </select>
          <AmountInput label={`Monto ${index + 1}`} placeholder="Monto" value={row.amount} currency={currency}
            onChange={(amount) => update(row.id, { amount })} />
          <button type="button" className="link" title="Asignar el resto aquí" aria-label={`Asignar el resto a la fila ${index + 1}`}
            disabled={pending === 0 || cents(row.amount) + pending <= 0} onClick={() => fill(row)}><Icon name="wand-magic-sparkles" /></button>
          <button type="button" className="link danger" aria-label={`Quitar fila ${index + 1}`} disabled={rows.length <= 2}
            onClick={() => onChange(rows.filter((r) => r.id !== row.id))}><Icon name="trash" /></button>
        </div>
      ))}
      <p className={`split-status ${total > 0 && pending === 0 && !empty ? 'ok' : ''}`} aria-live="polite">
        {total <= 0 && 'Escribe primero el monto total.'}
        {total > 0 && pending > 0 && `Falta asignar ${money(pending, currency)} de ${money(total, currency)}`}
        {total > 0 && pending < 0 && `Las partes exceden el total en ${money(-pending, currency)}`}
        {total > 0 && pending === 0 && (empty ? 'Completa las filas vacías o quítalas y reparte el monto.' : `Todo asignado: ${money(total, currency)}`)}
      </p>
      <div className="actions">
        <button type="button" className="link" onClick={() => onChange([...rows, splitRow()])}><Icon name="plus" /> Agregar categoría</button>
        <button type="button" className="link" onClick={onRemoveSplit}>Quitar división</button>
      </div>
    </fieldset>
  );
}
