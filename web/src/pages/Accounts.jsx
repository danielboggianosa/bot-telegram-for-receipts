import { useState } from 'react';
import { api, money, toCents, useData } from '../lib';
import Statement from './Statement';
import { Bar, Field, Status, formValues, useAction } from '../ui';

const KINDS = { cash: 'Efectivo', bank: 'Banco', card: 'Tarjeta de crédito', wallet: 'Billetera (Yape, Plin)' };

export default function Accounts({ month }) {
  const { data, error, reload } = useData(['/accounts']);
  const [selectedId, setSelectedId] = useState('');
  const [kind, setKind] = useState('cash');
  const [version, setVersion] = useState(0);
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [accounts] = data;
  const selected = accounts.find((a) => a._id === selectedId);

  const create = (event) => {
    const form = event.currentTarget;
    const values = formValues(event);
    const isCard = values.kind === 'card';
    // En una tarjeta se pide la deuda; se guarda como saldo negativo.
    const initialBalance = isCard ? -toCents(values.debt || 0) : toCents(values.initialBalance || 0);
    const { debt, creditLimit, ...rest } = values;
    run(async () => {
      await api('/accounts', {
        method: 'POST',
        body: {
          ...rest,
          initialBalance,
          creditLimit: isCard ? toCents(creditLimit) : null,
          paymentMethods: values.paymentMethods.split(',').map((s) => s.trim()).filter(Boolean),
        },
      });
      form.reset();
      setKind('cash');
      reload();
    });
  };
  const changeLimit = (a) => {
    const answer = window.prompt(`Línea de crédito de ${a.name} (${a.currency})`, a.creditLimit ? a.creditLimit / 100 : '');
    if (answer === null) return;
    run(async () => {
      const creditLimit = toCents(answer.replace(/,/g, ''));
      if (!(creditLimit > 0)) throw new Error('Escribe un número mayor que cero, por ejemplo 5000.00');
      await api(`/accounts/${a._id}`, { method: 'PATCH', body: { creditLimit } });
      reload();
    });
  };
  const adjust = (a) => {
    const isCard = a.kind === 'card';
    // En una tarjeta se pide la deuda, que es el saldo con el signo invertido.
    const sign = isCard ? -1 : 1;
    const answer = window.prompt(
      `${isCard ? 'Deuda real' : 'Saldo real'} de ${a.name} (${a.currency}), con punto decimal`,
      ((sign * a.balance) / 100).toFixed(2),
    );
    if (answer === null) return;
    run(async () => {
      const text = answer.trim();
      // Solo se aceptan comas como separador de miles, para no leer "150,50" como 15050.
      if (!/^-?(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(text)) {
        throw new Error('Escribe un monto como 1500.50');
      }
      await api(`/accounts/${a._id}/adjust`, { method: 'POST', body: { balance: sign * toCents(text.replace(/,/g, '')) || 0 } });
      setVersion((v) => v + 1);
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
            {a.credit ? (
              <div className="credit">
                <span>Disponible</span>
                <strong className={a.credit.available < 0 ? 'error' : ''}>{money(a.credit.available, a.currency)}</strong>
                <span>Gastado {money(a.credit.used, a.currency)} de {money(a.credit.limit, a.currency)} ({Math.round((a.credit.used / a.credit.limit) * 100)}%)</span>
                <Bar value={a.credit.used} max={a.credit.limit} level={a.credit.level} />
                {a.balance > 0 && <span>Saldo a favor {money(a.balance, a.currency)}</span>}
              </div>
            ) : <strong>{money(a.balance, a.currency)}</strong>}
            <div className="actions">
              <button className="link" aria-pressed={a._id === selectedId} onClick={() => setSelectedId(a._id === selectedId ? '' : a._id)}>
                {a._id === selectedId ? 'Ocultar movimientos' : 'Ver movimientos'}
              </button>
              {!a.archived && <button className="link" onClick={() => adjust(a)}>Ajustar saldo</button>}
              {a.kind === 'card' && (
                <button className="link" onClick={() => changeLimit(a)}>{a.creditLimit ? 'Cambiar línea' : 'Agregar línea'}</button>
              )}
              <button className="link" onClick={() => toggle(a)}>{a.archived ? 'Reactivar' : 'Archivar'}</button>
            </div>
          </div>
        ))}
        {!accounts.length && <p className="muted">Crea tu primera cuenta.</p>}
      </section>
      {selected && <Statement key={`${selected._id}-${version}`} account={selected} accounts={accounts} month={month} />}
      <form className="card grid" onSubmit={create}>
        <h2>Nueva cuenta</h2>
        <Field label="Nombre"><input name="name" required maxLength="60" /></Field>
        <Field label="Tipo"><select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Moneda"><select name="currency"><option>PEN</option><option>USD</option></select></Field>
        {kind === 'card' ? (
          <>
            <Field label="Línea de crédito"><input name="creditLimit" type="number" step="0.01" min="0.01" required /></Field>
            <Field label="Deuda actual"><input name="debt" type="number" step="0.01" min="0" defaultValue="0" /></Field>
          </>
        ) : (
          <Field label="Saldo inicial (negativo si es deuda)"><input name="initialBalance" type="number" step="0.01" defaultValue="0" /></Field>
        )}
        <Field label="Últimos 4 dígitos (opcional)"><input name="last4" pattern="\d{4}" maxLength="4" inputMode="numeric" /></Field>
        <Field label="Medios de pago, separados por comas"><input name="paymentMethods" placeholder="yape, efectivo" /></Field>
        <div className="actions"><button>Crear cuenta</button></div>
      </form>
    </>
  );
}
