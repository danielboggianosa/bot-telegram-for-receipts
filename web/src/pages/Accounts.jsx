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
  loan: { tone: 'danger', icon: 'hand-holding-dollar' },
};
const KINDS = { cash: 'Efectivo', bank: 'Banco', card: 'Tarjeta de crédito', wallet: 'Billetera (Yape, Plin)', loan: 'Préstamo' };
const LOAN_KINDS = { borrowed: 'Me prestaron', lent: 'Presté' };

// El monto destacado de la tarjeta: disponible si tiene línea de crédito; si no, saldo.
const shownAmount = (a) => (a.loanStatus ? a.loanStatus.pending : a.credit ? a.credit.available : a.balance);
// En una línea compartida el disponible está en la moneda de la tarjeta principal.
const creditCurrency = (a) => a.credit?.shared?.parts[0].currency || a.currency;
const usesOtherLine = (a) => Boolean(a.credit?.shared && a.credit.shared.mainId !== a._id);

// Detalle de una línea compartida: cuánto pesa la deuda en la otra moneda y con qué tipo de cambio.
function SharedLine({ credit, names }) {
  const { parts, rate, missingRate } = credit.shared;
  const main = parts[0].currency;
  return (
    <>
      {parts.slice(1).filter((p) => p.used > 0).map((p) => (
        <span key={p.accountId}>Incluye {money(p.used, p.currency)} de {names.get(p.accountId)}{p.converted !== null && ` ≈ ${money(p.converted, main)}`}</span>
      ))}
      {rate && <span className="muted">Tipo de cambio de referencia {rate.rate.toFixed(3)} del {dayMonth(rate.date)}; el banco usa el suyo, así que es aproximado.</span>}
      {missingRate && <span className="error">No pude obtener el tipo de cambio: la deuda en la otra moneda no se descuenta.</span>}
    </>
  );
}

// De mayor a menor. Cada moneda va por separado y las archivadas al final.
const byAmount = (a, b) => Number(a.archived) - Number(b.archived)
  || a.currency.localeCompare(b.currency)
  || shownAmount(b) - shownAmount(a)
  || a.name.localeCompare(b.name);

const Action = ({ icon, label, ...props }) => (
  <button type="button" {...props}><Icon name={icon} /><span>{label}</span></button>
);

