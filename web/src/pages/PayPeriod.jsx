import { useState } from 'react';
import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import { api, dayMonth, days, todayDate, useData } from '../lib';
import { Bar, Field, Icon, Modal, Status, formValues, useAction } from '../ui';

function countdownText({ countdown: { phase, daysLeft }, expected }) {
  if (phase === 'closed') return 'Periodo cerrado';
  if (phase === 'due') return 'Hoy esperas tu pago';
  if (phase === 'overdue') return `Tu pago se esperaba hace ${days(daysLeft)}`;
  return `${daysLeft === 1 ? 'Falta' : 'Faltan'} ${days(daysLeft)} para tu pago (estimado ${dayMonth(expected)})`;
}

// Encabezado del periodo de sueldo: fechas, contador y avance de sus días.
export function PeriodHeader({ period, children }) {
  const { phase, daysLeft } = period.countdown;
  const elapsed = phase === 'current' ? period.days - daysLeft + 1 : period.days;
  return (
    <section className="card period">
      <div className="cycle">
        <span><Icon name="calendar" /> <b>Del {dayMonth(period.start)} al {dayMonth(period.end)}</b> · {days(period.days)}
          {phase === 'current' && ` · día ${elapsed}`}</span>
        <span className={`badge countdown ${phase}`}><Icon name="hourglass-half" /> {countdownText(period)}</span>
      </div>
      {period.open && <Bar value={elapsed} max={period.days} />}
      {phase === 'overdue' && <p className="muted">El periodo sigue abierto y los gastos se cuentan aquí hasta que confirmes el pago.</p>}
      {children && <div className="period-actions">{children}</div>}
    </section>
  );
}

function PaydayForm({ current, accounts, onSave, onCancel }) {
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const currency = accounts.find((a) => a._id === accountId)?.currency || 'PEN';
  const submit = (event) => {
    const values = formValues(event);
    const salary = amount.trim() ? { amount: amountToCents(amount), accountId: accountId || null } : undefined;
    onSave({ start: values.start, payDay: Number(values.payDay) }, salary);
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="¿Qué día te pagaron?"><input name="start" type="date" required max={todayDate()} defaultValue={todayDate()} /></Field>
      <Field label="Día habitual del próximo pago"><input name="payDay" type="number" min="1" max="31" required defaultValue={current?.payDay || 28} /></Field>
      <p className="muted wide">El día habitual solo sirve para el contador y los cobros previstos. Si tu pago varía, usa la fecha más tardía: así calculas que el dinero dure hasta entonces.</p>
      <div className="field"><span>Sueldo recibido (opcional)</span><AmountInput label="Sueldo recibido" value={amount} onChange={setAmount} currency={currency} required={false} /></div>
      <Field label="Cuenta donde cayó"><select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
        <option value="">Sin cuenta</option>
        {accounts.filter((a) => !a.archived && !['card', 'loan'].includes(a.kind)).map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
      </select></Field>
      <p className="muted wide">Si escribes el monto, se registra como ingreso en esa fecha. <b>Si ya lo anotaste en Movimientos, déjalo vacío.</b></p>
      <p className="muted wide">{current
        ? 'El periodo actual se cerrará la víspera de esta fecha. Sus presupuestos se copian al nuevo, salvo los de «solo este periodo».'
        : 'Tus presupuestos vigentes se copian al primer periodo. Los que tienes por fechas se conservan sin cambios.'}</p>
      <div className="actions"><button>{current ? 'Empezar periodo nuevo' : 'Empezar'}</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

// «Ya me pagaron»: abre el primer periodo o cierra el actual y abre el siguiente.
export function PaydayModal({ current, onClose, onDone }) {
  const { data, error } = useData(['/accounts']);
  const [run, actionError] = useAction();
  const [busy, setBusy] = useState(false);
  const save = (body, salary) => run(async () => {
    // Un monto mal escrito no debe tomarse como «sin sueldo».
    if (salary && !(salary.amount > 0)) throw new Error('Revisa el monto del sueldo');
    if (busy) return;
    setBusy(true);
    try {
      await api('/periods', { method: 'POST', body: { ...body, salary } });
      onDone();
    } finally {
      setBusy(false);
    }
  });
  return (
    <Modal title="Ya me pagaron" onClose={onClose}>
      {actionError}
      {data ? <PaydayForm current={current} accounts={data[0]} onSave={save} onCancel={onClose} /> : <Status error={error} />}
    </Modal>
  );
}

// Corrige la fecha de un pago mal anotado.
export function PeriodModal({ period, onClose, onDone }) {
  const [run, actionError] = useAction();
  const submit = (event) => {
    const values = formValues(event);
    run(async () => {
      await api(`/periods/${period.id}`, { method: 'PATCH', body: { start: values.start, payDay: Number(values.payDay) } });
      onDone();
    });
  };
  return (
    <Modal title="Corregir periodo" onClose={onClose}>
      {actionError}
      <form className="grid" onSubmit={submit}>
        <Field label="Día en que te pagaron"><input name="start" type="date" required max={todayDate()} defaultValue={period.start} /></Field>
        <Field label="Día habitual del próximo pago"><input name="payDay" type="number" min="1" max="31" required defaultValue={period.payDay} /></Field>
        <p className="muted wide">El ingreso del sueldo no cambia de fecha: si también estaba mal, edítalo en Movimientos.</p>
        <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onClose}>Cancelar</button></div>
      </form>
    </Modal>
  );
}
