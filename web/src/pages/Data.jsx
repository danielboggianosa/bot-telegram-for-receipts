import { useState } from 'react';
import { api, apiBlob, count, useData } from '../lib';
import Import from './Import';
import { Icon, Status, useAction } from '../ui';

const todayName = () => new Intl.DateTimeFormat('en-CA').format(new Date());

const download = (href, filename) => Object.assign(document.createElement('a'), { href, download: filename }).click();

function save(blob, filename) {
  const url = URL.createObjectURL(blob);
  download(url, filename);
  // El navegador necesita un momento para iniciar la descarga antes de liberar el archivo.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export default function Data({ goTo, reloadPeriods }) {
  const { data, error, reload } = useData(['/export/summary']);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [summary] = data;

  const exportData = (kind) => run(async () => {
    setBusy(kind);
    setNotice('');
    try {
      const full = kind === 'full';
      const query = full ? '' : '?images=0';
      let filename = `mis-finanzas-${todayName()}-${full ? 'completo' : 'sin-imagenes'}.zip`;
      let size;
      if (summary.cloud) {
        // El ZIP se prepara en el almacenamiento y se descarga con un enlace temporal.
        const link = await api(`/export/link${query}`, { method: 'POST' });
        ({ filename, size } = link);
        download(link.url, filename);
      } else {
        const blob = await apiBlob(`/export${query}`);
        size = blob.size;
        save(blob, filename);
      }
      setNotice(`Archivo generado: ${filename} (${(size / 1024 / 1024).toFixed(2)} MB).${full ? ' Revisa manifest.json para confirmar que no falte ninguna imagen.' : ''}`);
    } finally {
      setBusy('');
    }
  });
  const button = (kind, icon, label) => (
    <button type="button" disabled={Boolean(busy)} onClick={() => exportData(kind)}>
      <Icon name={busy === kind ? 'spinner fa-spin' : icon} /> {busy === kind ? 'Preparando…' : label}
    </button>
  );

  return (
    <>
      {actionError}
      <p className="mobile-only"><button type="button" onClick={() => goTo('Tokens')}><Icon name="microchip" /> Ver consumo de tokens</button></p>
      <section className="card">
        <h2>Exportar mis datos</h2>
        <p>
          {count(summary.accounts)} cuentas · {count(summary.transactions)} movimientos · {count(summary.categories)} categorías ·{' '}
          {count(summary.budgets)} presupuestos · {count(summary.receipts)} recibos · {count(summary.images)} con imagen
        </p>
        <div className="export-actions">
          {button('full', 'file-zipper', 'Respaldo completo')}
          {button('data', 'table', 'Solo datos, sin imágenes')}
        </div>
        <p role="status">{notice}</p>
      </section>
      <Import cloud={summary.cloud} onImported={() => { reload(); reloadPeriods(); }} />
      <section className="card">
        <h2>Qué contiene el ZIP</h2>
        <ul>
          <li><span><b>datos/</b> Copia en JSON para restaurar en otro servidor</span></li>
          <li><span><b>csv/</b> Tablas para Excel u otra aplicación, incluido el detalle por categoría</span></li>
          <li><span><b>imagenes/</b> Fotos de los comprobantes (solo en el respaldo completo)</span></li>
          <li><span><b>manifest.json</b> Cantidades e imágenes que no se pudieron incluir</span></li>
        </ul>
        <p className="muted">No incluye claves ni el archivo .env. El ZIP no está cifrado y contiene datos personales y financieros: guárdalo en un lugar seguro. Los pasos para restaurar están en el README del proyecto.</p>
      </section>
    </>
  );
}
