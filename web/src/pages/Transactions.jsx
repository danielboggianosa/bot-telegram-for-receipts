import { useEffect, useState } from 'react';
import ReceiptUpload from './ReceiptUpload';
import { api, byId, money, todayDate, useData } from '../lib';
import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import ReceiptViewer, { ReceiptDetail } from './ReceiptViewer';
import SplitEditor, { hasEmptyRows, splitRow, unassigned } from './SplitEditor';
import SharesEditor, { shareRow, sharesOf, splitEqually, toShares } from './SharesEditor';
import { CategoryCell, Field, Icon, Modal, NewButton, RowAction, Status, formValues, useAction } from '../ui';
import { useSort } from '../sort';

const TYPES = { expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia' };
const SIGNS = { expense: '−', income: '+', transfer: '', adjustment: '' };
// Los ajustes se crean desde Cuentas: aquí se pueden ver y eliminar, no editar.
const LABELS = { ...TYPES, adjustment: 'Ajuste' };

function Editor({ initial, accounts, categories, recurring, onSave, onCancel }) {
  // null: sin tocar la casilla de recurrente.
  const [marked, setRecurrent] = useState(null);
  // '' decide por el nombre del comercio; 'new' fuerza uno nuevo; un id vincula a ese recurrente.
  const [planChoice, setPlanChoice] = useState(initial?.recurringId || '');
  const [choosing, setChoosing] = useState(false);
  const [merchant, setMerchant] = useState(initial?.merchant || '');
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
  const [shares, setShares] = useState(() => sharesOf(initial).map(shareRow));
  const sharing = shares.length > 0;
  const startSharing = (on) => setShares(on ? splitEqually([shareRow()], total) : shares.filter((r) => r.settledAt));
  const split = type !== 'transfer' && rows;
  const plans = recurring.filter((p) => p.currency === (accounts.find((a) => a._id === accountId)?.currency || currency));
  const sameName = plans.filter((p) => !p.endMonth && p.name.trim().toLowerCase() === merchant.trim().toLowerCase());
  // Si el comercio es el de un recurrente, se marca solo como su pago (puedes desmarcarlo).
  const matched = type === 'expense' && sameName.length === 1 && merchant.trim() !== (initial?.merchant || '').trim();
  const recurrent = marked ?? (Boolean(initial?.recurringId) || matched);
  const linkedPlan = planChoice === 'new' ? null
    : plans.find((p) => p._id === planChoice) || (sameName.length === 1 ? sameName[0] : null);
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
    const isRecurrent = type === 'expense' && recurrent;
    onSave({
      recurringId: isRecurrent ? linkedPlan?._id || null : null,
      makeRecurring: isRecurrent && !linkedPlan,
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
      merchant,
      note: values.note || '',
      // Lo ya devuelto se conserva tal cual (el servidor tampoco deja cambiarlo).
      shares: type === 'expense' ? toShares(shares) : [],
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
      <Field label="Comercio o persona"><input name="merchant" maxLength="200" value={merchant} onChange={(e) => setMerchant(e.target.value)} /></Field>
      <Field label="Nota"><input name="note" maxLength="500" defaultValue={initial?.note} /></Field>
      {type === 'expense' && (
        <div className="wide recurrence">
          <label className="check">
            <input type="checkbox" checked={recurrent} onChange={(e) => setRecurrent(e.target.checked)} />
            <span><b>Gasto recurrente</b> (se repite cada mes)</span>
          </label>
          {recurrent && (
            <p className="muted" aria-live="polite">
              {linkedPlan ? <>Se registrará como pago de <b>{linkedPlan.name}</b> ({money(linkedPlan.amount, linkedPlan.currency)}).</> : 'Se creará un recurrente mensual con este gasto.'}
              {plans.length > 0 && !choosing && <> <button type="button" className="link" onClick={() => setChoosing(true)}>Cambiar</button></>}
            </p>
          )}
          {recurrent && choosing && (
            <Field label="Pago de">
              <select value={linkedPlan?._id || 'new'} onChange={(e) => setPlanChoice(e.target.value)}>
                <option value="new">Crear un recurrente nuevo</option>
                {plans.map((p) => <option key={p._id} value={p._id}>{p.name} ({money(p.amount, p.currency)})</option>)}
              </select>
            </Field>
          )}
        </div>
      )}
      {type === 'expense' && (
        <div className="wide recurrence">
          <label className="check">
            <input type="checkbox" checked={sharing} disabled={shares.some((r) => r.settledAt)} onChange={(e) => startSharing(e.target.checked)} />
            <span><b>Gasto compartido</b> (una o más personas te deben una parte)</span>
          </label>
          {sharing && <SharesEditor rows={shares} onChange={setShares} total={total} currency={effective} />}
        </div>
      )}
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

// Gastos fuera de presupuesto agrupados por categoría: ayuda a decidir si algo merece su propio presupuesto.
// Un gasto dividido suma cada parte en su propia categoría.
function OutsideSummary({ list, categoryNames }) {
  const sort = useSort();
  const groups = new Map();
  for (const t of list.filter((x) => x.outside > 0)) {
    const parts = t.outsideParts || [{ categoryId: t.categoryId || null, amount: t.outside }];
    for (const part of parts) {
      const name = part.categoryId ? categoryNames.get(part.categoryId)?.name || 'Categoría borrada' : 'Sin categoría';
      const id = `${part.categoryId}|${t.currency}`;
      const g = groups.get(id) || { name, currency: t.currency, amount: 0, count: 0 };
      g.amount += part.amount;
      g.count += 1;
      groups.set(id, g);
    }
  }
  const rows = [...groups.values()].sort((a, b) => b.amount - a.amount);
  if (!rows.length) return null;
  const columns = {
    name: ['Categoría', (r) => r.name],
    count: ['Gastos', (r) => r.count],
    amount: ['Fuera de presupuesto', (r) => [r.currency, r.amount]],
  };
  return (
    <div className="outside-summary">
      <p className="muted">Gastos que no entraron en ningún presupuesto ni recurrente de su periodo (solo tu parte, si fue compartido). Si una categoría se repite, quizá merece su propio presupuesto.</p>
      <table className="compact">
        <thead><tr>{sort.heads(columns)}</tr></thead>
        <tbody>{sort.rows(rows, columns).map((r) => <tr key={`${r.name}|${r.currency}|${r.amount}`}><td>{r.name}</td><td>{r.count}</td><td><b>{money(r.amount, r.currency)}</b></td></tr>)}</tbody>
      </table>
    </div>
  );
}

export default function Transactions({ month }) {
  const [filters, setFilters] = useState({ text: '', type: '', categoryId: '', accountId: '' });
  // Con «todo el historial», la búsqueda va al servidor; se espera a que dejes de escribir.
  const [history, setHistory] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(filters.text.trim()), 400);
    return () => clearTimeout(timer);
  }, [filters.text]);
  const searching = history && query.length >= 2;
  const { data, error, reload } = useData([searching ? `/transactions?q=${encodeURIComponent(query)}` : `/transactions?month=${month}`, '/transactions?status=pending', '/accounts', '/categories', `/recurring?month=${month}`]);
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [receiptId, setReceiptId] = useState(null);
  const [runForm, formError] = useAction();
  const [notice, setNotice] = useState('');
  const [run, actionError] = useAction();
  const [selected, setSelected] = useState(new Set());
  const listSort = useSort();
  const pendingSort = useSort();
  if (!data) return <Status error={error} />;
  const [list, pending, accounts, categories, { plans: recurring }] = data;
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

  const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Busca en detalle, nota y monto; los demás filtros son exactos.
  const matches = (t) => {
    const words = plain(filters.text).split(/\s+/).filter(Boolean);
    const haystack = plain(`${t.merchant} ${t.note} ${(t.amount / 100).toFixed(2)}`);
    const categories = t.splits?.length ? t.splits.map((s) => s.categoryId) : [t.categoryId];
    return words.every((w) => haystack.includes(w))
      && (!filters.type || t.type === filters.type)
      && (!filters.categoryId || (filters.categoryId === 'outside' ? t.outside > 0
        : categories.includes(filters.categoryId === 'none' ? null : filters.categoryId)))
      && (!filters.accountId || t.accountId === filters.accountId || t.toAccountId === filters.accountId
        || (filters.accountId === 'none' && !t.accountId));
  };
  const setFilter = (key) => (e) => { setFilters({ ...filters, [key]: e.target.value }); setSelected(new Set()); };
  const filtering = Object.values(filters).some(Boolean);
  const confirmed = list.filter((t) => t.status === 'confirmed' && matches(t));
  const editable = confirmed.filter((t) => t.type !== 'adjustment');
  const chosen = editable.filter((t) => selected.has(t._id));
  const toggle = (id) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const total = (type) => confirmed.filter((t) => t.type === type).reduce((m, t) => ({ ...m, [t.currency]: (m[t.currency] || 0) + t.amount }), {});
  const totals = Object.entries(total('expense')).map(([c, v]) => money(v, c)).join(' · ');
  const batch = (changes) => run(async () => {
    const { updated, failed } = await api('/transactions/batch', { method: 'POST', body: { ids: chosen.map((t) => t._id), changes } });
    setNotice(`${updated} movimientos actualizados${failed.length ? `; ${failed.length} no se pudieron cambiar (${failed[0].error})` : ''}.`);
    setSelected(new Set());
    reload();
  });
  const sameCurrency = new Set(chosen.map((t) => t.currency)).size === 1 ? chosen[0]?.currency : null;
  const onlyExpenses = chosen.length > 0 && chosen.every((t) => t.type === 'expense');

  const columns = {
    date: ['Fecha', (t) => t.date],
    type: ['Tipo', (t) => LABELS[t.type]],
    merchant: ['Comercio', (t) => t.merchant],
    note: ['Detalle', (t) => t.note],
    category: ['Categoría', (t) => categoryNames.get(t.splits?.[0]?.categoryId || t.categoryId)?.name],
    account: ['Cuenta', (t) => accountNames.get(t.accountId)?.name],
    amount: ['Monto', (t) => [t.currency, t.amount], 'num'],
  };

  const table = (rows, selectable = false, sort = selectable ? listSort : pendingSort) => (
    <>{sort.select(columns)}<div className="scroll"><table className="cards movements">
      <thead><tr>{selectable && <th className="c-pick"><input type="checkbox" aria-label="Elegir todos"
        checked={editable.length > 0 && chosen.length === editable.length}
        onChange={() => setSelected(chosen.length === editable.length ? new Set() : new Set(editable.map((t) => t._id)))} /></th>}{sort.heads(columns)}<th className="actions-head">Acciones</th></tr></thead>
      <tbody>{sort.rows(rows, columns).map((t) => (
        <tr key={t._id} className={selected.has(t._id) ? 'selected' : ''}>
          {selectable && <td className="c-pick">{t.type !== 'adjustment' && (
            <input type="checkbox" aria-label={`Elegir ${t.merchant || t.note || t.date}`} checked={selected.has(t._id)} onChange={() => toggle(t._id)} />)}</td>}
          <td className="c-date">{t.date}</td>
          <td className="c-type"><span className={`badge ${t.type}`}>{LABELS[t.type]}</span></td>
          <td className="c-merchant">{t.merchant || '—'}</td>
          <td className="c-detail">{t.note || (t.merchant ? '' : '—')}{t.historical && <span className="badge historical" title="No cuenta en saldos ni presupuestos"><Icon name="clock-rotate-left" /> Histórico</span>}{t.recurringId && <span className="badge recurring"><Icon name="rotate" /> Recurrente</span>}{sharesOf(t).map((s) => <span key={s.with} className={`badge shared ${s.settledAt ? 'settled' : ''}`}><Icon name="user-group" /> {s.with} {s.settledAt ? 'pagó' : 'debe'} {money(s.amount, t.currency)}</span>)}</td>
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
    </table></div></>
  );

  return (
    <>
      {actionError}
      <NewButton label="Nuevo movimiento" onClick={() => openForm(null)} />
      <div className="page-tools"><ReceiptUpload onDone={reload} onReview={openForm} /></div>
      {receiptId && <ReceiptViewer id={receiptId} onClose={() => setReceiptId(null)} />}
      {(creating || editing) && (
        <Modal title={editing ? 'Editar movimiento' : 'Nuevo movimiento'} onClose={close}>
          {formError}
          {editing?.receiptId && <ReceiptPeek id={editing.receiptId} />}
          <Editor key={editing?._id || 'new'} initial={editing} accounts={accounts} categories={categories} recurring={recurring}
            onSave={save} onCancel={close} />
        </Modal>
      )}
      {pending.length > 0 && <section className="card"><h2>Por revisar ({pending.length})</h2>
        <p className="muted">No cuentan en saldos, presupuestos ni análisis hasta que los confirmes.</p>{table(pending)}</section>}
      <section className="card">
        <h2>Movimientos de {month}</h2>
        <div className="filter-bar">
          <input type="search" placeholder="Buscar comercio, nota o monto" aria-label="Buscar" value={filters.text} onChange={setFilter('text')} />
          <label className="check" title="Busca en todos los meses, no solo en el elegido"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} /> Todo el historial</label>
          <select aria-label="Tipo" value={filters.type} onChange={setFilter('type')}>
            <option value="">Todos los tipos</option>{Object.entries(LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select aria-label="Categoría" value={filters.categoryId} onChange={setFilter('categoryId')}>
            <option value="">Todas las categorías</option><option value="outside">Fuera de presupuesto</option><option value="none">Sin categoría</option>
            {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </select>
          <select aria-label="Cuenta" value={filters.accountId} onChange={setFilter('accountId')}>
            <option value="">Todas las cuentas</option><option value="none">Sin cuenta</option>
            {accounts.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
          </select>
          {filtering && <button type="button" className="link" onClick={() => setFilters({ text: '', type: '', categoryId: '', accountId: '' })}>Limpiar</button>}
        </div>
        {filtering && <p className="muted">{confirmed.length} movimientos{totals && ` · gastos ${totals}`}</p>}
        {filters.categoryId === 'outside' && <OutsideSummary list={confirmed} categoryNames={categoryNames} />}
        {chosen.length > 0 && (
          <div className="batch-bar" role="region" aria-label="Acciones para los elegidos">
            <b>{chosen.length} elegidos</b>
            {onlyExpenses && (
              <select aria-label="Cambiar categoría" value="" onChange={(e) => e.target.value && batch({ categoryId: e.target.value })}>
                <option value="">Cambiar categoría…</option>
                {categories.filter((c) => c.kind === 'expense').map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
            )}
            {sameCurrency && (
              <select aria-label="Cambiar cuenta" value="" onChange={(e) => e.target.value && batch({ accountId: e.target.value })}>
                <option value="">Cambiar cuenta…</option>
                {accounts.filter((a) => a.currency === sameCurrency && !a.archived).map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
              </select>
            )}
            {!onlyExpenses && <small className="muted">La categoría en lote es solo para gastos.</small>}
            <button type="button" className="link" onClick={() => setSelected(new Set())}>Quitar selección</button>
          </div>
        )}
        {confirmed.length ? table(confirmed, true)
          : <p className="muted">{filtering ? 'Ningún movimiento coincide con los filtros.' : 'No hay movimientos.'}</p>}
      </section>
      <p><button className="link" onClick={importReceipts}>Importar recibos guardados anteriormente</button> {notice}</p>
    </>
  );
}
