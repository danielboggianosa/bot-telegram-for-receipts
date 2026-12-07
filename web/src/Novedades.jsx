import { useState } from 'react';
import { CHANGELOG, LATEST } from './changelog';
import { shortDate } from './lib';
import { Modal } from './ui';

// eslint-disable-next-line no-undef
export const VERSION = __APP_VERSION__;
const SEEN = 'seenVersion';

// Versión visible. En el panel es un botón que abre las novedades; un punto avisa si hay algo sin ver.
export function Version({ className = '', interactive = true }) {
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN));
  const [open, setOpen] = useState(false);
  if (!interactive) return <p className={`app-version ${className}`} title="Versión de la app">{VERSION}</p>;
  const fresh = seen !== LATEST;
  const show = () => {
    localStorage.setItem(SEEN, LATEST);
    setSeen(LATEST);
    setOpen(true);
  };
  return (
    <>
      <button type="button" className={`link app-version ${className}`} onClick={show}
        title="Ver las novedades" aria-label={`Novedades · versión ${VERSION}${fresh ? ' · hay novedades sin ver' : ''}`}>
        {fresh && <span className="new-dot" aria-hidden="true" />}<span>{VERSION}</span><span className="app-version-link">Novedades</span>
      </button>
      {open && <Modal title="Novedades" onClose={() => setOpen(false)}><Changelog /></Modal>}
    </>
  );
}

export function Changelog() {
  return (
    <ol className="changelog">
      {CHANGELOG.map((entry) => (
        <li key={entry.version}>
          <h2>Versión {entry.version} <span className="muted">· {shortDate(entry.date)}</span></h2>
          <ul>{entry.items.map((item) => <li key={item}>{item}</li>)}</ul>
        </li>
      ))}
    </ol>
  );
}
