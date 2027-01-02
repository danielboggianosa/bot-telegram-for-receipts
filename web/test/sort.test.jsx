import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { useSort } from '../src/sort';

afterEach(cleanup);

const rows = [{ name: 'b', amount: 200 }, { name: 'sin monto', amount: null }, { name: 'a', amount: 1000 }, { name: 'c', amount: 30 }];
const columns = { name: ['Nombre', (r) => r.name], amount: ['Monto', (r) => r.amount] };

function Table() {
  const sort = useSort();
  return (
    <table>
      <thead><tr>{sort.heads(columns)}</tr></thead>
      <tbody>{sort.rows(rows, columns).map((r) => <tr key={r.name}><td>{r.name}</td></tr>)}</tbody>
    </table>
  );
}

const order = () => screen.getAllByRole('cell').map((c) => c.textContent);

test('ordena de menor a mayor, de mayor a menor y vuelve al orden original; los vacíos van al final', () => {
  render(<Table />);
  const amount = screen.getByRole('button', { name: 'Monto' });
  fireEvent.click(amount);
  expect(order()).toEqual(['c', 'b', 'a', 'sin monto']);
  fireEvent.click(amount);
  expect(order()).toEqual(['a', 'b', 'c', 'sin monto']);
  fireEvent.click(amount);
  expect(order()).toEqual(['b', 'sin monto', 'a', 'c']);
  fireEvent.click(screen.getByRole('button', { name: 'Nombre' }));
  expect(order()).toEqual(['a', 'b', 'c', 'sin monto']);
});
