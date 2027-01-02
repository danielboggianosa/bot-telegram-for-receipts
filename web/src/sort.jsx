import { useState } from 'react';
import { Icon } from './ui';

const empty = (v) => v === null || v === undefined || v === '';

// Compara números, textos o listas (p. ej. [moneda, monto]).
function compare(a, b) {
  if (Array.isArray(a)) return a.reduce((result, value, i) => result || compare(value, b[i]), 0);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'es', { numeric: true, sensitivity: 'base' });
}

// Los vacíos quedan al final en ambos sentidos.
export function sortRows(rows, value, direction) {
  return [...rows].sort((x, y) => {
    const a = value(x);
    const b = value(y);
    if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
    return direction * compare(a, b);
  });
}

// Orden de una tabla. `columns` es { clave: [título, valor(fila), clase] }.
// Cada clic pasa por: menor a mayor, mayor a menor y el orden original.
export function useSort() {
  const [sort, setSort] = useState(null);
  const toggle = (key) => setSort((s) => (s?.key !== key ? { key, direction: 1 } : s.direction === 1 ? { key, direction: -1 } : null));

  return {
    rows: (rows, columns) => (sort && columns[sort.key] ? sortRows(rows, columns[sort.key][1], sort.direction) : rows),
    heads: (columns) => Object.entries(columns).map(([key, [label, , className]]) => {
      const direction = sort?.key === key ? sort.direction : 0;
      return (
        <th key={key} className={className} aria-sort={direction === 1 ? 'ascending' : direction === -1 ? 'descending' : undefined}>
          <button type="button" className={`sort ${direction ? 'active' : ''}`} onClick={() => toggle(key)}>
            {label} <Icon name={direction === 1 ? 'sort-up' : direction === -1 ? 'sort-down' : 'sort'} />
          </button>
        </th>
      );
    }),
    // En el teléfono las tablas se ven como tarjetas, sin encabezados: se ordena con esta lista.
    select: (columns) => (
      <label className="sort-select">
        <span>Ordenar</span>
        <select value={sort ? `${sort.key}:${sort.direction}` : ''} onChange={(e) => {
          const [key, direction] = e.target.value.split(':');
          setSort(key ? { key, direction: Number(direction) } : null);
        }}>
          <option value="">Orden original</option>
          {Object.entries(columns).flatMap(([key, [label]]) => [
            <option key={`${key}:1`} value={`${key}:1`}>{label}: menor a mayor</option>,
            <option key={`${key}:-1`} value={`${key}:-1`}>{label}: mayor a menor</option>,
          ])}
        </select>
      </label>
    ),
  };
}
