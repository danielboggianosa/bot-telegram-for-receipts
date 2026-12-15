import { useState } from 'react';
import { api, byId, dayMonth, money, useData } from '../lib';
import { Icon, RowAction, Status, useAction } from '../ui';
import ReceiptViewer from './ReceiptViewer';

const detail = (t) => t.merchant || t.note || 'Sin detalle';

// Selector que guarda en cuanto se elige una opción.
function QuickSelect({ label, options, onPick }) {
  return (
    <select aria-label={label} value="" onChange={(e) => e.target.value && onPick(e.target.value)}>
      <option value="">{label}…</option>
      {options.map((o) => <option key={o._id} value={o._id}>{o.name}{o.currency ? ` (${o.currency})` : ''}</option>)}
    </select>
  );
}

// Yape, Plin o transferencia: gasto o dinero entre cuentas propias.
function PendingRow({ t, accounts, categories, onSave, onReceipt }) {
  const [transfer, setTransfer] = useState(false);
  const [source, setSource] = useState(t.accountId || '');
  const own = accounts.filter((a) => a.currency === t.currency && !a.archived);
  return (
    <li className="review-item">
      <div className="review-main">
        <span><b>{detail(t)}</b> <small className="muted">{dayMonth(t.date)} · {categories.get(t.categoryId)?.name || 'Sin categoría'}</small></span>
        <b>{money(t.amount, t.currency)}</b>
      </div>
      <div className="review-actions">
        {t.receiptId && <RowAction icon="receipt" label="Comprobante" onClick={() => onReceipt(t.receiptId)} />}
        {!transfer ? <>
          <button type="button" onClick={() => onSave(t, { status: 'confirmed' })}><Icon name="check" /> Es gasto</button>
          <button type="button" className="secondary" onClick={() => setTransfer(true)}><Icon name="right-left" /> Entre mis cuentas</button>
        </> : <>
          <select aria-label="Cuenta de origen" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">Desde…</option>{own.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
          </select>
          <QuickSelect label="Hacia" options={own.filter((a) => a._id !== source)}
            onPick={(toAccountId) => source && onSave(t, { type: 'transfer', accountId: source, toAccountId, status: 'confirmed' })} />
          <button type="button" className="link" onClick={() => setTransfer(false)}>Cancelar</button>
        </>}
      </div>
    </li>
  );
}

