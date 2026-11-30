import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { money } from './lib';

// Espacio de la barra superior donde cada vista coloca su botón principal.
export const ActionSlot = createContext(null);

export function NewButton({ label, onClick }) {
  const slot = useContext(ActionSlot);
  return slot && createPortal(
    <button type="button" className="new-button" aria-label={label} onClick={onClick}>
      <Icon name="plus" /> <span className="full">{label}</span><span className="short">Nuevo</span>
    </button>,
    slot,
  );
}

// <dialog> nativo: atrapa el foco, se cierra con Escape y devuelve el foco al cerrar.
export function Modal({ title, onClose, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('form input, form select')?.focus();
    return () => {
      dialog.close();
      opener?.focus?.();
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <div className="modal-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="link" aria-label="Cerrar" onClick={onClose}><Icon name="xmark" /></button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

export function Status({ data, error }) {
  if (error) return <p className="error" role="alert">{error}</p>;
  return data ? null : <p className="muted">Cargando…</p>;
}

// Ejecuta una acción y muestra el error si falla.
export function useAction() {
  const [error, setError] = useState('');
  const run = async (action) => {
    setError('');
    try {
      await action();
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };
  return [run, error && <p className="error" role="alert">{error}</p>];
}

export const Icon = ({ name }) => <i className={`fa-solid fa-${name}`} aria-hidden="true" />;

// Tarjeta de indicador con borde de color, al estilo SB Admin 2.
export const Stat = ({ tone, icon, label, value, children }) => (
  <div className={`card stat ${tone}`}>
    <div>
      <span className="stat-label">{label}</span>
      <strong>{value}</strong>
      {children}
    </div>
    <span className="stat-icon"><Icon name={icon} /></span>
  </div>
);

// Categoría de un movimiento; si está dividido, cada parte con su monto.
export function CategoryCell({ transaction: t, names }) {
  if (!t.splits?.length) return names.get(t.categoryId)?.name || '—';
  return (
    <span className="split-list">
      {t.splits.map((s) => (
        <span key={s.categoryId}>{names.get(s.categoryId)?.name || 'Sin categoría'} <b>{money(s.amount, t.currency)}</b></span>
      ))}
    </span>
  );
}

// Botón de acción de una fila: solo icono en escritorio; icono y texto en celular.
export const RowAction = ({ icon, label, tone = '', ...props }) => (
  <button type="button" className={`row-action ${tone}`} title={label} aria-label={label} {...props}>
    <Icon name={icon} /><span>{label}</span>
  </button>
);

export const Field = ({ label, children }) => <label className="field"><span>{label}</span>{children}</label>;

export const Bar = ({ value, max, level = '' }) => (
  <div className="bar" aria-hidden="true">
    <div className={level} style={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%` }} />
  </div>
);

export const formValues = (event) => {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
};
