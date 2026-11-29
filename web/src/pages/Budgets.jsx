import { useState } from 'react';
import { api, byId, money, toCents, useData } from '../lib';
import { Bar, Field, Icon, Modal, NewButton, RowAction, Stat, Status, formValues, useAction } from '../ui';

const CURRENCIES = ['PEN', 'USD'];

// Totales de una moneda. `expense` es todo el gasto del mes, tenga o no presupuesto.
function Totals({ currency, budgets, expense, month }) {
  const sum = (field) => budgets.reduce((total, b) => total + b[field], 0);
  const limit = sum('limit');
  const spent = sum('spent');
  const remaining = limit - spent;
  const outside = expense - spent;
  // Se redondea hacia abajo para no mostrar 100 % mientras quede presupuesto.
  const percent = Math.floor((spent / limit) * 100);
  const level = spent > limit ? 'exceeded' : spent >= limit * 0.8 ? 'warning' : 'ok';
  const show = (cents) => money(cents, currency);

  return (
    <section aria-label={`Totales de ${month} en ${currency}`}>
      <div className="tiles">
        <Stat tone="primary" icon="bullseye" label={`Total proyectado · ${currency}`} value={show(limit)}>
          <small>Presupuestos {show(sum('base'))} + recurrentes {show(sum('recurring'))}</small>
        </Stat>
        <Stat tone={level === 'ok' ? 'info' : 'warning'} icon="receipt" label={`Total gastado · ${currency}`} value={show(spent)}>
          <small>{percent}% de lo proyectado</small>
        </Stat>
        <Stat tone={remaining < 0 ? 'danger' : 'success'} icon={remaining < 0 ? 'triangle-exclamation' : 'piggy-bank'}
          label={`${remaining < 0 ? 'Excedido' : 'Disponible'} · ${currency}`} value={show(Math.abs(remaining))}>
          <small>{remaining < 0 ? 'Sobre el total proyectado' : 'Por gastar del total proyectado'}</small>
        </Stat>
      </div>
      <div className="card">
        <div className="row total">
          <div><b>Gastado frente a proyectado ({currency})</b><span>{show(spent)} de {show(limit)}</span></div>
          <Bar value={spent} max={limit} level={level} />
        </div>
        {outside > 0 && (
          <p className="muted outside">Además gastaste <b>{show(outside)}</b> fuera de lo proyectado. Gasto total del mes: <b>{show(expense)}</b>.</p>
        )}
      </div>
    </section>
  );
}

