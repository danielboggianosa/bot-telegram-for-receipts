import { useState } from 'react';
import { api, byId, money, toCents, useData } from '../lib';
import { Bar, Field, Modal, NewButton, Stat, Status, formValues, useAction } from '../ui';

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
          <small>{budgets.length} {budgets.length === 1 ? 'categoría' : 'categorías'} con presupuesto</small>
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
          <p className="muted outside">Además gastaste <b>{show(outside)}</b> en categorías sin presupuesto. Gasto total del mes: <b>{show(expense)}</b>.</p>
        )}
      </div>
    </section>
  );
}

export default function Budgets({ month }) {
  const { data, error, reload } = useData([`/budgets?month=${month}`, '/categories',
    ...CURRENCIES.map((c) => `/analytics?month=${month}&currency=${c}`)]);
  const [run, actionError] = useAction();
  const [runForm, formError] = useAction();
  const [creating, setCreating] = useState(false);
  if (!data) return <Status error={error} />;
  const [budgets, categories, ...reports] = data;
  const names = byId(categories);

  const save = (event) => {
    const form = event.currentTarget;
    const values = formValues(event);
    runForm(async () => {
      await api('/budgets', { method: 'PUT', body: { ...values, amount: toCents(values.amount) } });
      form.reset();
      setCreating(false);
      reload();
    });
  };
  const remove = (id) => window.confirm('¿Eliminar este presupuesto?') && run(async () => {
    await api(`/budgets/${id}`, { method: 'DELETE' });
    reload();
  });

  return (
    <>
      <NewButton label="Nuevo presupuesto" onClick={() => runForm(async () => setCreating(true))} />
      {actionError}
      {reports.map((report) => {
        const own = budgets.filter((b) => b.currency === report.currency);
        return own.length > 0 && <Totals key={report.currency} currency={report.currency} budgets={own} expense={report.expense} month={month} />;
      })}
      <section className="card">
        <h2>Avance de {month}</h2>
        {!budgets.length && <p className="muted">Aún no hay presupuestos.</p>}
        {budgets.map((b) => (
          <div className="row" key={b.id}>
            <div>
              <b>{names.get(b.categoryId)?.name} ({b.currency})</b>
              <span>{money(b.spent, b.currency)} de {money(b.limit, b.currency)} · {b.remaining >= 0
                ? `quedan ${money(b.remaining, b.currency)}` : `excedido en ${money(-b.remaining, b.currency)}`}
                {' '}<button className="link danger" onClick={() => remove(b.id)}>Eliminar</button></span>
            </div>
            <Bar value={b.spent} max={b.limit} level={b.level} />
          </div>
        ))}
      </section>
      {creating && (
        <Modal title="Presupuesto mensual" onClose={() => setCreating(false)}>
          {formError}
          <p className="muted">Si la categoría ya tiene presupuesto en esa moneda, se reemplaza el monto.</p>
          <form className="grid" onSubmit={save}>
        <Field label="Categoría"><select name="categoryId" required>
          {categories.filter((c) => c.kind === 'expense').map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select></Field>
        <Field label="Moneda"><select name="currency"><option>PEN</option><option>USD</option></select></Field>
        <Field label="Monto mensual"><input name="amount" type="number" step="0.01" min="0.01" required /></Field>
        <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={() => setCreating(false)}>Cancelar</button></div>
          </form>
        </Modal>
      )}
    </>
  );
}
