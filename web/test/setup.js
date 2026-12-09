import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { routes } from './fixtures';

// Las rutas que la pantalla pidió y no tienen datos de ejemplo: la prueba falla para que se agreguen.
export const missing = new Set();
// Lo que la pantalla envió a la API (cambios), para revisarlo en las pruebas.
export const sent = [];

// jsdom no implementa <dialog>.
HTMLDialogElement.prototype.showModal ??= function showModal() { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function close() { this.removeAttribute('open'); };

beforeEach(() => {
  missing.clear();
  sent.length = 0;
  localStorage.setItem('panelToken', 'prueba');
  sessionStorage.clear();
  window.scrollTo = () => {};
  URL.createObjectURL ??= () => 'blob:prueba';
  URL.revokeObjectURL ??= () => {};
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const url = new URL(String(input), 'http://panel.test');
    const path = url.pathname.replace(/^\/api/, '');
    if (init.method && init.method !== 'GET') {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body ?? null;
      sent.push({ method: init.method, path, body, headers: init.headers || {} });
      // Algunas respuestas de envío tienen datos de ejemplo (p. ej. la vista previa de un estado de cuenta).
      const reply = routes[`${init.method} ${path}`];
      return new Response(JSON.stringify(reply ? reply(url.searchParams) : {}), { status: 200 });
    }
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
