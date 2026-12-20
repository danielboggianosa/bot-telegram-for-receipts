import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import BudgetTotals from '../src/pages/BudgetTotals';

it('el disponible descuenta lo gastado sin presupuesto', () => {
  const { container } = render(<BudgetTotals currency="PEN" label="prueba" expense={70000}
    budgets={[{ limit: 100000, spent: 50000, base: 100000, recurring: 0 }]} />);
  expect(container.textContent).toMatch(/Disponible · PEN\s*S\/ 300\.00/);
});
