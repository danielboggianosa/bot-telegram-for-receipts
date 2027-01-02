import { useState } from 'react';
import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import { api, byId, dayMonth, money, todayDate, useData } from '../lib';
import { Bar, Field, Modal, NewButton, RowAction, Stat, Status, formValues, useAction } from '../ui';
import { useSort } from '../sort';
import LinkPayment from './LinkPayment';

const STATUS = { paid: 'Pagado', due: 'Pendiente', review: 'Por revisar' };
const toText = (cents) => (cents / 100).toFixed(2);
const monthName = (month) => new Intl.DateTimeFormat('es-PE', { month: 'short', year: '2-digit', timeZone: 'UTC' })
  .format(new Date(`${month}-01T00:00:00Z`));

// Fecha sugerida de pago: el día habitual, ajustado a la duración del mes.
function dueDate(month, day) {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

function PlanForm({ plan, month, accounts, categories, onSave, onCancel }) {
  const [amount, setAmount] = useState(plan.amount ? toText(plan.amount) : '');
  const [currency, setCurrency] = useState(plan.currency || 'PEN');
  const submit = (event) => {
    const values = formValues(event);
    onSave({
      name: values.name,
      amount: amountToCents(amount),
      currency,
      day: Number(values.day),
      categoryId: values.categoryId || null,
      accountId: values.accountId || null,
      startMonth: values.startMonth,
      endMonth: values.endMonth || null,
    });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Nombre"><input name="name" required maxLength="100" defaultValue={plan.name} /></Field>
      <div className="field"><span>Monto habitual</span><AmountInput label="Monto habitual" value={amount} onChange={setAmount} currency={currency} /></div>
      <Field label="Moneda"><select value={currency} disabled={Boolean(plan._id)} onChange={(e) => setCurrency(e.target.value)}><option>PEN</option><option>USD</option></select></Field>
      <Field label="Día de pago"><input name="day" type="number" min="1" max="31" required defaultValue={plan.day || 1} /></Field>
      <Field label="Categoría"><select name="categoryId" defaultValue={plan.categoryId || ''}>
        <option value="">Sin categoría</option>
        {categories.filter((c) => c.kind === 'expense').map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
      </select></Field>
      <Field label="Cuenta habitual"><select key={currency} name="accountId" defaultValue={plan.accountId || ''}>
        <option value="">Sin cuenta</option>
        {accounts.filter((a) => a.currency === currency && (!a.archived || a._id === plan.accountId)).map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
      </select></Field>
      <Field label="Desde"><input name="startMonth" type="month" required defaultValue={plan.startMonth || month} /></Field>
      <Field label="Último mes (opcional)"><input name="endMonth" type="month" defaultValue={plan.endMonth || ''} /></Field>
      <p className="muted wide">El nombre sirve para reconocer los recibos del bot: debe ser igual al del comercio.</p>
      <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

function PayForm({ plan, month, accounts, onSave, onCancel }) {
  const [amount, setAmount] = useState(toText(plan.amount));
  const submit = (event) => {
    const values = formValues(event);
    onSave({ date: values.date, amount: amountToCents(amount), accountId: values.accountId || null });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Fecha de pago"><input name="date" type="date" required min={`${month}-01`} max={dueDate(month, 31)}
        defaultValue={todayDate().startsWith(month) ? todayDate() : dueDate(month, plan.day)} /></Field>
      <div className="field"><span>Monto pagado</span><AmountInput label="Monto pagado" value={amount} onChange={setAmount} currency={plan.currency} /></div>
      <Field label="Cuenta"><select name="accountId" defaultValue={plan.accountId || ''}>
        <option value="">Sin cuenta</option>
        {accounts.filter((a) => a.currency === plan.currency && !a.archived).map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
      </select></Field>
      <p className="muted wide">Se creará un gasto. Si ya lo registraste, cancela y vincúlalo desde Movimientos → Editar, para no duplicarlo.</p>
      <div className="actions"><button>Registrar pago</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

export default function Recurring({ month, period }) {
  const range = period ? `period=${period.id}` : `month=${month}`;
  const sort = useSort();
  const historySort = useSort();
  const { data, error, reload } = useData([`/recurring?${range}`, '/accounts', '/categories']);
  const scope = period ? 'del periodo' : 'del mes';
  const span = period ? `${dayMonth(period.start)} al ${dayMonth(period.end)}` : month;
  // { kind: 'plan' | 'pay', plan }
  const [form, setForm] = useState(null);
  const [run, actionError] = useAction();
  const [runForm, formError] = useAction();
  if (!data) return <Status error={error} />;
  const [report, accounts, categories] = data;
  const plans = byId(report.plans);
  const categoryNames = byId(categories);

  // En un periodo cada cobro puede ser de un mes distinto; el pago se registra en el suyo.
  const open = (kind, plan = {}, payMonth = report.month) => runForm(async () => setForm({ kind, plan, payMonth }));
  const close = () => setForm(null);
  const send = (path, method, body) => runForm(async () => {
    await api(path, { method, body });
    close();
    reload();
  });
  const remove = (plan) => window.confirm(`¿Eliminar el recurrente "${plan.name}"? Sus gastos se conservan, pero dejan de estar vinculados. Para conservar el historial, usa mejor «Último mes».`)
    && run(async () => {
      await api(`/recurring/${plan._id}`, { method: 'DELETE' });
      reload();
    });
  const inactive = report.plans.filter((p) => !report.items.some((i) => i.id === p._id));
  const planActions = (plan) => (
    <>
      <RowAction icon="pen" label="Editar" onClick={() => open('plan', plan)} />
      <RowAction icon="trash" label="Eliminar" tone="danger" onClick={() => remove(plan)} />
    </>
  );

  const columns = {
    due: [period ? 'Cobro' : 'Día', (i) => (period ? i.due : plans.get(i.id).day)],
    status: ['Estado', (i) => (i.paidBefore ? 'Pagado antes' : STATUS[i.status])],
    name: ['Nombre', (i) => plans.get(i.id).name],
    category: ['Categoría', (i) => categoryNames.get(plans.get(i.id).categoryId)?.name],
    usual: ['Habitual', (i) => [plans.get(i.id).currency, plans.get(i.id).amount]],
    paid: ['Pagado', (i) => (i.status === 'paid' ? [plans.get(i.id).currency, i.paid] : null), 'num'],
  };
  const historyColumns = {
    name: ['Recurrente', (row) => plans.get(row.id).name],
    ...Object.fromEntries(report.months.map((month, index) => [month, [monthName(month),
      (row) => (row.months[index].status === 'paid' ? row.months[index].paid : null)]])),
  };

  return (
    <>
      <NewButton label="Nuevo recurrente" onClick={() => open('plan')} />
      {form && (
        <Modal title={form.kind === 'pay' ? `Pago de ${form.plan.name}` : form.plan._id ? 'Editar recurrente' : 'Nuevo recurrente'} onClose={close}>
          {formError}
          {form.kind === 'pay' && <LinkPayment plan={form.plan} month={form.payMonth} onDone={() => { close(); reload(); }} />}
          {form.kind === 'pay'
            ? <PayForm plan={form.plan} month={form.payMonth} accounts={accounts} onCancel={close} onSave={(body) => send(`/recurring/${form.plan._id}/pay`, 'POST', body)} />
            : <PlanForm plan={form.plan} month={period ? todayDate().slice(0, 7) : month} accounts={accounts} categories={categories} onCancel={close}
                onSave={(body) => send(form.plan._id ? `/recurring/${form.plan._id}` : '/recurring', form.plan._id ? 'PATCH' : 'POST', body)} />}
        </Modal>
      )}
      {actionError}

      {report.totals.map((t) => (
        <section className="tiles" key={t.currency} aria-label={`Totales recurrentes en ${t.currency}`}>
          <Stat tone="primary" icon="rotate" label={`Recurrente ${scope} · ${t.currency}`} value={money(t.expected, t.currency)}>
            <small>{t.count} {t.count === 1 ? 'cobro' : 'cobros'} {period ? 'en el periodo' : `en ${month}`}, según el monto habitual</small>
          </Stat>
          <Stat tone="success" icon="circle-check" label={`Pagado · ${t.currency}`} value={money(t.paid, t.currency)}>
            <small>{t.paidCount} de {t.count} pagados</small>
            <Bar value={t.paidCount} max={t.count} level="ok" />
          </Stat>
          <Stat tone="warning" icon="clock" label={`Por pagar · ${t.currency}`} value={money(t.pending, t.currency)}>
            <small>Estimado de {t.count - t.paidCount} sin pagar</small>
          </Stat>
        </section>
      ))}

      <section className="card">
        <h2>Recurrentes {period ? `del ${span}` : `de ${month}`}</h2>
        {!report.items.length ? <p className="muted">No hay recurrentes en este {period ? 'periodo' : 'mes'}. Créalos aquí o marca un gasto como recurrente en Movimientos.</p> : (
          <>{sort.select(columns)}<div className="scroll"><table className="cards movements">
            <thead><tr>{sort.heads(columns)}<th className="actions-head">Acciones</th></tr></thead>
            <tbody>{sort.rows(report.items, columns).map((item) => {
              const plan = plans.get(item.id);
              return (
                <tr key={`${item.id}-${item.due || ''}`}>
                  <td className="c-date">{item.due ? dayMonth(item.due) : `Día ${plan.day}`}</td>
                  <td className="c-type"><span className={`badge ${item.status}`}>{item.paidBefore ? 'Pagado antes' : STATUS[item.status]}</span></td>
                  <td className="c-detail">{plan.name}</td>
                  <td className="c-category">{categoryNames.get(plan.categoryId)?.name || '—'}</td>
                  <td className="c-account">Habitual {money(plan.amount, plan.currency)}</td>
                  <td className="num c-amount">{item.status === 'paid' ? money(item.paid, plan.currency) : '—'}</td>
                  <td className="c-actions"><div className="row-actions">
                    {item.status === 'due' && <RowAction icon="money-bill-wave" label="Registrar pago" tone="ok" onClick={() => open('pay', plan, item.month)} />}
                    {planActions(plan)}
                  </div></td>
                </tr>
              );
            })}</tbody>
          </table></div></>
        )}
        {report.items.some((i) => i.status === 'review') && <p className="muted">Los pagos «Por revisar» se confirman en Movimientos.</p>}
        {period && report.items.length > 0 && <p className="muted">Un pago cuenta para el cobro del mes de su fecha: lo que pagues en noviembre no marca como pagado el cobro de diciembre.{report.items.some((i) => i.paidBefore) && ' «Pagado antes» se pagó antes de este periodo y no suma en sus totales.'}</p>}
      </section>

      {report.history.length > 0 && (
        <section className="card">
          <h2>Mes a mes</h2>
          <div className="scroll"><table className="history">
            <thead><tr>{historySort.heads(historyColumns)}</tr></thead>
            <tbody>
              {historySort.rows(report.history, historyColumns).map((row) => {
                const plan = plans.get(row.id);
                return (
                  <tr key={row.id}>
                    <td>{plan.name} <small className="muted">{plan.currency}</small></td>
                    {row.months.map((m) => (
                      <td key={m.month} className={m.active || m.status !== 'due' ? m.status : 'muted'}>
                        {m.status === 'paid' ? money(m.paid, plan.currency) : m.status === 'review' ? 'Revisar' : m.active ? 'Pendiente' : '—'}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table></div>
          <p className="muted">«Pendiente» indica que no hay un pago vinculado en ese mes.</p>
        </section>
      )}

      {inactive.length > 0 && (
        <section className="card">
          <h2>{period ? 'Sin cobro en este periodo' : `Fuera de ${month}`}</h2>
          <ul>{inactive.map((p) => (
            <li key={p._id}><span>{p.name} <small className="muted">{p.startMonth > report.month ? `empieza en ${p.startMonth}` : p.endMonth && p.endMonth < report.month ? `terminó en ${p.endMonth}` : `se cobra el día ${p.day}`}</small></span>
              <span className="row-actions">{planActions(p)}</span></li>
          ))}</ul>
        </section>
      )}
    </>
  );
}
