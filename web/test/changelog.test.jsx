import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CHANGELOG, LATEST } from '../src/changelog';
import { Version } from '../src/Novedades';

// Las pruebas del panel corren desde web/.
const rootVersion = JSON.parse(readFileSync(resolve(process.cwd(), '../package.json'), 'utf8')).version;
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

describe('novedades', () => {
  it('la versión del package.json raíz es la de la novedad más reciente', () => {
    expect(rootVersion).toBe(LATEST);
  });

  it('las versiones van de la más nueva a la más antigua, sin repetirse y con fecha', () => {
    for (let i = 1; i < CHANGELOG.length; i += 1) expect(newer(CHANGELOG[i - 1].version, CHANGELOG[i].version)).toBeGreaterThan(0);
    for (const entry of CHANGELOG) {
      expect(entry.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.items.length).toBeGreaterThan(0);
    }
  });

  it('avisa una sola vez que hay novedades y las muestra al tocar la versión', async () => {
    localStorage.removeItem('seenVersion');
    const { unmount } = render(<Version />);
    const button = screen.getByRole('button', { name: /hay novedades sin ver/ });
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(`Versión ${LATEST}`, { exact: false })).toBeTruthy();
    expect(localStorage.getItem('seenVersion')).toBe(LATEST);
    unmount();
    render(<Version />);
    expect(screen.queryByRole('button', { name: /hay novedades sin ver/ })).toBeNull();
  });
});
