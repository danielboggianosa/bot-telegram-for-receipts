import { useState } from 'react';
import { api, byId, money, toCents, useData } from '../lib';
import { Bar, Field, Modal, NewButton, Status, formValues, useAction } from '../ui';

export default function Budgets({ month }) {
  const { data, error, reload } = useData([`/budgets?month=${month}`, '/categories']);
  const [run, actionError] = useAction();
  const [runForm, formError] = useAction();
  const [creating, setCreating] = useState(false);
  if (!data) return <Status error={error} />;
  const [budgets, categories] = data;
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
