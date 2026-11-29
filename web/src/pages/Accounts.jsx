import { useState } from 'react';
import { api, money, toCents, useData } from '../lib';
import Statement from './Statement';
import { Field, Status, formValues, useAction } from '../ui';

const KINDS = { cash: 'Efectivo', bank: 'Banco', card: 'Tarjeta', wallet: 'Billetera (Yape, Plin)' };

export default function Accounts({ month }) {
  const { data, error, reload } = useData(['/accounts']);
  const [selectedId, setSelectedId] = useState('');
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [accounts] = data;
  const selected = accounts.find((a) => a._id === selectedId);

  const create = (event) => {
    const form = event.currentTarget;
    const values = formValues(event);
    run(async () => {
      await api('/accounts', {
        method: 'POST',
        body: {
          ...values,
          initialBalance: toCents(values.initialBalance || 0),
          paymentMethods: values.paymentMethods.split(',').map((s) => s.trim()).filter(Boolean),
        },
      });
      form.reset();
      reload();
    });
  };
  const toggle = (a) => run(async () => {
    await api(`/accounts/${a._id}`, { method: 'PATCH', body: { archived: !a.archived } });
    reload();
  });

  return (
    <>
      {actionError}
      <section className="tiles">
        {accounts.map((a) => (
          <div className={`card ${a.archived ? 'archived' : ''} ${a._id === selectedId ? 'selected' : ''}`} key={a._id}>
            <span>{a.name} · {KINDS[a.kind]}{a.last4 && ` ·· ${a.last4}`}</span>
            <strong>{money(a.balance, a.currency)}</strong>
            <div className="actions">
              <button className="link" aria-pressed={a._id === selectedId} onClick={() => setSelectedId(a._id === selectedId ? '' : a._id)}>
                {a._id === selectedId ? 'Ocultar movimientos' : 'Ver movimientos'}
              </button>
              <button className="link" onClick={() => toggle(a)}>{a.archived ? 'Reactivar' : 'Archivar'}</button>
            </div>
          </div>
        ))}
        {!accounts.length && <p className="muted">Crea tu primera cuenta.</p>}
      </section>
      {selected && <Statement account={selected} accounts={accounts} month={month} />}
      <form className="card grid" onSubmit={create}>
        <h2>Nueva cuenta</h2>
        <Field label="Nombre"><input name="name" required maxLength="60" /></Field>
        <Field label="Tipo"><select name="kind">{Object.entries(KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Moneda"><select name="currency"><option>PEN</option><option>USD</option></select></Field>
        <Field label="Saldo inicial (negativo si es deuda)"><input name="initialBalance" type="number" step="0.01" defaultValue="0" /></Field>
        <Field label="Últimos 4 dígitos (opcional)"><input name="last4" pattern="\d{4}" maxLength="4" inputMode="numeric" /></Field>
        <Field label="Medios de pago, separados por comas"><input name="paymentMethods" placeholder="yape, efectivo" /></Field>
        <div className="actions"><button>Crear cuenta</button></div>
      </form>
    </>
  );
}