// Todas las tarjetas comparten estructura: título, monto, detalle y acciones al pie.
function AccountCard({ account: a, names, statement: s, onView, onAdjust, onLimit, onToggle, onDates, onPay, onRename, onLoanPay, onSchedule, wide }) {
  const { tone, icon } = STYLES[a.kind];
  const { credit } = a;
  // Se redondea hacia abajo para no mostrar 100 % mientras quede línea disponible.
  const percent = credit && Math.floor((credit.used / credit.limit) * 100);
  const amount = shownAmount(a);
  const linked = usesOtherLine(a);
  const loan = a.loanStatus;
  const methods = (a.paymentMethods || []).join(', ');

  return (
    <article className={`card account ${tone} ${a.archived ? 'archived' : ''} ${wide ? 'wide-account' : ''}`}>
      <div className="account-body">
        <header>
          <div>
            <h3 title={a.name}>{a.name}</h3>
            <span className="stat-label">{KINDS[a.kind]}{a.last4 && ` ·· ${a.last4}`}</span>
          </div>
          <span className="stat-icon"><Icon name={icon} /></span>
        </header>
        <div>
          <span className="muted">{loan ? (loan.settled ? 'Pagado' : loan.direction === 'borrowed' ? 'Debes' : 'Te deben') : credit ? (credit.shared ? 'Disponible de la línea compartida' : 'Disponible') : 'Saldo'}{a.archived && ' · Archivada'}</span>
          <strong className={amount < 0 || (loan?.direction === 'borrowed' && amount > 0) ? 'error' : ''}>{money(amount, creditCurrency(a))}</strong>
        </div>
        <div className="account-detail">
          {loan ? (
            <>
              <Bar value={loan.paid} max={loan.principal} />
              <span>{loan.direction === 'borrowed' ? 'Pagado' : 'Te devolvieron'} {money(loan.paid, a.currency)} de {money(loan.principal, a.currency)} · {a.loan.with}</span>
              {!loan.settled && (loan.installmentsLeft || loan.nextDue) && <span>
                {loan.installmentsLeft ? `Faltan ${loan.installmentsLeft} ${loan.installmentsLeft === 1 ? 'cuota' : 'cuotas'} de ${money(loan.installmentAmount, a.currency)}` : ''}
                {loan.installmentsLeft && loan.nextDue ? ' · ' : ''}{loan.nextDue ? `próxima el ${dayMonth(loan.nextDue)}${loan.deferred ? ' (aplazada)' : ''}` : ''}
              </span>}
            </>
          ) : linked ? (
            <>
              <Bar value={credit.used} max={credit.limit} level={credit.level} />
              <span>Debes {money(Math.max(0, -a.balance), a.currency)} · usa la línea de {names.get(credit.shared.mainId)}</span>
              <span>Línea {money(credit.limit, creditCurrency(a))}, gastado {money(credit.used, creditCurrency(a))} ({percent}%)</span>
              {credit.shared.rate && <span className="muted">Tipo de cambio {credit.shared.rate.rate.toFixed(3)} del {dayMonth(credit.shared.rate.date)} (aproximado)</span>}
            </>
          ) : credit ? (
            <>
              <Bar value={credit.used} max={credit.limit} level={credit.level} />
              <span>Gastado {money(credit.used, a.currency)} ({percent}%)</span>
              <span>Línea {money(credit.limit, a.currency)}{a.balance > 0 && ` · A favor ${money(a.balance, a.currency)}`}</span>
              {credit.shared && <SharedLine credit={credit} names={names} />}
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
        {onView && <Action icon="list" label="Movimientos" onClick={onView} />}
        {loan && !a.archived && !loan.settled && <Action icon="calendar-days" label="Fecha" title="Cambiar la fecha de pago" onClick={onSchedule} />}
        {!a.archived && !loan && <Action icon="sliders" label="Ajustar" title="Ajustar saldo" onClick={onAdjust} />}
        {loan && !a.archived && !loan.settled && <Action icon="money-check-dollar" label={loan.direction === 'borrowed' ? 'Pagar' : 'Me pagó'}
          title={loan.direction === 'borrowed' ? 'Registrar un pago del préstamo' : 'Registrar lo que te devolvieron'} onClick={onLoanPay} />}
 {a.kind === 'card' && !a.archived && <Action icon="money-check-dollar" label="Pagar" title="Pagar la tarjeta desde otra cuenta" onClick={onPay} />}
        {a.kind === 'card' && <Action icon="calendar-days" label="Fechas" title="Día de cierre y de pago" onClick={onDates} />}
        {a.kind === 'card' && <Action icon="gauge" label="Línea" title={a.creditLimit || a.sharesLimitWith ? 'Cambiar línea' : 'Agregar línea'} onClick={onLimit} />}
        <Action icon="pen" label="Editar" title="Cambiar el nombre, los últimos 4 dígitos o los medios de pago" onClick={onRename} />
        <Action icon={a.archived ? 'box-open' : 'box-archive'} label={a.archived ? 'Reactivar' : 'Archivar'} onClick={onToggle} />
      </footer>
    </article>
  );
}

// Pago de la tarjeta: una transferencia desde una cuenta propia en la misma moneda.
function PayCardForm({ card, statement, accounts, onSave, onCancel }) {
  const [amount, setAmount] = useState(statement?.toPay ? (statement.toPay / 100).toFixed(2) : '');
  const sources = accounts.filter((a) => a.currency === card.currency && !['card', 'loan'].includes(a.kind) && !a.archived);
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

// Línea propia o la de otra tarjeta en otra moneda (p. ej. los dólares de una tarjeta en soles).
function LimitForm({ card, accounts, onSave, onCancel }) {
  const mains = accounts.filter((a) => a.kind === 'card' && !a.archived && a._id !== card._id && a.currency !== card.currency
    && a.creditLimit && !a.sharesLimitWith);
  const [mode, setMode] = useState(card.sharesLimitWith ? 'shared' : 'own');
  const submit = (event) => {
    const values = formValues(event);
    if (mode === 'shared') return onSave({ sharesLimitWith: values.mainId });
    return onSave({ sharesLimitWith: null, creditLimit: toCents(values.creditLimit.replace(/,/g, '')) });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <fieldset className="wide choice">
        <label className="check"><input type="radio" name="mode" checked={mode === 'own'} onChange={() => setMode('own')} /> Tiene su propia línea</label>
        <label className="check"><input type="radio" name="mode" checked={mode === 'shared'} disabled={!mains.length} onChange={() => setMode('shared')} /> Usa la línea de otra tarjeta (misma tarjeta, otra moneda)</label>
      </fieldset>
      {mode === 'own' ? (
        <Field label={`Línea de crédito (${card.currency})`}><input name="creditLimit" inputMode="decimal" required defaultValue={card.creditLimit ? (card.creditLimit / 100).toFixed(2) : ''} /></Field>
      ) : (
        <Field label="Tarjeta principal"><select name="mainId" required defaultValue={card.sharesLimitWith || mains[0]?._id}>
          {mains.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
        </select></Field>
      )}
      <p className="muted wide">{mode === 'shared'
        ? 'Lo que debas en esta tarjeta se convierte con el tipo de cambio del día y se descuenta del disponible de la principal. Cada moneda se sigue pagando por separado.'
        : mains.length ? '' : 'Para compartir una línea, primero crea la tarjeta en la otra moneda con su línea de crédito.'}</p>
      <div className="actions"><button>Guardar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

// Préstamo nuevo: quién, cuánto, cuotas y la cuenta donde entró (o de donde salió) el dinero.
function LoanForm({ accounts, onSave, onCancel }) {
  const [direction, setDirection] = useState('borrowed');
  const [currency, setCurrency] = useState('PEN');
  const [accountId, setAccountId] = useState('');
  const [principal, setPrincipal] = useState('');
  const [pending, setPending] = useState('');
  const [installment, setInstallment] = useState('');
  const own = accounts.filter((a) => !a.archived && a.currency === currency && a.kind !== 'loan');
  const borrowed = direction === 'borrowed';
  const submit = (event) => {
    const values = formValues(event);
    onSave({
      direction, currency, with: values.with, name: values.name, date: values.date, accountId: accountId || null,
      principal: amountToCents(principal), pending: accountId || !pending ? undefined : amountToCents(pending),
      installments: values.installments ? Number(values.installments) : null,
      installmentAmount: amountToCents(installment) || null,
      dueDay: values.dueDay ? Number(values.dueDay) : null,
    });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Tipo"><select value={direction} onChange={(e) => setDirection(e.target.value)}>
        {Object.entries(LOAN_KINDS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select></Field>
      <Field label={borrowed ? '¿Quién te prestó?' : '¿A quién le prestaste?'}><input name="with" required maxLength="60" placeholder={borrowed ? 'BCP, papá…' : 'Ana'} /></Field>
      <Field label="Moneda"><select value={currency} onChange={(e) => { setCurrency(e.target.value); setAccountId(''); }}><option>PEN</option><option>USD</option></select></Field>
      <div className="field"><span>Monto del préstamo</span><AmountInput label="Monto del préstamo" value={principal} onChange={setPrincipal} currency={currency} /></div>
      <Field label={borrowed ? '¿Qué día recibiste el dinero?' : '¿Qué día entregaste el dinero?'}><input name="date" type="date" required defaultValue={todayDate()} /></Field>
      <Field label={borrowed ? '¿En qué cuenta entró el dinero?' : '¿De qué cuenta salió el dinero?'}><select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
        <option value="">Ninguna: ya lo tenía registrado</option>
        {own.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
      </select></Field>
      {!accountId && <div className="field"><span>{borrowed ? 'Lo que debes hoy' : 'Lo que te deben hoy'} (si ya pagaste una parte)</span>
        <AmountInput label="Pendiente hoy" value={pending} onChange={setPending} currency={currency} required={false} placeholder="Igual al monto" /></div>}
      <Field label="Número de cuotas (opcional)"><input name="installments" type="number" min="1" max="600" /></Field>
      <div className="field"><span>Monto de cada cuota (opcional)</span><AmountInput label="Monto de la cuota" value={installment} onChange={setInstallment} currency={currency} required={false} /></div>
      <Field label="Día de pago (opcional)"><input name="dueDay" type="number" min="1" max="31" /></Field>
      <Field label="Nombre en la app (opcional)"><input name="name" maxLength="60" placeholder={borrowed ? 'Préstamo de …' : 'Préstamo a …'} /></Field>
      <p className="muted wide">{accountId
        ? `Registro una transferencia ${borrowed ? 'desde el préstamo hacia esa cuenta' : 'desde esa cuenta hacia el préstamo'}: no cuenta como ${borrowed ? 'ingreso' : 'gasto'} ni toca tus presupuestos.`
        : 'Sin cuenta, solo anoto la deuda: tus saldos no cambian.'}</p>
      <div className="actions"><button>Crear préstamo</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

// Pago de una cuota (o devolución recibida). La parte de interés va como gasto (o ingreso); el resto baja la deuda.
function LoanPaymentForm({ loan, accounts, onSave, onCancel }) {
  const status = loan.loanStatus;
  const borrowed = status.direction === 'borrowed';
  const [amount, setAmount] = useState(status.installmentAmount ? (Math.min(status.installmentAmount, status.pending) / 100).toFixed(2) : '');
  const [interest, setInterest] = useState('');
  const own = accounts.filter((a) => !a.archived && a.currency === loan.currency && a.kind !== 'loan');
  const submit = (event) => {
    const values = formValues(event);
    onSave({ amount: amountToCents(amount), interest: amountToCents(interest) || 0, date: values.date, accountId: values.accountId });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <p className="wide">{borrowed ? 'Debes' : 'Te deben'} <b>{money(status.pending, loan.currency)}</b>.</p>
      <div className="field"><span>{borrowed ? 'Pagaste' : 'Te devolvieron'}</span><AmountInput label="Monto del pago" value={amount} onChange={setAmount} currency={loan.currency} /></div>
      <div className="field"><span>De eso, intereses (opcional)</span><AmountInput label="Intereses" value={interest} onChange={setInterest} currency={loan.currency} required={false} /></div>
      <Field label="Fecha"><input name="date" type="date" required defaultValue={todayDate()} /></Field>
      <Field label={borrowed ? 'Pagaste desde' : 'Entró en'}><select name="accountId" required defaultValue={own[0]?._id}>
        {own.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
      </select></Field>
      <p className="muted wide">{borrowed
        ? 'Lo que no es interés baja tu deuda con una transferencia. Los intereses se registran como gasto (categoría «Intereses», si la tienes).'
        : 'Lo que no es interés baja lo que te deben. Los intereses se registran como ingreso.'}</p>
      <div className="actions"><button>Registrar</button><button type="button" className="link" onClick={onCancel}>Cancelar</button></div>
    </form>
  );
}

// Fecha de pago de un préstamo: el próximo (si te aplazaron) y el día habitual.
function LoanScheduleForm({ loan, onSave, onCancel }) {
  const submit = (event) => {
    const values = formValues(event);
    onSave({ nextPayment: values.nextPayment || null, dueDay: values.dueDay ? Number(values.dueDay) : null });
  };
  return (
    <form className="grid" onSubmit={submit}>
      <Field label="Próximo pago (si te lo aplazaron)"><input name="nextPayment" type="date" defaultValue={loan.loan.nextPayment || ''} /></Field>
      <Field label="Día de pago habitual"><input name="dueDay" type="number" min="1" max="31" defaultValue={loan.loan.dueDay || ''} /></Field>
      <p className="muted wide">La fecha del próximo pago vale solo hasta que lo registres; después vuelve el día habitual.</p>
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
  const [limiting, setLimiting] = useState(null);
  const [lending, setLending] = useState(false);
  const [loanPaying, setLoanPaying] = useState(null);
  const [scheduling, setScheduling] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [kind, setKind] = useState('cash');
  const [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0);
  const [run, actionError] = useAction();
  const [runForm, formError] = useAction();
  if (!data) return <Status error={error} />;
  const [accounts, cards] = data;
  const statements = new Map(cards.map((c) => [c.accountId, c.statement]));
  const names = new Map(accounts.map((a) => [a._id, a.name]));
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
          creditLimit: isCard && creditLimit ? toCents(creditLimit) : null,
          ...(isCard && { statementDay: statementDay ? Number(statementDay) : null, dueDay: dueDay ? Number(dueDay) : null }),
          paymentMethods: values.paymentMethods.split(',').map((s) => s.trim()).filter(Boolean),
        },
      });
      form.reset();
      close();
      reload();
    });
  };
  const createLoan = (body) => run(async () => {
    if (!(body.principal > 0)) throw new Error('Escribe el monto del préstamo');
    await api('/loans', { method: 'POST', body });
    setLending(false);
    reload();
  });
  const payLoan = (body) => run(async () => {
    if (!(body.amount > 0)) throw new Error('Escribe cuánto se pagó');
    await api(`/loans/${loanPaying._id}/payments`, { method: 'POST', body });
    setLoanPaying(null);
    setVersion((v) => v + 1);
    reload();
  });
  const saveSchedule = (body) => run(async () => {
    await api(`/loans/${scheduling._id}/schedule`, { method: 'PATCH', body });
    setScheduling(null);
    reload();
  });
  const saveLimit = (body) => run(async () => {
    if (!body.sharesLimitWith && !(body.creditLimit > 0)) throw new Error('Escribe un número mayor que cero, por ejemplo 5000.00');
    await api(`/accounts/${limiting._id}`, { method: 'PATCH', body });
    setLimiting(null);
    reload();
  });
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

  const card = (a, onView) => (
    <AccountCard key={a._id} wide={!onView} account={a} statement={statements.get(a._id)}
      onPay={() => setPaying(a)} onDates={() => setDating(a)} onRename={() => setRenaming(a)} onLoanPay={() => setLoanPaying(a)} onSchedule={() => setScheduling(a)}
      onView={onView} names={names} onAdjust={() => adjust(a)} onLimit={() => setLimiting(a)} onToggle={() => toggle(a)} />
  );

  return (
    <>
      {!selected && <NewButton label="Nueva cuenta" onClick={open} />}
      {creating && (
        <Modal title="Nueva cuenta" onClose={close}>
          {formError}
          <form className="grid" onSubmit={create}>
          <Field label="Nombre"><input name="name" required maxLength="60" /></Field>
          <Field label="Tipo"><select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KINDS).filter(([v]) => v !== 'loan').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Moneda"><select name="currency"><option>PEN</option><option>USD</option></select></Field>
          {kind === 'card' ? (
            <>
              <Field label="Línea de crédito (vacía si usa la de otra tarjeta)"><input name="creditLimit" type="number" step="0.01" min="0.01" /></Field>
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
      {!selected && <div className="page-actions"><button type="button" className="secondary" onClick={() => setLending(true)}><Icon name="hand-holding-dollar" /> Nuevo préstamo</button></div>}
      {lending && <Modal title="Nuevo préstamo" onClose={() => setLending(false)}>
        {actionError}
        <LoanForm accounts={accounts} onSave={createLoan} onCancel={() => setLending(false)} />
      </Modal>}
      {loanPaying && <Modal title={`${loanPaying.loanStatus.direction === 'borrowed' ? 'Pagar' : 'Cobrar'} ${loanPaying.name}`} onClose={() => setLoanPaying(null)}>
        {actionError}
        <LoanPaymentForm loan={loanPaying} accounts={accounts} onSave={payLoan} onCancel={() => setLoanPaying(null)} />
      </Modal>}
      {scheduling && <Modal title={`Fecha de pago de ${scheduling.name}`} onClose={() => setScheduling(null)}>
        {actionError}
        <LoanScheduleForm loan={scheduling} onSave={saveSchedule} onCancel={() => setScheduling(null)} />
      </Modal>}
      {limiting && <Modal title={`Línea de ${limiting.name}`} onClose={() => setLimiting(null)}>
        <LimitForm card={limiting} accounts={accounts} onSave={saveLimit} onCancel={() => setLimiting(null)} />
      </Modal>}
      {renaming && <Modal title={`Editar ${renaming.name}`} onClose={() => setRenaming(null)}>
        <EditForm account={renaming} onSave={rename} onCancel={() => setRenaming(null)} />
      </Modal>}
      {actionError}
      {selected ? (
        // Una cuenta en su propia vista: sus datos, los gráficos y los movimientos.
        <>
          <button type="button" className="link back" onClick={() => setSelectedId('')}><Icon name="arrow-left" /> Volver a Cuentas</button>
          <section className="account-grid single">{card(selected)}</section>
          <Statement key={`${selected._id}-${version}`} account={selected} accounts={accounts} month={month} />
        </>
      ) : (
        <section className="account-grid">
          {[...accounts].sort(byAmount).map((a) => card(a, () => setSelectedId(a._id)))}
          {!accounts.length && <p className="muted">Todavía no hay cuentas. Usa «Nueva cuenta» para crear la primera.</p>}
        </section>
      )}
    </>
  );
}
