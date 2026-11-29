import { useCallback, useEffect, useState } from 'react';

const TOKEN = 'panelToken';
export const getToken = () => localStorage.getItem(TOKEN) || '';
export const setToken = (value) => (value ? localStorage.setItem(TOKEN, value) : localStorage.removeItem(TOKEN));

export async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Error de conexión'), { status: response.status });
  return data;
}

// Carga varias rutas a la vez. Solo devuelve datos que correspondan a las rutas actuales.
export function useData(paths) {
  const [state, setState] = useState({});
  const [version, setVersion] = useState(0);
  const key = paths.join('|');
  useEffect(() => {
    let active = true;
    Promise.all(key.split('|').map((p) => api(p)))
      .then((data) => active && setState({ key, data }))
      .catch((error) => active && setState({ key, error: error.message }));
    return () => { active = false; };
  }, [key, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const current = state.key === key ? state : {};
  return { data: current.data, error: current.error, reload };
}

export const money = (cents, currency) =>
  `${currency === 'USD' ? 'US$' : 'S/'} ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const toCents = (value) => Math.round(Number(value) * 100);
export const todayDate = () => new Intl.DateTimeFormat('en-CA').format(new Date());
export const byId = (list) => new Map(list.map((item) => [item._id, item]));
