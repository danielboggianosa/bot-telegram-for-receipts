import { useState } from 'react';
import { api, dayMonth, getToken, money, useData } from '../lib';
import { Field, Icon, Status, useAction } from '../ui';
import { useSort } from '../sort';

const STATUS = {
  new: { label: 'Nuevo', tone: 'due' },
  unassigned: { label: 'Registrado sin cuenta', tone: 'review' },
  transfer: { label: 'Transferencia', tone: 'review' },
  matched: { label: 'Ya registrado', tone: 'paid' },
  imported: { label: 'Ya importado', tone: 'paid' },
};

const isPdf = (file) => Boolean(file && (/\.pdf$/i.test(file.name) || file.type === 'application/pdf'));

// La contraseña del PDF va en una cabecera (nunca en la URL) y no se guarda.
async function preview(file, accountId, invert, password) {
  const params = new URLSearchParams({ accountId, filename: file.name });
  if (invert !== undefined) params.set('invert', invert ? '1' : '0');
  const headers = { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/octet-stream' };
  if (password) headers['X-Pdf-Password'] = password;
  const response = await fetch(`/api/statements/preview?${params}`, { method: 'POST', headers, body: file });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'No se pudo leer el archivo');
  return data;
}

export default function Statements({ goTo }) {
  const sort = useSort();
  const { data, error } = useData(['/accounts', '/categories']);
  const [accountId, setAccountId] = useState('');
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [rows, setRows] = useState([]);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [historical, setHistorical] = useState(false);
  const [password, setPassword] = useState('');
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [accounts, categories] = data;
  const active = accounts.filter((a) => !a.archived && a.kind !== 'loan');

  const work = (task) => run(async () => {
    setBusy(true);
    try { await task(); } finally { setBusy(false); }
  });
  const load = (invert) => work(async () => {
    const answer = await preview(file, accountId, invert, isPdf(file) ? password : '');
    setResult(answer);
    setDone(null);
    // Se proponen los nuevos y los que solo necesitan cuenta.
    // Lo que parece transferencia se propone así; con una sola cuenta posible, ya queda elegida.
    const only = answer.transferAccounts.length === 1 ? answer.transferAccounts[0]._id : '';
    setRows(answer.rows.map((r) => ({
      ...r,
      kind: r.looksLikeTransfer ? 'transfer' : 'normal',
      counterpartId: r.counterpartId || (r.looksLikeTransfer ? only : ''),
      include: ['new', 'unassigned', 'transfer'].includes(r.status),
    })));
  });
  const columns = {
    date: ['Fecha', ({ r }) => r.date],
    detail: ['Detalle del banco', ({ r }) => r.description],
    amount: ['Monto', ({ r }) => r.amount],
    status: ['Estado', ({ r }) => STATUS[r.status].label],
  };
  const change = (index, patch) => setRows(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  // Un estado de cuenta pasado solo agrega movimientos nuevos: no cambia los ya registrados.
  const actionableStatus = (r) => (historical ? ['new'] : ['new', 'unassigned', 'transfer']).includes(r.status);
  const chosen = rows.filter((r) => r.include && actionableStatus(r));
  const missing = chosen.filter((r) => r.status === 'new' && r.kind === 'transfer' && !r.counterpartId).length;
  const submit = () => work(async () => {
    const answer = await api('/statements/import', {
      method: 'POST',
      body: { accountId, historical, rows: chosen.map(({ date, description, amount, importKey, status, transactionId, categoryId, kind, counterpartId }) => ({ date, description, amount, importKey, status, transactionId, categoryId, kind, counterpartId })) },
    });
    setDone(answer);
    await load(result.invert);
  });

  const counts = Object.fromEntries(Object.keys(STATUS).map((k) => [k, rows.filter((r) => r.status === k).length]));
  const show = (cents) => money(cents, result?.account.currency);
  const byKind = (amount) => categories.filter((c) => c.kind === (amount < 0 ? 'expense' : 'income'));

  return (
    <>
      <section className="card">
        <h2>Importar estado de cuenta</h2>
        <p className="muted">Descarga de tu banco los movimientos en CSV, Excel (.xlsx) o el PDF del estado de cuenta (por ahora, tarjeta iO). Los cruzo con lo que ya registraste y solo creo lo que falte. Nada se guarda hasta que pulses «Importar».</p>
        <div className="grid">
          <Field label="Cuenta"><select value={accountId} onChange={(e) => { setAccountId(e.target.value); setResult(null); }}>
            <option value="">Elige…</option>
            {active.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
          </select></Field>
          <Field label="Archivo"><input type="file" accept=".csv,.xlsx,.txt,.pdf,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => { setFile(e.target.files[0] || null); setResult(null); setPassword(''); }} /></Field>
          {isPdf(file) && <Field label="Contraseña del PDF (si tiene)"><input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
          <label className="check wide">
            <input type="checkbox" checked={historical} disabled={busy} onChange={(e) => setHistorical(e.target.checked)} />
            Es un estado de cuenta pasado: guárdalo solo como historial
          </label>
          {historical && <p className="muted wide">Los movimientos quedan marcados como históricos. Aparecen en Movimientos, Comparativas y Resumen, pero no cambian tus saldos, presupuestos ni Inicio. Solo se crean los movimientos que falten; lo ya registrado no se toca.</p>}
          <div className="actions"><button type="button" disabled={!accountId || !file || busy} onClick={() => load()}>
            <Icon name="magnifying-glass" /> {busy ? 'Leyendo…' : 'Revisar'}</button></div>
        </div>
        {actionError}
        {done && <p className="notice" role="status">
          {done.created} creados, {done.assigned} con cuenta asignada{done.converted ? `, ${done.converted} convertidos en transferencia` : ''}{done.skipped ? `, ${done.skipped} ya estaban` : ''}.
          {done.failed.length > 0 && ` ${done.failed.length} no se pudieron: ${done.failed[0].description} (${done.failed[0].error}).`}
          {' '}<button type="button" className="link" onClick={() => goTo('Movimientos')}>Ver movimientos</button></p>}
      </section>

      {result && (
        <section className="card">
          <h2>{result.account.name}: {rows.length} movimientos leídos</h2>
          {result.pdf ? <p className="muted">
            Leído del PDF de {result.pdf.bank}, ciclo del {dayMonth(result.pdf.cycle.start)} al {dayMonth(result.pdf.cycle.end)}: las sumas cuadran con los subtotales del banco. Solo muestro lo que está en {result.account.currency}.
            {Object.entries(result.pdf.otherCurrencies).map(([c, n]) => ` También trae ${n} ${n === 1 ? 'movimiento' : 'movimientos'} en ${c}: súbelo otra vez eligiendo tu cuenta en ${c}.`)}
          </p> : <p className="muted">
            Columnas: fecha «{result.columns.names[result.columns.date]}», detalle «{result.columns.names[result.columns.description]}»
            {result.columns.amount !== null ? `, monto «${result.columns.names[result.columns.amount]}»` : ', cargo y abono'}.
            {result.skipped > 0 && ` Salté ${result.skipped} filas sin fecha o monto (totales, saldos).`}
          </p>}
          <div className="batch-bar">
            <span>{counts.new} nuevos · {counts.transfer} transferencias · {counts.unassigned} sin cuenta · {counts.matched + counts.imported} ya registrados</span>
            {!result.pdf && result.columns.amount !== null && (
              <label className="check" title="Úsalo si los consumos salen como ingresos">
                <input type="checkbox" checked={result.invert} disabled={busy} onChange={(e) => load(e.target.checked)} /> Los consumos vienen en positivo
              </label>
            )}
            {missing > 0 && <span className="error">Elige la otra cuenta en {missing} {missing === 1 ? 'transferencia' : 'transferencias'}</span>}
            <button type="button" disabled={!chosen.length || missing > 0 || busy} onClick={submit}><Icon name="file-import" /> Importar {chosen.length}{historical ? ' como historial' : ''}</button>
          </div>
          <div className="scroll">
            <table className="statement-import">
              <thead><tr><th aria-label="Elegir" />{sort.heads(columns)}<th>Registrar como</th></tr></thead>
              <tbody>
                {sort.rows(rows.map((r, i) => ({ r, i })), columns).map(({ r, i }) => {
                  const actionable = actionableStatus(r);
                  const others = result.transferAccounts;
                  return (
                    <tr key={r.importKey} className={actionable ? '' : 'muted-row'}>
                      <td>{actionable && <input type="checkbox" aria-label={`Importar ${r.description}`} checked={r.include} onChange={(e) => change(i, { include: e.target.checked })} />}</td>
                      <td>{dayMonth(r.date)}</td>
                      <td className="c-detail">{r.description || '—'}{r.matchedName && <small className="note">↔ {r.matchedName} ({dayMonth(r.matchedDate)})</small>}</td>
                      <td className={r.amount < 0 ? '' : 'positive'}><b>{r.amount < 0 ? '−' : '+'}{show(Math.abs(r.amount))}</b></td>
                      <td><span className={`badge status ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span></td>
                      <td>{r.status === 'new' && (
                        <span className="import-kind">
                          <select aria-label="Tipo" value={r.kind} onChange={(e) => change(i, { kind: e.target.value })}>
                            <option value="normal">{r.amount < 0 ? 'Gasto' : 'Ingreso'}</option>
                            {others.length > 0 && <option value="transfer">Transferencia</option>}
                          </select>
                          {r.kind === 'transfer' ? (
                            <select aria-label="Otra cuenta" value={r.counterpartId} onChange={(e) => change(i, { counterpartId: e.target.value })}>
                              <option value="">{r.amount < 0 ? 'Hacia…' : 'Desde…'}</option>
                              {others.map((a) => <option key={a._id} value={a._id}>{a.name} ({a.currency})</option>)}
                            </select>
                          ) : (
                            <select aria-label="Categoría" value={r.categoryId || ''} onChange={(e) => change(i, { categoryId: e.target.value || null })}>
                              <option value="">Sin categoría</option>
                              {byKind(r.amount).map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                            </select>
                          )}
                        </span>
                      )}{r.status === 'unassigned' && <span className="muted">Se le asignará esta cuenta</span>}
                      {r.status === 'transfer' && <span className="muted">{r.amount < 0 ? 'Hacia' : 'Desde'} {others.find((a) => a._id === r.counterpartId)?.name || 'otra cuenta'}: convierte el {r.amount < 0 ? 'ingreso' : 'gasto'} ya registrado</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted">Las salidas se crean como gastos y las entradas como ingresos. El dinero entre tus cuentas (como el pago de la tarjeta) se propone como transferencia: revisa que la otra cuenta sea la correcta.</p>
        </section>
      )}
    </>
  );
}