const shortMonth = (month) => new Intl.DateTimeFormat('es-PE', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${month}-01T00:00:00Z`));
const period = ({ startMonth, endMonth }) => {
  if (startMonth && endMonth) return startMonth === endMonth ? `Solo ${shortMonth(startMonth)}` : `${shortMonth(startMonth)} a ${shortMonth(endMonth)}`;
  if (startMonth) return `Desde ${shortMonth(startMonth)}, sin fin`;
  return endMonth ? `Hasta ${shortMonth(endMonth)}` : 'Sin fechas: todos los meses';
};

export default function Budgets({ month, goTo }) {
  const { data, error, reload } = useData([`/budgets?month=${month}`, '/categories', '/budgets/all',
    ...CURRENCIES.map((c) => `/analytics?month=${month}&currency=${c}`)]);
  const [run, actionError] = useAction();
  const [runForm, formError] = useAction();
  // null: cerrado; {}: nuevo; un presupuesto: edición.
  const [form, setForm] = useState(null);
  if (!data) return <Status error={error} />;
  const [budgets, categories, all, ...reports] = data;
  const outside = all.filter((b) => !budgets.some((line) => line.id === b._id));
  const names = byId(categories);

  const open = (budget) => runForm(async () => setForm(budget));
  const close = () => setForm(null);
  const save = (event) => {
    const values = formValues(event);
    const body = { ...values, amount: toCents(values.amount) };
    runForm(async () => {
      await api(form.id ? `/budgets/${form.id}` : '/budgets', { method: form.id ? 'PATCH' : 'POST', body });
      close();
      reload();
    });
  };
  const remove = (id) => window.confirm('¿Eliminar este presupuesto? Los recurrentes de la categoría seguirán contando.') && run(async () => {
    await api(`/budgets/${id}`, { method: 'DELETE' });
    reload();
  });

  return (
    <>
      <NewButton label="Nuevo presupuesto" onClick={() => open({})} />
      {actionError}
      {reports.map((report) => {
        const own = budgets.filter((b) => b.currency === report.currency);
        return own.length > 0 && <Totals key={report.currency} currency={report.currency} budgets={own} expense={report.expense} month={month} />;
      })}
      <section className="card">
        <h2>Avance de {month}</h2>
        {!budgets.length && <p className="muted">Aún no hay presupuestos ni recurrentes en este mes.</p>}
        {budgets.map((b) => {
          const name = b.categoryId ? names.get(b.categoryId)?.name : 'Recurrentes sin categoría';
          return (
            <div className="row" key={`${b.categoryId}-${b.currency}`}>
              <div>
                <b>{name} ({b.currency})</b>
                <span>{money(b.spent, b.currency)} de {money(b.limit, b.currency)} · {b.remaining >= 0
                  ? `quedan ${money(b.remaining, b.currency)}` : `excedido en ${money(-b.remaining, b.currency)}`}</span>
                <span className="row-actions">
                  {b.id ? (
                    <>
                      <RowAction icon="pen" label={`Editar presupuesto de ${name} (${b.currency})`} onClick={() => open(b)} />
                      <RowAction icon="trash" tone="danger" label={`Eliminar presupuesto de ${name} (${b.currency})`} onClick={() => remove(b.id)} />
                    </>
                  ) : <RowAction icon="rotate" label={`Ver recurrentes de ${name} (${b.currency})`} onClick={() => goTo('Recurrentes')} />}
                </span>
              </div>
              <Bar value={b.spent} max={b.limit} level={b.level} />
              {b.id && <small className="muted breakdown"><Icon name="calendar" /> {period(b)}</small>}
              {b.recurring > 0 && (
                <small className="muted breakdown">
                  <Icon name="rotate" /> {b.id ? `Presupuesto ${money(b.base, b.currency)} + recurrentes ${money(b.recurring, b.currency)}` : `Solo recurrentes ${money(b.recurring, b.currency)}`}: {b.recurringNames.join(', ')}
                </small>
              )}
            </div>
          );
        })}
      </section>
      {outside.length > 0 && (
        <section className="card">
          <h2>Presupuestos fuera de {month}</h2>
          <ul>{outside.map((b) => {
            const name = names.get(b.categoryId)?.name;
            // Al editar se usan los mismos campos que en las líneas del mes.
            const editable = { ...b, id: b._id, base: b.amount };
            return (
              <li key={b._id}>
                <span>{name} · {money(b.amount, b.currency)} <small className="muted">{period(b)}</small></span>
                <span className="row-actions">
                  <RowAction icon="pen" label={`Editar presupuesto de ${name} (${b.currency})`} onClick={() => open(editable)} />
                  <RowAction icon="trash" tone="danger" label={`Eliminar presupuesto de ${name} (${b.currency})`} onClick={() => remove(b._id)} />
                </span>
              </li>
            );
          })}</ul>
        </section>
      )}
      {form && (
        <Modal title={form.id ? 'Editar presupuesto' : 'Nuevo presupuesto'} onClose={close}>
          {formError}
          <p className="muted">
            {form.id && 'El cambio se aplica a todos los meses del periodo. Para conservar los anteriores, pon fin a este y crea otro. '}
            <b>Los recurrentes se suman aparte: no los incluyas en este monto.</b>
          </p>
          <form className="grid" onSubmit={save}>
        <Field label="Categoría"><select name="categoryId" required defaultValue={form.categoryId}>
          {categories.filter((c) => c.kind === 'expense').map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select></Field>
        <Field label="Moneda"><select name="currency" defaultValue={form.currency}><option>PEN</option><option>USD</option></select></Field>
        <Field label="Monto mensual"><input name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required defaultValue={form.base ? form.base / 100 : ''} /></Field>
        <Field label="Desde (opcional)"><input name="startMonth" type="month" defaultValue={form.id ? form.startMonth || '' : month} /></Field>
        <Field label="Hasta (opcional, incluido)"><input name="endMonth" type="month" defaultValue={form.endMonth || ''} /></Field>
        <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={close}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}
