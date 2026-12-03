import { useState } from 'react';
import { api, apiUpload, count, putFile } from '../lib';
import { Icon, useAction } from '../ui';

const WORD = 'REEMPLAZAR';

export default function Import({ cloud, onImported }) {
  // En la nube: clave del archivo ya subido al almacenamiento.
  const [storedKey, setStoredKey] = useState(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [images, setImages] = useState(true);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [run, actionError] = useAction();

  const work = (task) => run(async () => {
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  });
  const choose = (event) => {
    setFile(event.target.files[0] || null);
    setPreview(null);
    setResult(null);
    setConfirm('');
  };
  const review = () => work(async () => {
    if (!cloud) return setPreview(await apiUpload('/import/preview', file));
    const { key, url } = await api('/import/upload', { method: 'POST' });
    await putFile(url, file);
    const result = await api('/import/stored/preview', { method: 'POST', body: { key } });
    setStoredKey(key);
    return setPreview(result);
  });
  const apply = () => work(async () => {
    const query = new URLSearchParams({ images: images && preview.includedImages ? '1' : '0' });
    if (!preview.destinationEmpty) query.set('confirm', confirm);
    setResult(cloud
      ? await api(`/import/stored?${query}`, { method: 'POST', body: { key: storedKey } })
      : await apiUpload(`/import?${query}`, file));
    setPreview(null);
    setConfirm('');
    onImported();
  });

  return (
    <section className="card">
      <h2>Importar un respaldo</h2>
      <p className="muted">Acepta los archivos ZIP exportados desde Mis finanzas.</p>
      {actionError}
      <div className="export-actions">
        <input type="file" accept=".zip,application/zip" aria-label="Archivo de respaldo" disabled={busy} onChange={choose} />
        <button type="button" disabled={!file || busy} onClick={review}>
          <Icon name={busy && !preview ? 'spinner fa-spin' : 'magnifying-glass'} /> Revisar archivo
        </button>
      </div>

      {preview && (
        <div className="import-preview">
          <p><b>Respaldo del {new Date(preview.createdAt).toLocaleString('es-PE')}:</b> {count(preview.counts.accounts)} cuentas ·{' '}
            {count(preview.counts.transactions)} movimientos · {count(preview.counts.categories)} categorías ·{' '}
            {count(preview.counts.budgets)} presupuestos · {count(preview.counts.receipts)} recibos ·{' '}
            {count(preview.includedImages)} de {count(preview.referencedImages)} imágenes</p>
          {preview.includedImages > 0 && (
            <label className="check"><input type="checkbox" checked={images} onChange={(e) => setImages(e.target.checked)} />
              <span>Subir las imágenes al almacenamiento de este servidor (reemplaza las que tengan la misma ruta)</span></label>
          )}
          {preview.destinationEmpty ? <p>Esta instalación está vacía: se puede importar sin perder nada.</p> : (
            <>
              <p className="error"><b>Ya tienes datos aquí.</b> Importar reemplaza todas tus cuentas, movimientos, categorías, presupuestos, recibos y mediciones. No se combinan. Antes se guarda en el servidor una copia de tus datos actuales, sin imágenes.</p>
              <label className="field"><span>Escribe {WORD} para continuar</span>
                <input value={confirm} autoComplete="off" onChange={(e) => setConfirm(e.target.value)} /></label>
            </>
          )}
          <button type="button" className={preview.destinationEmpty ? '' : 'destructive'}
            disabled={busy || (!preview.destinationEmpty && confirm !== WORD)} onClick={apply}>
            <Icon name={busy ? 'spinner fa-spin' : 'file-import'} /> {busy ? 'Importando…' : preview.destinationEmpty ? 'Importar' : 'Reemplazar mis datos'}
          </button>
        </div>
      )}

      {result && (
        <div role="status">
          <p><b>Importación terminada:</b> {count(result.counts.accounts)} cuentas, {count(result.counts.transactions)} movimientos y {count(result.counts.receipts)} recibos. {count(result.images.uploaded)} imágenes subidas.</p>
          {result.images.failed.length > 0 && <p className="error">Los datos se importaron, pero fallaron {result.images.failed.length} imágenes ({result.images.failed[0].error}).</p>}
          {result.safetyCopy && <p className="muted">Copia de los datos anteriores: {result.safetyCopy}</p>}
        </div>
      )}
    </section>
  );
}
