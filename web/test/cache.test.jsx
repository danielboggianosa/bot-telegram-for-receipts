import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api, useData } from '../src/lib';

describe('caché de consultas', () => {
  it('muestra lo guardado al instante y lo olvida al cambiar algo', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ n: ++n }) })));
    const first = renderHook(() => useData(['/x']));
    await waitFor(() => expect(first.result.current.data).toEqual([{ n: 1 }]));
    first.unmount();

    const again = renderHook(() => useData(['/x']));
    expect(again.result.current.data).toEqual([{ n: 1 }]);
    await waitFor(() => expect(again.result.current.data).toEqual([{ n: 2 }]));
    again.unmount();

    await api('/x', { method: 'POST', body: {} });
    const after = renderHook(() => useData(['/x']));
    expect(after.result.current.data).toBeUndefined();
    after.unmount();
    vi.unstubAllGlobals();
  });
});
