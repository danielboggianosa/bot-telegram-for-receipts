import { useState } from 'react';
import { getToken, money } from '../lib';
import { Icon, Modal } from '../ui';

// Reduce la foto en el navegador: el servidor acepta hasta 4 MB y la IA no necesita más de 1600 px.
async function shrink(file, max = 1600) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

async function upload(blob, caption) {
  const response = await fetch('/api/receipts/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'image/jpeg', 'X-Caption': encodeURIComponent(caption) },
    body: blob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && !data.status) throw new Error(data.error || 'No se pudo subir la imagen');
  return data;
}

// Igual que enviar la foto al bot de Telegram: la IA lee el comprobante y registra el gasto.
export default function ReceiptUpload({ onDone, onReview }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const close = () => {
    setOpen(false); setFile(null); setCaption(''); setResult(null); setError('');
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!file) return;
    setBusy(true); setError(''); setResult(null);
    try {
      const data = await upload(await shrink(file), caption);
      setResult(data);
      if (data.transaction) onDone?.(data.transaction);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const t = result?.transaction;
  const needsReview = t && (t.status === 'pending' || result.unsure || !t.accountId);

  return (
    <>
      <button type="button" className="secondary" onClick={() => setOpen(true)}><Icon name="camera" /> Subir comprobante</button>
      {open && (
        <Modal title="Subir comprobante" onClose={close}>
          {!result && (
            <form className="form" onSubmit={submit}>
              <label className="wide">Foto del comprobante
                <input type="file" accept="image/*" required onChange={(e) => setFile(e.target.files[0] || null)} />
              </label>
              <label className="wide">Texto opcional (como en Telegram: monto, categoría, cuenta, nota)
                <input value={caption} maxLength={500} placeholder="ej. almuerzo con el equipo, tarjeta BCP" onChange={(e) => setCaption(e.target.value)} />
              </label>
              {error && <p className="error wide" role="alert">{error}</p>}
              <div className="wide actions">
                <button disabled={!file || busy}>{busy ? 'Analizando…' : 'Analizar y registrar'}</button>
                <button type="button" className="link" onClick={close}>Cancelar</button>
              </div>
            </form>
          )}
          {result && (
            <div role="status">
              {t ? <>
                <p><b>{t.status === 'pending' ? 'Registrado por confirmar' : 'Gasto registrado'}:</b> {t.merchant || 'Sin comercio'} · {money(t.amount, t.currency)} · {t.date}</p>
                {t.status === 'pending' && <p className="muted">Parece un Yape, Plin o transferencia: confirma si es gasto o transferencia propia.</p>}
                {result.unsure && <p className="muted">La IA no estaba segura de la categoría.</p>}
                {!t.accountId && <p className="muted">Falta indicar la cuenta.</p>}
                {result.priceAlerts?.length > 0 && <>
                  <p><Icon name="arrow-trend-up" /> <b>Subieron de precio desde tu última compra:</b></p>
                  <ul className="price-alerts">{result.priceAlerts.map((p) => (
                    <li key={p.name}>{p.name}: {money(p.before, t.currency)} → <b className="error">{money(p.now, t.currency)}</b> (+{p.percent} %) <span className="muted">· antes en {p.store || 'otra tienda'} el {p.date.slice(8, 10)}/{p.date.slice(5, 7)}</span></li>
                  ))}</ul>
                </>}
              </> : <p className={result.status === 'noAmount' ? 'muted' : 'error'}>{result.message || 'Guardé el recibo, pero no encontré un monto. Vuelve a subirlo escribiendo el monto.'}</p>}
              {result.detail && <details><summary>Texto leído</summary><pre className="receipt-text">{result.detail}</pre></details>}
              <div className="actions">
                {t && <button type="button" onClick={() => { const tx = t; close(); onReview?.(tx); }}>{needsReview ? 'Revisar ahora' : 'Editar'}</button>}
                <button type="button" className="secondary" onClick={() => { setResult(null); setFile(null); setCaption(''); }}>Subir otro</button>
                <button type="button" className="link" onClick={close}>Cerrar</button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
