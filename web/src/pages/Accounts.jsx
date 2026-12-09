import { useState } from 'react';
import { api, dayMonth, money, toCents, todayDate, useData } from '../lib';
import AmountInput from '../AmountInput';
import { amountToCents } from '../amount';
import Statement from './Statement';
import { Bar, Field, Icon, Modal, NewButton, Status, formValues, useAction } from '../ui';

const STYLES = {
  cash: { tone: 'success', icon: 'money-bill-wave' },
  bank: { tone: 'primary', icon: 'building-columns' },
  card: { tone: 'warning', icon: 'credit-card' },
  wallet: { tone: 'info', icon: 'mobile-screen' },
};
const KINDS = { cash: 'Efectivo', bank: 'Banco', card: 'Tarjeta de crédito', wallet: 'Billetera (Yape, Plin)' };

// El monto destacado de la tarjeta: disponible si tiene línea de crédito; si no, saldo.
const shownAmount = (a) => (a.credit ? a.credit.available : a.balance);

// De mayor a menor. Cada moneda va por separado y las archivadas al final.
const byAmount = (a, b) => Number(a.archived) - Number(b.archived)
  || a.currency.localeCompare(b.currency)
  || shownAmount(b) - shownAmount(a)
  || a.name.localeCompare(b.name);

const Action = ({ icon, label, ...props }) => (
  <button type="button" {...props}><Icon name={icon} /><span>{label}</span></button>
);

// Todas las tarjetas comparten estructura: título, monto, detalle y acciones al pie.
function AccountCard({ account: a, statement: s, open, onView, onAdjust, onLimit, onToggle, onDates, onPay, onRename }) {
  const { tone, icon } = STYLES[a.kind];
  const { credit } = a;
  // Se redondea hacia abajo para no mostrar 100 % mientras quede línea disponible.
  const percent = credit && Math.floor((credit.used / credit.limit) * 100);
  const amount = shownAmount(a);
  const methods = (a.paymentMethods || []).join(', ');

  return (
    <article className={`card account ${tone} ${a.archived ? 'archived' : ''} ${open ? 'selected' : ''}`}>
      <div className="account-body">
        <header>
          <div>
            <h3 title={a.name}>{a.name}</h3>
            <span className="stat-label">{KINDS[a.kind]}{a.last4 && ` ·· ${a.last4}`}</span>
          </div>
          <span className="stat-icon"><Icon name={icon} /></span>
        </header>
        <div>
          <span className="muted">{credit ? 'Disponible' : 'Saldo'}{a.archived && ' · Archivada'}</span>
          <strong className={amount < 0 ? 'error' : ''}>{money(amount, a.currency)}</strong>
        </div>
        <div className="account-detail">
          {credit ? (
            <>
              <Bar value={credit.used} max={credit.limit} level={credit.level} />
              <span>Gastado {money(credit.used, a.currency)} ({percent}%)</span>
              <span>Línea {money(credit.limit, a.currency)}{a.balance > 0 && ` · A favor ${money(a.balance, a.currency)}`}</span>
            </>
          ) : (
            <span>{a.kind === 'card' ? 'Sin línea de crédito registrada' : methods ? `Medios de pago: ${methods}` : `Moneda: ${a.currency}`}</span>
          )}
        </div>
        {a.kind === 'card' && (
          <div className="account-detail card-statement">
            {s ? <>
              <span>{s.toPay > 0
                ? <><b className={s.daysToDue < 0 ? 'error' : ''}>Pagar {money(s.toPay, a.currency)}</b> hasta el {dayMonth(s.due)}{s.daysToDue < 0 ? ' (vencido)' : s.daysToDue <= 3 ? ` (${s.daysToDue === 0 ? 'hoy' : `en ${s.daysToDue} d`})` : ''}</>
                : <>Estado de cuenta del {dayMonth(s.lastClose)} pagado</>}</span>
              <span>Próximo estado (cierra {dayMonth(s.nextClose)}): {money(s.nextStatement, a.currency)}</span>
            </> : <span className="muted">Agrega el día de cierre y de pago para saber cuánto pagar y cuándo.</span>}
          </div>
        )}
      </div>
      <footer>
        <Action icon={open ? 'eye-slash' : 'list'} label={open ? 'Ocultar' : 'Movimientos'} aria-pressed={open} onClick={onView} />
        {!a.archived && <Action icon="sliders" label="Ajustar" title="Ajustar saldo" onClick={onAdjust} />}
 {a.kind === 'card' && !a.archived && <Action icon="money-check-dollar" label="Pagar" title="Pagar la tarjeta desde otra cuenta" onClick={onPay} />}
        {a.kind === 'card' && <Action icon="calendar-days" label="Fechas" title="Día de cierre y de pago" onClick={onDates} />}
        {a.kind === 'card' && <Action icon="gauge" label="Línea" title={a.creditLimit ? 'Cambiar línea' : 'Agregar línea'} onClick={onLimit} />}
        <Action icon="pen" label="Editar" title="Cambiar el nombre, los últimos 4 dígitos o los medios de pago" onClick={onRename} />
        <Action icon={a.archived ? 'box-open' : 'box-archive'} label={a.archived ? 'Reactivar' : 'Archivar'} onClick={onToggle} />
      </footer>
    </article>
  );
}

