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
      {receipt.text && <><h2>Texto extraído</h2><pre className="receipt-text">{receipt.text}</pre></>}
    </>
  );
}

export default function ReceiptViewer({ id, onClose }) {
  return <Modal title="Comprobante" onClose={onClose}><ReceiptDetail id={id} /></Modal>;
}
