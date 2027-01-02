import { useState } from 'react';
import { count, useData } from '../lib';
import ReceiptViewer from './ReceiptViewer';
import { Bar, RowAction, Stat, Status } from '../ui';
import { useSort } from '../sort';

const STATUS = { saved: 'Registrado', unreadable: 'Ilegible', duplicate: 'Repetido', error: 'Falló' };

export default function Usage({ month }) {
  const sort = useSort();
  const { data, error } = useData([`/usage?month=${month}`]);
  const [receiptId, setReceiptId] = useState(null);
  if (!data) return <Status error={error} />;
  const [report] = data;
  const max = Math.max(...report.byMonth.map((m) => m.total), 1);

  const columns = {
    date: ['Fecha', (e) => e.date],
    merchant: ['Comercio', (e) => e.merchant],
    status: ['Resultado', (e) => STATUS[e.status]],
    input: ['Entrada · salida', (e) => [e.input, e.output]],
    total: ['Total', (e) => e.total, 'num'],
  };

  return (
    <>
      {receiptId && <ReceiptViewer id={receiptId} onClose={() => setReceiptId(null)} />}
      <section className="tiles">
        <Stat tone="primary" icon="microchip" label="Tokens globales" value={count(report.global.total)}>
          <small>{count(report.global.calls)} análisis · entrada {count(report.global.input)} · salida {count(report.global.output)}</small>
        </Stat>
        <Stat tone="info" icon="calendar" label={`Tokens de ${month}`} value={count(report.month.total)}>
          <small>{count(report.month.calls)} análisis · entrada {count(report.month.input)} · salida {count(report.month.output)}</small>
        </Stat>
        <Stat tone="success" icon="receipt" label="Promedio por recibo" value={count(report.averagePerReceipt)}>
          <small>Solo análisis que registraron un recibo</small>
        </Stat>
      </section>

      <section className="card">
        <h2>Análisis de {month}</h2>
        {!report.entries.length ? <p className="muted">No hay análisis medidos este mes.</p> : (
          <>{sort.select(columns)}<div className="scroll"><table className="cards">
            <thead><tr>{sort.heads(columns)}<th className="actions-head">Acciones</th></tr></thead>
            <tbody>{sort.rows(report.entries, columns).map((e) => (
              <tr key={e._id}>
                <td className="c-date">{e.date}</td>
                <td className="c-detail">{e.merchant || 'Sin identificar'}</td>
                <td className="c-type">{STATUS[e.status]}</td>
                <td className="c-category">Entrada {count(e.input)} · salida {count(e.output)}</td>
                <td className="num c-amount">{count(e.total)}</td>
                <td className="c-actions">{e.receiptId && <div className="row-actions"><RowAction icon="receipt" label="Comprobante" onClick={() => setReceiptId(e.receiptId)} /></div>}</td>
              </tr>
            ))}</tbody>
          </table></div></>
        )}
      </section>

      <div className="columns">
        <section className="card">
          <h2>Por mes</h2>
          {!report.byMonth.length && <p className="muted">Sin datos.</p>}
          {report.byMonth.map((m) => (
            <div className="row" key={m.key}>
              <div><b>{m.key}</b><span>{count(m.total)} tokens · {m.calls} análisis</span></div>
              <Bar value={m.total} max={max} />
            </div>
          ))}
        </section>
        <section className="card">
          <h2>Por modelo</h2>
          {!report.byModel.length && <p className="muted">Sin datos.</p>}
          <ul>{report.byModel.map((m) => (
            <li key={m.key}><span>{m.key} <small className="muted">×{m.calls}</small></span><b>{count(m.total)}</b></li>
          ))}</ul>
        </section>
      </div>
      <p className="muted">
        Las cifras son las que informa OpenAI; no incluyen costo en dinero.
        {report.unmeasured > 0 && ` Hay ${report.unmeasured} recibo(s) sin medición, registrados antes de activar esta función.`}
      </p>
    </>
  );
}