// Pago de la tarjeta: una transferencia desde una cuenta propia en la misma moneda.
function PayCardForm({ card, statement, accounts, onSave, onCancel }) {
  const [amount, setAmount] = useState(statement?.toPay ? (statement.toPay / 100).toFixed(2) : '');
  const sources = accounts.filter((a) => a.currency === card.currency && a.kind !== 'card' && !a.archived);
  const submit = (event) => {
    const values = formValues(event);
    onSave({ type: 'transfer', date: values.date, amount: amountToCents(amount), currency: card.currency,
      accountId: values.accountId, toAccountId: card._id, merchant: `Pago ${card.name}` });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Desde"><select name="accountId" required>
        {sources.map((a) => <option key={a._id} value={a._id}>{a.name} ({money(a.balance, a.currency)})</option>)}
      </select></Field>
      <div className="field"><span>Monto</span><AmountInput label="Monto" value={amount} onChange={setAmount} currency={card.currency} /></div>
      <Field label="Fecha"><input name="date" type="date" required max={todayDate()} defaultValue={todayDate()} /></Field>
      {statement?.toPay > 0 && <p className="muted wide">Estado de cuenta: {money(statement.toPay, card.currency)} hasta el {dayMonth(statement.due)}.
        {' '}Total usado: {money(Math.max(0, -card.balance), card.currency)}.</p>}
      {!sources.length && <p className="error wide">No tienes otra cuenta en {card.currency} para pagar.</p>}
      <div className="actions"><button disabled={!sources.length}>Registrar pago</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

function EditForm({ account, onSave, onCancel }) {
  const submit = (event) => {
    const values = formValues(event);
    onSave({
      name: values.name.trim(),
      last4: values.last4.trim(),
      paymentMethods: values.paymentMethods.split(',').map((s) => s.trim()).filter(Boolean),
    });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Nombre"><input name="name" required maxLength="60" defaultValue={account.name} /></Field>
      <Field label="Últimos 4 dígitos (opcional)"><input name="last4" pattern="\d{4}" maxLength="4" inputMode="numeric" defaultValue={account.last4 || ''} /></Field>
      <Field label="Medios de pago, separados por comas"><input name="paymentMethods" placeholder="yape, efectivo" defaultValue={(account.paymentMethods || []).join(', ')} /></Field>
      <p className="muted wide">Los movimientos de la cuenta no cambian. Los medios de pago ayudan a reconocer la cuenta al leer un comprobante.</p>
      <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

function CardDatesForm({ card, onSave, onCancel }) {
  const submit = (event) => {
    const values = formValues(event);
    onSave({ statementDay: values.statementDay ? Number(values.statementDay) : null, dueDay: values.dueDay ? Number(values.dueDay) : null });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Día de cierre del estado de cuenta"><input name="statementDay" type="number" min="1" max="31" defaultValue={card.statementDay || ''} /></Field>
      <Field label="Día límite de pago"><input name="dueDay" type="number" min="1" max="31" defaultValue={card.dueDay || ''} /></Field>
      <p className="muted wide">Están en tu estado de cuenta. Con ellas el panel y el bot te dicen cuánto pagar y te avisan antes del vencimiento.</p>
      <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

export default function Accounts({ month }) {
  const { data, error, reload } = useData(['/accounts', '/cards']);
  const [paying, setPaying] = useState(null);
  const [dating, setDating] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [kind, setKind] = useState('cash');
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0);
  const [run, actionError] = useAction();
  const [runForm, formError] = useAction();
  if (!data) return <Status error={error} />;
  const [accounts, cards] = data;
  const statements = new Map(cards.map((c) => [c.accountId, c.statement]));
  const payCard = (body) => run(async () => {
    await api('/transactions', { method: 'POST', body });
    setPaying(null);
    setVersion((v) => v + 1);
    reload();
  });
  const saveDates = (body) => run(async () => {
    await api(`/accounts/${dating._id}`, { method: 'PATCH', body });
    setDating(null);
    reload();
  });
  const rename = (body) => run(async () => {
    await api(`/accounts/${renaming._id}`, { method: 'PATCH', body });
    setRenaming(null);
    reload();
  });
  const selected = accounts.find((a) => a._id === selectedId);

  const open = () => runForm(async () => setCreating(true));
  // Al volver se descarta lo escrito en el formulario.
  const close = () => {
    setKind('cash');
    setCreating(false);
  };
  const create = (event) => {
    const form = event.currentTarget;
    const values = formValues(event);
    const isCard = values.kind === 'card';
    // En una tarjeta se pide la deuda; se guarda como saldo negativo.
    const initialBalance = isCard ? -toCents(values.debt || 0) : toCents(values.initialBalance || 0);
    const { debt, creditLimit, statementDay, dueDay, ...rest } = values;
    runForm(async () => {
      await api('/accounts', {
        method: 'POST',
        body: {
          ...rest,
          initialBalance,
          creditLimit: isCard ? toCents(creditLimit) : null,
          ...(isCard && { statementDay: statementDay ? Number(statementDay) : null, dueDay: dueDay ? Number(dueDay) : null }),
          paymentMethods: values.paymentMethods.split(',').map((s) => s.trim()).filter(Boolean),
        },
      });
      form.reset();
      close();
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
      <NewButton label="Nueva cuenta" onClick={open} />
      {creating && (
        <Modal title="Nueva cuenta" onClose={close}>
          {formError}
          <form className="grid" onSubmit={create}>
          <Field label="Nombre"><input name="name" required maxLength="60" /></Field>
          <Field label="Tipo"><select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Moneda"><select name="currency"><option>PEN</option><option>USD</option></select></Field>
          {kind === 'card' ? (
            <>
              <Field label="Línea de crédito"><input name="creditLimit" type="number" step="0.01" min="0.01" required /></Field>
              <Field label="Deuda actual"><input name="debt" type="number" step="0.01" min="0" defaultValue="0" /></Field>
              <Field label="Día de cierre (opcional)"><input name="statementDay" type="number" min="1" max="31" /></Field>
              <Field label="Día de pago (opcional)"><input name="dueDay" type="number" min="1" max="31" /></Field>
            </>
          ) : (
            <Field label="Saldo inicial (negativo si es deuda)"><input name="initialBalance" type="number" step="0.01" defaultValue="0" /></Field>
          )}
          <Field label="Últimos 4 dígitos (opcional)"><input name="last4" pattern="\d{4}" maxLength="4" inputMode="numeric" /></Field>
          <Field label="Medios de pago, separados por comas"><input name="paymentMethods" placeholder="yape, efectivo" /></Field>
          <div className="actions">
            <button>Crear cuenta</button>
            <button type="button" className="link" onClick={close}>Cancelar</button>
          </div>
        </form>
        </Modal>
      )}
      {paying && <Modal title={`Pagar ${paying.name}`} onClose={() => setPaying(null)}>
        <PayCardForm card={paying} statement={statements.get(paying._id)} accounts={accounts} onSave={payCard} onCancel={() => setPaying(null)} />
      </Modal>}
      {dating && <Modal title={`Fechas de ${dating.name}`} onClose={() => setDating(null)}>
        <CardDatesForm card={dating} onSave={saveDates} onCancel={() => setDating(null)} />
      </Modal>}
      {renaming && <Modal title={`Editar ${renaming.name}`} onClose={() => setRenaming(null)}>
        <EditForm account={renaming} onSave={rename} onCancel={() => setRenaming(null)} />
      </Modal>}
      {actionError}
      <section className="account-grid">
        {[...accounts].sort(byAmount).map((a) => (
          <AccountCard key={a._id} account={a} statement={statements.get(a._id)} open={a._id === selectedId}
            onPay={() => setPaying(a)} onDates={() => setDating(a)} onRename={() => setRenaming(a)}
            onView={() => setSelectedId(a._id === selectedId ? '' : a._id)}
            onAdjust={() => adjust(a)} onLimit={() => changeLimit(a)} onToggle={() => toggle(a)} />
        ))}
        {!accounts.length && <p className="muted">Todavía no hay cuentas. Usa «Nueva cuenta» para crear la primera.</p>}
      </section>
      {selected && <Statement key={`${selected._id}-${version}`} account={selected} accounts={accounts} month={month} />}
    </>
  );
}
