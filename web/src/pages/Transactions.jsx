import { useState } from 'react';
import { api, byId, money, toCents, todayDate, useData } from '../lib';
import { Field, Modal, NewButton, Status, formValues, useAction } from '../ui';

const TYPES = { expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia' };
// Los ajustes se crean desde Cuentas: aquí se pueden ver y eliminar, no editar.
const LABELS = { ...TYPES, adjustment: 'Ajuste' };

function Editor({ initial, accounts, categories, onSave, onCancel }) {
  const [type, setType] = useState(initial?.type || 'expense');
  const [accountId, setAccountId] = useState(initial?.accountId || '');
  const [toAccountId, setToAccountId] = useState(initial?.toAccountId || '');
  const [currency, setCurrency] = useState(initial?.currency || 'PEN');
  const account = accounts.find((a) => a._id === accountId);
  const target = accounts.find((a) => a._id === toAccountId);
  const effective = account?.currency || currency;
  const crossCurrency = type === 'transfer' && target && target.currency !== effective;
  const options = (list) => list.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>);
  const selectable = (id) => accounts.filter((a) => !a.archived || a._id === id);

  const submit = (event) => {
    const values = formValues(event);
    const form = event.target;
    onSave({
      type,
      status: 'confirmed',
      date: values.date,
      amount: toCents(values.amount),
      currency: effective,
      accountId: accountId || null,
      toAccountId: type === 'transfer' ? toAccountId || null : null,
      toAmount: crossCurrency ? toCents(values.toAmount) : null,
      categoryId: values.categoryId || null,
      merchant: values.merchant || '',
      note: values.note || '',
    }, form);
  };

  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Tipo"><select value={type} onChange={(e) => setType(e.target.value)}>
        {Object.entries(TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select></Field>
      <Field label="Fecha"><input name="date" type="date" required defaultValue={initial?.date || todayDate()} /></Field>
      <Field label="Monto"><input name="amount" type="number" step="0.01" min="0.01" required defaultValue={initial ? initial.amount / 100 : ''} /></Field>
      <Field label={type === 'transfer' ? 'Cuenta de origen' : 'Cuenta'}>
        <select value={accountId} required={type === 'transfer'} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">Sin cuenta</option>{options(selectable(initial?.accountId))}
        </select></Field>
      {!account && <Field label="Moneda"><select value={currency} onChange={(e) => setCurrency(e.target.value)}><option>PEN</option><option>USD</option></select></Field>}
      {type === 'transfer' ? (
        <Field label="Cuenta de destino"><select value={toAccountId} required onChange={(e) => setToAccountId(e.target.value)}>
          <option value="">Elige…</option>{options(selectable(initial?.toAccountId).filter((a) => a._id !== accountId))}
        </select></Field>
      ) : (
        <Field label="Categoría"><select key={type} name="categoryId" defaultValue={initial?.categoryId || ''}>
          <option value="">Sin categoría</option>
          {categories.filter((c) => c.kind === type).map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select></Field>
      )}
      {crossCurrency && <Field label={`Monto recibido (${target.currency})`}><input name="toAmount" type="number" step="0.01" min="0.01" required defaultValue={initial?.toAmount ? initial.toAmount / 100 : ''} /></Field>}
      <Field label="Comercio o persona"><input name="merchant" maxLength="200" defaultValue={initial?.merchant} /></Field>
      <Field label="Nota"><input name="note" maxLength="500" defaultValue={initial?.note} /></Field>
      <div className="actions">
        <button>{initial?.status === 'pending' ? 'Confirmar' : 'Guardar'}</button>
        <button type="button" className="link" onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

export default function Transactions({ month }) {
  const { data, error, reload } = useData([`/transactions?month=${month}`, '/transactions?status=pending', '/accounts', '/categories']);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [runForm, formError] = useAction();
  const [notice, setNotice] = useState('');
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [list, pending, accounts, categories] = data;
  const accountNames = byId(accounts);
  const categoryNames = byId(categories);

  const close = () => {
    setEditing(null);
    setCreating(false);
  };
  // Cada apertura empieza sin errores anteriores.
  const openForm = (transaction) => runForm(async () => {
    setEditing(transaction);
    setCreating(!transaction);
  });
  const save = (body) => runForm(async () => {
    await api(editing ? `/transactions/${editing._id}` : '/transactions', { method: editing ? 'PATCH' : 'POST', body });
    close();
    reload();
  });
  const remove = (t) => window.confirm(`¿Eliminar ${LABELS[t.type].toLowerCase()} de ${money(t.amount, t.currency)}?`)
    && run(async () => {
      await api(`/transactions/${t._id}`, { method: 'DELETE' });
      if (editing?._id === t._id) setEditing(null);
      reload();
    });
  const importReceipts = () => run(async () => {
    const { created, skipped } = await api('/receipts/import', { method: 'POST' });
    setNotice(`Recibos importados: ${created} por revisar, ${skipped} sin monto.`);
    reload();
  });

  const table = (rows) => (
    <div className="scroll"><table className="cards">
      <thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th>Categoría</th><th>Cuenta</th><th className="num">Monto</th><th><span className="sr">Acciones</span></th></tr></thead>
      <tbody>{rows.map((t) => (
        <tr key={t._id}>
          <td className="c-date">{t.date}</td><td className="c-type">{LABELS[t.type]}</td>
          <td className="c-detail">{t.merchant || t.note || '—'}</td>
          <td className="c-category">{categoryNames.get(t.categoryId)?.name || '—'}</td>
          <td className="c-account">{accountNames.get(t.accountId)?.name || '—'}{t.toAccountId && ` → ${accountNames.get(t.toAccountId)?.name}`}</td>
          <td className="num c-amount">{money(t.amount, t.currency)}</td>
          <td className="actions c-actions">
            {t.type !== 'adjustment' && <button className="link" onClick={() => openForm(t)}>{t.status === 'pending' ? 'Revisar' : 'Editar'}</button>}
            <button className="link danger" onClick={() => remove(t)}>Eliminar</button>
          </td>
        </tr>
      ))}</tbody>
    </table></div>
  );

  return (
    <>
      {actionError}
      <NewButton label="Nuevo movimiento" onClick={() => openForm(null)} />
      {(creating || editing) && (
        <Modal title={editing ? 'Editar movimiento' : 'Nuevo movimiento'} onClose={close}>
          {formError}
          <Editor key={editing?._id || 'new'} initial={editing} accounts={accounts} categories={categories}
            onSave={save} onCancel={close} />
        </Modal>
      )}
      {pending.length > 0 && <section className="card"><h2>Por revisar ({pending.length})</h2>
        <p className="muted">No cuentan en saldos, presupuestos ni análisis hasta que los confirmes.</p>{table(pending)}</section>}
      <section className="card">
        <h2>Movimientos de {month}</h2>
        {list.some((t) => t.status === 'confirmed') ? table(list.filter((t) => t.status === 'confirmed')) : <p className="muted">No hay movimientos.</p>}
      </section>
      <p><button className="link" onClick={importReceipts}>Importar recibos guardados anteriormente</button> {notice}</p>
    </>
  );
}
