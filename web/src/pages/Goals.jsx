import { useState } from 'react';
import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import { api, byId, money, shortDate, todayDate, useData } from '../lib';
import { Bar, Field, Icon, Modal, NewButton, RowAction, Status, formValues, useAction } from '../ui';

const toText = (cents) => (cents / 100).toFixed(2);

function GoalForm({ goal, accounts, onSave, onCancel }) {
  const [target, setTarget] = useState(goal.target ? toText(goal.target) : '');
  const [currency, setCurrency] = useState(goal.currency || 'PEN');
  const submit = (event) => {
    const values = formValues(event);
    onSave({ name: values.name, currency, target: amountToCents(target), accountId: values.accountId || null, deadline: values.deadline || null });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Nombre"><input name="name" required maxLength="80" defaultValue={goal.name} placeholder="Ej. Fondo de emergencia" /></Field>
      <div className="field"><span>Meta</span><AmountInput label="Meta" value={target} onChange={setTarget} currency={currency} /></div>
      <Field label="Moneda"><select value={currency} disabled={Boolean(goal._id)} onChange={(e) => setCurrency(e.target.value)}><option>PEN</option><option>USD</option></select></Field>
      <Field label="Fecha límite (opcional)"><input name="deadline" type="date" min={todayDate()} defaultValue={goal.deadline || ''} /></Field>
      <Field label="Cuenta de ahorro (opcional)"><select key={currency} name="accountId" defaultValue={goal.accountId || ''}>
        <option value="">Sin cuenta: anoto los aportes a mano</option>
        {accounts.filter((a) => a.currency === currency && (!a.archived || a._id === goal.accountId)).map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
      </select></Field>
      <p className="muted wide">Con una cuenta, lo ahorrado es su saldo y avanza solo con tus movimientos. Sin cuenta, registras cada aporte desde esta pantalla.</p>
      <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

function ContributionForm({ goal, onSave, onCancel }) {
  const [amount, setAmount] = useState(goal.progress.periodGap ? toText(goal.progress.periodGap) : '');
  const submit = (event) => {
    const values = formValues(event);
    const cents = amountToCents(amount);
    onSave({ date: values.date, amount: values.kind === 'out' ? -cents : cents });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Tipo"><select name="kind"><option value="in">Aporte</option><option value="out">Retiro</option></select></Field>
      <div className="field"><span>Monto</span><AmountInput label="Monto" value={amount} onChange={setAmount} currency={goal.currency} /></div>
      <Field label="Fecha"><input name="date" type="date" required max={todayDate()} defaultValue={todayDate()} /></Field>
      <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

// Resumen de una meta, también usado en Inicio.
export function GoalCard({ goal, unit, accountName, onContribute, children }) {
  const { progress: p, currency } = goal;
  const show = (cents) => money(cents, currency);
  return (
    <article className={`goal ${p.done ? 'done' : ''} ${p.late ? 'late' : ''}`}>
      <div className="goal-head">
        <h3>{p.done && <Icon name="trophy" />} {goal.name}</h3>
        <b>{p.percent}%</b>
      </div>
      <Bar value={Math.max(0, p.saved)} max={goal.target} level={p.done ? 'ok' : p.late ? 'exceeded' : ''} />
      <p className="goal-amounts"><b>{show(p.saved)}</b> de {show(goal.target)}{!p.done && <span className="muted"> · faltan {show(p.remaining)}</span>}</p>
      <ul className="goal-facts muted">
        <li>Este {unit}: <b className={p.thisPeriod < 0 ? 'negative' : ''}>{p.thisPeriod >= 0 ? '+' : ''}{show(p.thisPeriod)}</b>
          {p.perPeriod !== null && !p.done && <> de {show(p.perPeriod)} necesarios{p.periodGap > 0 ? ` (faltan ${show(p.periodGap)})` : ' ✓'}</>}</li>
        {goal.deadline && <li>{p.late ? 'Venció' : 'Hasta'} el {shortDate(goal.deadline)}{p.periodsLeft ? ` · ${p.periodsLeft} ${p.periodsLeft === 1 ? unit : `${unit}s`}` : ''}</li>}
        <li>{accountName ? <>Sigue el saldo de <b>{accountName}</b></> : 'Aportes anotados a mano'}</li>
      </ul>
      <div className="goal-actions">
        {onContribute && !goal.accountId && <button type="button" className="secondary" onClick={() => onContribute(goal)}><Icon name="plus" /> Aporte</button>}
        {children}
      </div>
    </article>
  );
}

export default function Goals() {
  const [showArchived, setShowArchived] = useState(false);
  const { data, error, reload } = useData([`/goals${showArchived ? '?archived=1' : ''}`, '/accounts']);
  const [editing, setEditing] = useState(null);
  const [contributing, setContributing] = useState(null);
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [{ goals, window: range }, accounts] = data;
  const names = byId(accounts);
  const unit = range.period ? 'periodo' : 'mes';

  const save = (body) => run(async () => {
    await api(editing._id ? `/goals/${editing._id}` : '/goals', { method: editing._id ? 'PATCH' : 'POST', body });
    setEditing(null);
    reload();
  });
  const contribute = (body) => run(async () => {
    await api(`/goals/${contributing._id}/contributions`, { method: 'POST', body });
    setContributing(null);
    reload();
  });
  const archive = (goal) => run(async () => { await api(`/goals/${goal._id}`, { method: 'PATCH', body: { archived: !goal.archived } }); reload(); });
  const remove = (goal) => globalThis.confirm(`¿Eliminar la meta «${goal.name}»? Se pierden sus aportes anotados.`) && run(async () => {
    await api(`/goals/${goal._id}`, { method: 'DELETE' });
    reload();
  });

  return (
    <>
      <NewButton label="Nueva meta" onClick={() => setEditing({})} />
      {actionError}
      {editing && <Modal title={editing._id ? 'Editar meta' : 'Nueva meta'} onClose={() => setEditing(null)}>
        <GoalForm goal={editing} accounts={accounts} onSave={save} onCancel={() => setEditing(null)} />
      </Modal>}
      {contributing && <Modal title={`Aporte a ${contributing.name}`} onClose={() => setContributing(null)}>
        <ContributionForm goal={contributing} onSave={contribute} onCancel={() => setContributing(null)} />
      </Modal>}

      {!goals.length && (
        <section className="card empty"><Icon name="piggy-bank" />
          <p>Aún no tienes metas de ahorro. Crea una con «Nueva meta»: puedes ligarla a una cuenta o anotar los aportes a mano.</p>
        </section>
      )}
      <section className="goals">
        {goals.map((g) => (
          <GoalCard key={g._id} goal={g} unit={unit} accountName={names.get(g.accountId)?.name} onContribute={setContributing}>
            <RowAction icon="pen" label="Editar" onClick={() => setEditing(g)} />
            <RowAction icon={g.archived ? 'box-open' : 'box-archive'} label={g.archived ? 'Reactivar' : 'Archivar'} onClick={() => archive(g)} />
            <RowAction icon="trash" label="Eliminar" tone="danger" onClick={() => remove(g)} />
          </GoalCard>
        ))}
      </section>
      <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Mostrar archivadas</label>
    </>
  );
}
