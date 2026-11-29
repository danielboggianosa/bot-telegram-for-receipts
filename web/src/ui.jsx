import { useState } from 'react';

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
