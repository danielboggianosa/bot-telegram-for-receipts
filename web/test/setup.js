import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { routes } from './fixtures';

// Las rutas que la pantalla pidió y no tienen datos de ejemplo: la prueba falla para que se agreguen.
export const missing = new Set();

// jsdom no implementa <dialog>.
HTMLDialogElement.prototype.showModal ??= function showModal() { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function close() { this.removeAttribute('open'); };

beforeEach(() => {
  missing.clear();
  localStorage.setItem('panelToken', 'prueba');
  sessionStorage.clear();
  window.scrollTo = () => {};
  URL.createObjectURL ??= () => 'blob:prueba';
  URL.revokeObjectURL ??= () => {};
  vi.stubGlobal('fetch', async (input) => {
    const url = new URL(String(input), 'http://panel.test');
    const path = url.pathname.replace(/^\/api/, '');
    const handler = routes[path];
    if (!handler) {
      missing.add(path);
      return new Response(JSON.stringify({ error: `Sin datos de ejemplo para ${path}` }), { status: 404 });
    }
    return new Response(JSON.stringify(handler(url.searchParams)), { status: 200 });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
