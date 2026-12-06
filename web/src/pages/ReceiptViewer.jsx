import { useEffect, useState } from 'react';
import { apiBlob, count, useData } from '../lib';
import { Icon, Modal, Status } from '../ui';

// La imagen se pide con la clave del panel, por eso no basta con poner la URL en <img>.
function ReceiptImage({ id }) {
  const [state, setState] = useState({});
  useEffect(() => {
    let active = true;
    let url;
    apiBlob(`/receipts/${id}/image`)
      .then((blob) => {
        if (!active) return;
        url = URL.createObjectURL(blob);
        setState({ url });
      })
      .catch((e) => active && setState({ error: e.message }));
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  if (state.error) return <p className="error" role="alert">{state.error}</p>;
  if (!state.url) return <p className="muted">Cargando imagen…</p>;
  return (
    <>
      <img className="receipt-image" src={state.url} alt="Foto del comprobante" />
      <a className="download" href={state.url} download={`comprobante-${id}.jpg`}><Icon name="download" /> Descargar imagen</a>
    </>
  );
}

const LABELS = {
  name: 'Nombre', address: 'Dirección', city: 'Ciudad', country: 'País', telephone: 'Teléfono', invoice_type: 'Tipo',
  number: 'Número', issue_date: 'Fecha', issue_time: 'Hora', method: 'Forma de pago', card: 'Tarjeta', currency: 'Moneda',
  amount: 'Monto', ruc: 'RUC', email: 'Correo', subtotal: 'Subtotal', igv: 'IGV', total_sale: 'Total', total_discount: 'Descuento',
};
const filled = (obj) => Object.entries(obj || {}).filter(([k, v]) => !k.startsWith('_') && v !== '' && v !== 0 && v !== null && typeof v !== 'object');

// Lo que la IA leyó del comprobante, más allá del monto y el comercio.
function ReceiptFacts({ receipt }) {
  const groups = [['Comercio', receipt.store], ['Comprobante', receipt.invoice], ['Pago', receipt.payment], ['Cliente', receipt.client], ['Totales', receipt.totals]]
    .map(([title, obj]) => [title, filled(obj)]).filter(([, rows]) => rows.length);
  return (
    <>
      {receipt.caption && <p><b>Texto enviado:</b> {receipt.caption}</p>}
      {groups.length > 0 && <dl className="receipt-facts">
        {groups.map(([title, rows]) => (
          <div key={title}><dt>{title}</dt>{rows.map(([k, v]) => <dd key={k}><span className="muted">{LABELS[k] || k}:</span> {String(v)}</dd>)}</div>
        ))}
      </dl>}
      {receipt.items?.length > 0 && <>
        <h2>Productos</h2>
        <ul className="receipt-items">{receipt.items.map((item, i) => (
          <li key={i}><span>{item.quantity ? `${item.quantity} × ` : ''}{item.description || item.code}</span><b>{item.total || ''}</b></li>
        ))}</ul>
      </>}
      {receipt.raw && <details><summary>Todos los datos devueltos por la IA</summary><pre className="receipt-text">{JSON.stringify(receipt.raw, null, 2)}</pre></details>}
    </>
  );
}

export function ReceiptDetail({ id }) {
  const { data, error } = useData([`/receipts/${id}`]);
  if (!data) return <Status error={error} />;
  const [receipt] = data;
  const { usage } = receipt;
  return (
    <>
      {receipt.hasImage ? <ReceiptImage id={id} /> : <p className="muted">Este recibo no tiene imagen guardada.</p>}
      <p className="muted">
        {usage
          ? `Tokens usados: ${count(usage.total)} (entrada ${count(usage.input)}, salida ${count(usage.output)})`
          : 'Sin medición de tokens: se registró antes de activar esta función.'}
      </p>
      <ReceiptFacts receipt={receipt} />
      {receipt.text && <><h2>Texto extraído</h2><pre className="receipt-text">{receipt.text}</pre></>}
    </>
  );
}

export default function ReceiptViewer({ id, onClose }) {
  return <Modal title="Comprobante" onClose={onClose}><ReceiptDetail id={id} /></Modal>;
}
