import { useState } from 'react';
import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import { api, byId, dayMonth, money, useData } from '../lib';
import { Bar, Field, Icon, Modal, NewButton, RowAction, Status, formValues, useAction } from '../ui';
import BudgetDetail from './BudgetDetail';
import BudgetTotals from './BudgetTotals';
import { PaydayModal, PeriodHeader, PeriodModal } from './PayPeriod';

const CURRENCIES = ['PEN', 'USD'];

function BudgetForm({ budget, categories, closed, onSave, onCancel }) {
  const [amount, setAmount] = useState(budget.base ? (budget.base / 100).toFixed(2) : '');
  const [currency, setCurrency] = useState(budget.currency || 'PEN');
  const [once, setOnce] = useState(Boolean(budget.once));
  const submit = (event) => {
    const values = formValues(event);
    onSave({ categoryId: values.categoryId, currency, amount: amountToCents(amount), once });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Categoría"><select name="categoryId" required defaultValue={budget.categoryId}>
        {categories.filter((c) => c.kind === 'expense').map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
      </select></Field>
      <Field label="Moneda"><select value={currency} onChange={(e) => setCurrency(e.target.value)}><option>PEN</option><option>USD</option></select></Field>
      <div className="field"><span>Monto por periodo</span><AmountInput label="Monto por periodo" value={amount} onChange={setAmount} currency={currency} /></div>
      {!closed && (
        <div className="wide recurrence">
          <label className="check">
            <input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} />
            <span><b>Solo este periodo</b> (por ejemplo, pagos atrasados)</span>
          </label>
        </div>
      )}
      <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

export default function PeriodBudgets({ period, goTo, reloadPeriods, showCurrent }) {
  const { data, error, reload } = useData([`/periods/${period.id}/progress`, '/categories',
    ...CURRENCIES.map((c) => `/analytics?period=${period.id}&currency=${c}`)]);
  const [run, actionError] = useAction();
  const [runForm, formError] = useAction();
  // null: cerrado; { kind: 'budget' | 'payday' | 'period', budget }
  const [modal, setModal] = useState(null);
  const [viewing, setViewing] = useState(null);
  if (viewing) {
    return <BudgetDetail path={`/periods/${period.id}/movements?category=${viewing.categoryId || ''}&currency=${viewing.currency}`} unit="periodo" onBack={() => setViewing(null)} />;
  }
  if (!data) return <Status error={error} />;
  const [{ lines }, categories, ...reports] = data;
  const names = byId(categories);
  const label = `${dayMonth(period.start)} al ${dayMonth(period.end)}`;

  const open = (kind, budget = {}) => runForm(async () => setModal({ kind, budget }));
  const close = () => setModal(null);
  const base = `/periods/${period.id}/budgets`;
  const save = (body) => runForm(async () => {
    const { id } = modal.budget;
    await api(id ? `${base}/${id}` : base, { method: id ? 'PATCH' : 'POST', body });
    close();
    reload();
  });
  const remove = (line) => window.confirm(`¿Quitar este presupuesto del periodo? ${period.open ? 'Tampoco se copiará a los siguientes. ' : ''}Los recurrentes de la categoría seguirán contando.`)
    && run(async () => {
      await api(`${base}/${line.id}`, { method: 'DELETE' });
      reload();
    });
  const undo = () => window.confirm(`¿Deshacer el periodo que empieza el ${dayMonth(period.start)}? Se pierden los cambios de presupuestos hechos en él. Tus movimientos, incluido el sueldo, no se borran.`)
    && run(async () => {
      await api(`/periods/${period.id}`, { method: 'DELETE' });
      showCurrent();
      reloadPeriods();
    });

  return (
    <>
      <NewButton label="Nuevo presupuesto" onClick={() => open('budget')} />
      {actionError}
      <PeriodHeader period={period}>
        {period.open && <button type="button" onClick={() => open('payday')}><Icon name="money-bill-wave" /> Ya me pagaron</button>}
        <button type="button" className="link" onClick={() => open('period')}>Corregir fecha</button>
        {period.open && <button type="button" className="link danger" onClick={undo}>Deshacer periodo</button>}
      </PeriodHeader>
      {reports.map((report) => {
        const own = lines.filter((b) => b.currency === report.currency);
        return (own.length > 0 || report.income > 0) && <BudgetTotals key={report.currency} currency={report.currency} budgets={own}
          expense={report.expense} income={report.income} label={label} scope="periodo" />;
      })}
      <section className="card">
        <h2>Presupuestos del periodo</h2>
        {!lines.length && <p className="muted">Este periodo no tiene presupuestos ni cobros recurrentes.</p>}
        {lines.map((b) => {
          const name = b.categoryId ? names.get(b.categoryId)?.name : 'Recurrentes sin categoría';
          return (
            <div className="row" key={`${b.categoryId}-${b.currency}`}>
              <div>
                <b>{name} ({b.currency}){b.once && <span className="badge recurring">Solo este periodo</span>}</b>
                <span>{money(b.spent, b.currency)} de {money(b.limit, b.currency)} · {b.remaining >= 0
                  ? `quedan ${money(b.remaining, b.currency)}` : `excedido en ${money(-b.remaining, b.currency)}`}</span>
                <span className="row-actions">
                  <RowAction icon="list" label={`Ver movimientos de ${name} (${b.currency})`} onClick={() => setViewing(b)} />
                  {b.id ? (
                    <>
                      <RowAction icon="pen" label={`Editar presupuesto de ${name} (${b.currency})`} onClick={() => open('budget', b)} />
                      <RowAction icon="trash" tone="danger" label={`Eliminar presupuesto de ${name} (${b.currency})`} onClick={() => remove(b)} />
                    </>
                  ) : <RowAction icon="rotate" label={`Ver recurrentes de ${name} (${b.currency})`} onClick={() => goTo('Recurrentes')} />}
                </span>
              </div>
              <Bar value={b.spent} max={b.limit} level={b.level} />
              {b.recurring > 0 && (
                <small className="muted breakdown">
                  <Icon name="rotate" /> {b.id ? `Presupuesto ${money(b.base, b.currency)} + recurrentes ${money(b.recurring, b.currency)}` : `Solo recurrentes ${money(b.recurring, b.currency)}`}: {b.recurringNames.join(', ')}
                </small>
              )}
            </div>
          );
        })}
      </section>
      {modal?.kind === 'budget' && (
        <Modal title={modal.budget.id ? 'Editar presupuesto' : 'Nuevo presupuesto'} onClose={close}>
          {formError}
          <p className="muted">
            {period.open ? 'Vale para este periodo y se copia a los siguientes. ' : 'Este periodo ya cerró: el cambio solo lo afecta a él. '}
            <b>Los recurrentes se suman aparte: no los incluyas en este monto.</b>
          </p>
          <BudgetForm budget={modal.budget} categories={categories} closed={!period.open} onSave={save} onCancel={close} />
        </Modal>
      )}
      {modal?.kind === 'payday' && <PaydayModal current={period} onClose={close} onDone={() => { close(); showCurrent(); reloadPeriods(); }} />}
      {modal?.kind === 'period' && <PeriodModal period={period} onClose={close} onDone={() => { close(); reloadPeriods(); reload(); }} />}
    </>
  );
}