// Gastos compartidos sin devolver. Al marcar el pago se registra el ingreso en la cuenta elegida.
function OwedList({ items, accounts, onSettle, onReceipt }) {
  const [choosing, setChoosing] = useState(null);
  if (!items.length) return null;
  const totals = ['PEN', 'USD'].map((c) => [c, items.filter((t) => t.currency === c).reduce((s, t) => s + t.owed, 0)]).filter(([, v]) => v);
  return (
    <section className="card">
      <h2>Te deben ({items.length})</h2>
      <p className="muted">En total {totals.map(([c, v]) => money(v, c)).join(' y ')}. Cuando te paguen, elige dónde entró el dinero.</p>
      <ul className="review-list">
        {items.map((t) => (
          <li key={`${t._id}-${t.person}`} className="review-item">
            <div className="review-main">
              <span><b>{t.with}</b> <small className="muted">{dayMonth(t.date)} · {detail(t)} ({money(t.amount, t.currency)}{t.people > 1 ? `, entre ${t.people + 1}` : ''})</small></span>
              <b>{money(t.owed, t.currency)}</b>
            </div>
            <div className="review-actions">
              {t.receiptId && <RowAction icon="receipt" label="Comprobante" onClick={() => onReceipt(t.receiptId)} />}
              {choosing === `${t._id}-${t.person}` ? <>
                <QuickSelect label="Entró en" options={[{ _id: 'none', name: 'Efectivo / sin cuenta' }, ...accounts.filter((a) => a.currency === t.currency && !a.archived)]}
                  onPick={(id) => onSettle(t, id === 'none' ? null : id)} />
                <button type="button" className="link" onClick={() => setChoosing(null)}>Cancelar</button>
              </> : <button type="button" onClick={() => setChoosing(`${t._id}-${t.person}`)}><Icon name="hand-holding-dollar" /> Me pagó</button>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Lista con selección para aplicar la misma cuenta o categoría a varios.
function FixList({ title, hint, items, field, options, names, onSave, onBatch, onReceipt }) {
  const [selected, setSelected] = useState(new Set());
  if (!items.length) return null;
  const toggle = (id) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const all = selected.size === items.length;
  // Una cuenta solo sirve para movimientos de su misma moneda.
  const optionsFor = (list) => (field === 'accountId'
    ? options.filter((a) => !a.archived && list.every((t) => t.currency === a.currency))
    : options);
  const chosen = items.filter((t) => selected.has(t._id));
  const label = field === 'accountId' ? 'Cuenta' : 'Categoría';
  return (
    <section className="card">
      <h2>{title} ({items.length})</h2>
      <p className="muted">{hint}</p>
      <div className="batch-bar">
        <label className="check"><input type="checkbox" checked={all} onChange={() => setSelected(all ? new Set() : new Set(items.map((t) => t._id)))} /> Todos</label>
        {chosen.length > 0 && (
          <QuickSelect label={`${label} para ${chosen.length}`} options={optionsFor(chosen)}
            onPick={async (value) => { await onBatch(chosen.map((t) => t._id), { [field]: value }); setSelected(new Set()); }} />
        )}
      </div>
      <ul className="review-list">
        {items.map((t) => (
          <li key={t._id} className="review-item">
            <div className="review-main">
              <label className="check"><input type="checkbox" checked={selected.has(t._id)} onChange={() => toggle(t._id)} aria-label={`Elegir ${detail(t)}`} />
                <span><b>{detail(t)}</b> <small className="muted">{dayMonth(t.date)} · {names(t)}</small></span></label>
              <b>{money(t.amount, t.currency)}</b>
            </div>
            <div className="review-actions">
              {t.receiptId && <RowAction icon="receipt" label="Comprobante" onClick={() => onReceipt(t.receiptId)} />}
              <QuickSelect label={label} options={optionsFor([t])} onPick={(value) => onSave(t, { [field]: value, ...(field === 'categoryId' && { splits: [] }) })} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Review() {
  const { data, error, reload } = useData(['/review', '/accounts', '/categories']);
  const [receiptId, setReceiptId] = useState(null);
  const [notice, setNotice] = useState('');
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [review, accounts, categories] = data;
  const categoryNames = byId(categories);
  const accountNames = byId(accounts);
  const expenseCategories = categories.filter((c) => c.kind === 'expense');

  const save = (t, changes) => run(async () => {
    await api(`/transactions/${t._id}`, { method: 'PATCH', body: changes });
    setNotice('');
    reload();
  });
  const batch = (ids, changes) => run(async () => {
    const { updated, failed } = await api('/transactions/batch', { method: 'POST', body: { ids, changes } });
    setNotice(`${updated} actualizados${failed.length ? `; ${failed.length} no se pudieron cambiar (${failed[0].error})` : ''}.`);
    reload();
  });
  const settle = (t, accountId) => run(async () => {
    await api(`/transactions/${t._id}/settle`, { method: 'POST', body: { accountId, person: t.person } });
    setNotice(`Registré el ingreso de ${money(t.owed, t.currency)} de ${t.with}.`);
    reload();
  });
  const empty = !review.pending.length && !review.noAccount.length && !review.uncategorized.length && !review.shared.length;

  return (
    <>
      {actionError}
      {notice && <p className="notice" role="status">{notice}</p>}
      {receiptId && <ReceiptViewer id={receiptId} onClose={() => setReceiptId(null)} />}
      {empty && <section className="card empty"><Icon name="circle-check" /><p>Todo está en orden. No hay nada por revisar.</p></section>}

      {review.pending.length > 0 && (
        <section className="card">
          <h2>Por confirmar ({review.pending.length})</h2>
          <p className="muted">Pagos con Yape, Plin o transferencias. No cuentan en saldos ni presupuestos hasta que los confirmes.</p>
          <ul className="review-list">
            {review.pending.map((t) => (
              <PendingRow key={t._id} t={t} accounts={accounts} categories={categoryNames} onSave={save} onReceipt={setReceiptId} />
            ))}
          </ul>
        </section>
      )}

      <OwedList items={review.shared} accounts={accounts} onSettle={settle} onReceipt={setReceiptId} />

      <FixList title="Sin categoría clara" hint={`Gastos en «Otros» o sin categoría desde el ${dayMonth(review.since)}.`}
        items={review.uncategorized} field="categoryId" options={expenseCategories}
        names={(t) => accountNames.get(t.accountId)?.name || 'Sin cuenta'} onSave={save} onBatch={batch} onReceipt={setReceiptId} />

      <FixList title="Sin cuenta" hint="Sin cuenta no se descuentan de ningún saldo."
        items={review.noAccount} field="accountId" options={accounts}
        names={(t) => categoryNames.get(t.categoryId)?.name || 'Sin categoría'} onSave={save} onBatch={batch} onReceipt={setReceiptId} />
    </>
  );
}
