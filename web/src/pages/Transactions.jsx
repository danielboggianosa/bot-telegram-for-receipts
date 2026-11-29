import { useState } from 'react';
import { api, byId, money, todayDate, useData } from '../lib';
import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import ReceiptViewer, { ReceiptDetail } from './ReceiptViewer';
import SplitEditor, { hasEmptyRows, splitRow, unassigned } from './SplitEditor';
import { CategoryCell, Field, Icon, Modal, NewButton, RowAction, Status, formValues, useAction } from '../ui';

const TYPES = { expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia' };
const SIGNS = { expense: '−', income: '+', transfer: '', adjustment: '' };
// Los ajustes se crean desde Cuentas: aquí se pueden ver y eliminar, no editar.
const LABELS = { ...TYPES, adjustment: 'Ajuste' };

function Editor({ initial, accounts, categories, onSave, onCancel }) {
  const [type, setType] = useState(initial?.type || 'expense');
  const [accountId, setAccountId] = useState(initial?.accountId || '');
  const [toAccountId, setToAccountId] = useState(initial?.toAccountId || '');
  const [currency, setCurrency] = useState(initial?.currency || 'PEN');
  const [amount, setAmount] = useState(initial && initial.type !== 'adjustment' ? String(initial.amount / 100) : '');
  const [categoryId, setCategoryId] = useState(initial?.categoryId || '');
  // null: una sola categoría. Con filas: el movimiento está dividido.
  const [rows, setRows] = useState(() => (initial?.splits?.length
    ? initial.splits.map((s) => splitRow(s.categoryId, (s.amount / 100).toFixed(2)))
    : null));
  const total = Math.max(0, amountToCents(amount) || 0);
  const [received, setReceived] = useState(initial?.toAmount ? String(initial.toAmount / 100) : '');
  const split = type !== 'transfer' && rows;
  const incomplete = split && (total <= 0 || hasEmptyRows(rows) || unassigned(rows, total) !== 0);
  const ownCategories = categories.filter((c) => c.kind === type);
  const changeType = (value) => {
    // Gastos e ingresos usan categorías distintas.
    setType(value);
    setCategoryId('');
    setRows(null);
  };
  const startSplit = () => setRows([splitRow(categoryId, amount), splitRow()]);
  const stopSplit = () => {
    setCategoryId(rows[0]?.categoryId || '');
    setRows(null);
  };
  const account = accounts.find((a) => a._id === accountId);
  const target = accounts.find((a) => a._id === toAccountId);
  const effective = account?.currency || currency;
  const crossCurrency = type === 'transfer' && target && target.currency !== effective;
  const options = (list) => list.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>);
  const selectable = (id) => accounts.filter((a) => !a.archived || a._id === id);

  const submit = (event) => {
    const values = formValues(event);
    if (incomplete) return;
    onSave({
      type,
      status: 'confirmed',
      date: values.date,
      amount: total,
      currency: effective,
      accountId: accountId || null,
      toAccountId: type === 'transfer' ? toAccountId || null : null,
      toAmount: crossCurrency ? amountToCents(received) : null,
      categoryId: split || type === 'transfer' ? null : categoryId || null,
      splits: split ? rows.map((r) => ({ categoryId: r.categoryId, amount: amountToCents(r.amount) })) : [],
      merchant: values.merchant || '',
      note: values.note || '',
    });
  };

  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Tipo"><select value={type} onChange={(e) => changeType(e.target.value)}>
        {Object.entries(TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select></Field>
      <Field label="Fecha"><input name="date" type="date" required defaultValue={initial?.date || todayDate()} /></Field>
      <div className="field"><span>Monto</span><AmountInput label="Monto" value={amount} onChange={setAmount} currency={effective} /></div>
      <Field label={type === 'transfer' ? 'Cuenta de origen' : 'Cuenta'}>
        <select value={accountId} required={type === 'transfer'} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">Sin cuenta</option>{options(selectable(initial?.accountId))}
        </select></Field>
      {!account && <Field label="Moneda"><select value={currency} onChange={(e) => setCurrency(e.target.value)}><option>PEN</option><option>USD</option></select></Field>}
      {type === 'transfer' ? (
        <Field label="Cuenta de destino"><select value={toAccountId} required onChange={(e) => setToAccountId(e.target.value)}>
          <option value="">Elige…</option>{options(selectable(initial?.toAccountId).filter((a) => a._id !== accountId))}
        </select></Field>
      ) : !split && (
        <Field label="Categoría"><select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">Sin categoría</option>
          {ownCategories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select></Field>
      )}
      {crossCurrency && <div className="field"><span>Monto recibido ({target.currency})</span><AmountInput label="Monto recibido" value={received} onChange={setReceived} currency={target.currency} /></div>}
      <Field label="Comercio o persona"><input name="merchant" maxLength="200" defaultValue={initial?.merchant} /></Field>
      <Field label="Nota"><input name="note" maxLength="500" defaultValue={initial?.note} /></Field>
      {type !== 'transfer' && (split ? (
        <SplitEditor rows={rows} onChange={setRows} categories={ownCategories} total={total} currency={effective} onRemoveSplit={stopSplit} />
      ) : (
        <div className="wide"><button type="button" className="link" onClick={startSplit}><Icon name="code-branch" /> Dividir en varias categorías</button></div>
      ))}
      <div className="actions">
        <button disabled={Boolean(incomplete)}>{initial?.status === 'pending' ? 'Confirmar' : 'Guardar'}</button>
        <button type="button" className="link" onClick={onCancel}>Cancelar</button>
      </div>
    </form>
  );
}

function ReceiptPeek({ id }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="peek">
      <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="receipt" /> {open ? 'Ocultar comprobante' : 'Ver comprobante mientras edito'}
      </button>
      {open && <ReceiptDetail id={id} />}
    </div>
  );
}

export default function Transactions({ month }) {
  const { data, error, reload } = useData([`/transactions?month=${month}`, '/transactions?status=pending', '/accounts', '/categories']);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [receiptId, setReceiptId] = useState(null);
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

  // El monto de un ajuste ya tiene signo.
  const amountText = (t) => (t.type === 'adjustment' && t.amount < 0
    ? `−${money(-t.amount, t.currency)}`
    : `${t.type === 'adjustment' ? '+' : SIGNS[t.type]}${money(t.amount, t.currency)}`);

  const table = (rows) => (
    <div className="scroll"><table className="cards movements">
      <thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th>Categoría</th><th>Cuenta</th><th className="num">Monto</th><th className="actions-head">Acciones</th></tr></thead>
      <tbody>{rows.map((t) => (
        <tr key={t._id}>
          <td className="c-date">{t.date}</td>
          <td className="c-type"><span className={`badge ${t.type}`}>{LABELS[t.type]}</span></td>
          <td className="c-detail">{t.merchant || t.note || '—'}</td>
          <td className="c-category"><CategoryCell transaction={t} names={categoryNames} /></td>
          <td className="c-account">{accountNames.get(t.accountId)?.name || '—'}{t.toAccountId && ` → ${accountNames.get(t.toAccountId)?.name}`}</td>
          <td className={`num c-amount ${t.type === 'income' ? 'in' : ''}`}>{amountText(t)}</td>
          <td className="c-actions">
            <div className="row-actions">
              {t.receiptId && <RowAction icon="receipt" label="Comprobante" onClick={() => setReceiptId(t.receiptId)} />}
              {t.type !== 'adjustment' && (t.status === 'pending'
                ? <RowAction icon="check" label="Revisar" tone="ok" onClick={() => openForm(t)} />
                : <RowAction icon="pen" label="Editar" onClick={() => openForm(t)} />)}
              <RowAction icon="trash" label="Eliminar" tone="danger" onClick={() => remove(t)} />
            </div>
          </td>
        </tr>
      ))}</tbody>
    </table></div>
  );

  return (
    <>
      {actionError}
      <NewButton label="Nuevo movimiento" onClick={() => openForm(null)} />
      {receiptId && <ReceiptViewer id={receiptId} onClose={() => setReceiptId(null)} />}
      {(creating || editing) && (
        <Modal title={editing ? 'Editar movimiento' : 'Nuevo movimiento'} onClose={close}>
          {formError}
          {editing?.receiptId && <ReceiptPeek id={editing.receiptId} />}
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
