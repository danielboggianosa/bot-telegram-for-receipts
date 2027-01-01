import { useCallback, useEffect, useState } from 'react';

const TOKEN = 'panelToken';
export const getToken = () => localStorage.getItem(TOKEN) || '';
export const setToken = (value) => {
  clearCache();
  if (value) localStorage.setItem(TOKEN, value);
  else localStorage.removeItem(TOKEN);
};

// Última respuesta de cada consulta: al volver a una pantalla se muestra al instante y se actualiza por detrás.
// Cualquier cambio (y entrar o salir) la vacía. Vive en memoria: nada queda guardado en el equipo.
const cache = new Map();
let generation = 0;
export function clearCache() {
  generation += 1;
  cache.clear();
}

export async function apiBlob(path) {
  const response = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'No se pudo descargar el archivo');
  }
  return response.blob();
}

export async function apiUpload(path, file) {
  clearCache();
  const response = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/zip' },
    body: file,
  });
  clearCache();
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'No se pudo subir el archivo');
  return data;
}

// Sube un archivo grande directamente al almacenamiento con un enlace temporal.
export async function putFile(url, file) {
  let response;
  try {
    response = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/zip' }, body: file });
  } catch {
    throw new Error('No se pudo subir el archivo al almacenamiento. Revisa tu conexión y la configuración CORS del bucket.');
  }
  if (!response.ok) throw new Error(`El almacenamiento rechazó el archivo (${response.status})`);
}

export const count = (value) => value.toLocaleString('es-PE');

export async function api(path, { method = 'GET', body } = {}) {
  // Antes y después: una consulta que se cruce con el cambio no debe quedar guardada.
  if (method !== 'GET') clearCache();
  const response = await fetch(`/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (method !== 'GET') clearCache();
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
    const started = generation;
    Promise.all(key.split('|').map((p) => api(p).then((data) => {
      if (started === generation) cache.set(p, data);
      return data;
    })))
      .then((data) => active && setState({ key, data }))
      .catch((error) => active && setState({ key, error: error.message }));
    return () => { active = false; };
  }, [key, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const parts = key.split('|');
  const saved = parts.every((p) => cache.has(p)) ? { data: parts.map((p) => cache.get(p)) } : {};
  const current = state.key === key ? state : saved;
  return { data: current.data, error: current.error, reload };
}

export const money = (cents, currency) =>
  `${currency === 'USD' ? 'US$' : 'S/'} ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const toCents = (value) => Math.round(Number(value) * 100);
export const todayDate = () => new Intl.DateTimeFormat('en-CA').format(new Date());
const formatDate = (options) => (date) => new Intl.DateTimeFormat('es-PE', { ...options, timeZone: 'UTC' })
  .format(new Date(`${date}T00:00:00Z`));
export const dayMonth = formatDate({ day: 'numeric', month: 'short' });
export const shortDate = formatDate({ day: 'numeric', month: 'short', year: 'numeric' });
export const days = (count) => `${count} ${count === 1 ? 'día' : 'días'}`;
export const byId = (list) => new Map(list.map((item) => [item._id, item]));
