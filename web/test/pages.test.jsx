import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import App, { PAGE_NAMES } from '../src/App';
import { missing, sent } from './setup';

const slug = (name) => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, '-');

// Monta el panel y avisa si React no pudo dibujar algo (como el visor de comprobantes con decimales).
async function openPage(name) {
  window.location.hash = `/${slug(name)}`;
  const crashes = [];
  const errors = vi.spyOn(console, 'error').mockImplementation((...args) => crashes.push(args.map(String).join(' ')));
  const onError = (event) => { event.preventDefault(); crashes.push(event.error?.message || event.message); };
  window.addEventListener('error', onError);
  render(<StrictMode><App /></StrictMode>);
  const main = await screen.findByRole('main');
  await waitFor(() => expect(within(main).queryByText(/^Cargando/)).toBeNull());
  return { main, crashes, done: () => { errors.mockRestore(); window.removeEventListener('error', onError); } };
}

describe('pantallas del panel', () => {
  it.each(PAGE_NAMES)('%s se abre sin errores', async (name) => {
    const { main, crashes, done } = await openPage(name);
    done();
    expect(within(main).getByRole('heading', { level: 1, name })).toBeTruthy();
    expect(crashes).toEqual([]);
    expect(within(main).queryByRole('alert')?.textContent ?? null).toBeNull();
    expect([...missing]).toEqual([]);
  });

  it('el filtro «Fuera de presupuesto» deja solo los gastos extra y los resume por categoría', async () => {
    const { main, crashes, done } = await openPage('Movimientos');
    fireEvent.change(within(main).getByLabelText('Categoría'), { target: { value: 'outside' } });
    done();
    expect(main.textContent).toContain('1 movimientos');
    expect(within(main).queryByText('Tambo')).toBeNull();
    expect(main.textContent).toMatch(/Gastos que no entraron/);
    expect(main.querySelector('.outside-summary').textContent).toMatch(/S\/ 22\.00/);
    expect(crashes).toEqual([]);
  });

  it('Inicio parte del dinero en cuentas y muestra lo de hoy por presupuesto', async () => {
    const { main, crashes, done } = await openPage('Inicio');
    done();
    expect(main.textContent).toMatch(/Libre en tus cuentas\s*S\/ 900\.00/);
    // La deuda de tarjetas solo se resta al marcar la casilla.
    fireEvent.click(within(main).getByRole('checkbox', { name: /Restar deuda de tarjetas/ }));
    expect(main.textContent).toMatch(/Libre en tus cuentas\s*S\/ 600\.00/);
    expect(main.textContent).toMatch(/desde mañana S\/ 60\.00 por día/);
    expect(main.querySelector('.today-budgets').textContent).toMatch(/hoy S\/ 5\.00/);
    expect(crashes).toEqual([]);
  });

  it('un cobro se marca pagado con un gasto que ya estaba registrado', async () => {
    const { main, crashes, done } = await openPage('Inicio');
    fireEvent.click(within(main).getAllByRole('button', { name: 'Ya pagué' })[0]);
    const dialog = await screen.findByRole('dialog');
    const select = await within(dialog).findByLabelText('Gasto ya registrado').catch(() => null);
    const direct = within(dialog).queryByRole('button', { name: 'Es este' });
    if (direct) fireEvent.click(direct);
    else fireEvent.change(select, { target: { value: select.options[1].value } });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].method).toBe('PATCH');
    expect(sent[0].body).toHaveProperty('recurringId');
    done();
    expect(crashes).toEqual([]);
  });

  it('un préstamo permite aplazar el próximo pago', async () => {
    const { main, crashes, done } = await openPage('Cuentas');
    const card = within(main).getByRole('heading', { name: 'Préstamo de BCP' }).closest('article');
    fireEvent.click(within(card).getByRole('button', { name: /Fecha/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Próximo pago/), { target: { value: '2027-02-15' } });
    fireEvent.submit(within(dialog).getByLabelText(/Próximo pago/).form);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: '/loans/a4/schedule', body: { nextPayment: '2027-02-15', dueDay: 5 } });
    done();
    expect(crashes).toEqual([]);
  });

  it('un presupuesto y una cuenta abren su detalle con gráfico y movimientos', async () => {
    const budgetPage = await openPage('Presupuestos');
    fireEvent.click(within(budgetPage.main).getAllByRole('button', { name: /Ver movimientos de Comida/ })[0]);
    expect(await within(budgetPage.main).findByRole('heading', { name: /Movimientos \(1\)/ })).toBeTruthy();
    expect(within(budgetPage.main).getByRole('heading', { name: 'Gastos por día' })).toBeTruthy();
    budgetPage.done();
    cleanup();

    const { main, crashes, done } = await openPage('Cuentas');
    const card = within(main).getByRole('heading', { name: 'BCP Ahorros' }).closest('article');
    fireEvent.click(within(card).getByRole('button', { name: /Movimientos/ }));
    expect(await within(main).findByRole('heading', { name: 'Gasto por categoría' })).toBeTruthy();
    expect(within(main).getByRole('heading', { name: 'Gastos por día' })).toBeTruthy();
    // Las acciones de la cuenta siguen disponibles en su detalle.
    fireEvent.click(within(main).getByRole('button', { name: /Editar/ }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    done();
    expect([...budgetPage.crashes, ...crashes]).toEqual([]);
  });

  it('las flechas pasan al mes anterior y siguiente', async () => {
    const { crashes, done } = await openPage('Movimientos');
    const input = screen.getByLabelText('Mes');
    const start = input.value;
    fireEvent.click(screen.getByRole('button', { name: 'Mes anterior' }));
    await waitFor(() => expect(screen.getByLabelText('Mes').value).not.toBe(start));
    fireEvent.click(screen.getByRole('button', { name: 'Mes siguiente' }));
    await waitFor(() => expect(screen.getByLabelText('Mes').value).toBe(start));
    done();
    expect(crashes).toEqual([]);
  });

  it('el comprobante de un movimiento se ve con productos y totales', async () => {
    const { main, crashes, done } = await openPage('Movimientos');
    within(main).getAllByRole('button', { name: 'Comprobante' })[0].click();
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Productos');
    done();
    expect(within(dialog).getByText('Galletas Oreo', { exact: false })).toBeTruthy();
    expect(within(dialog).getAllByText('45.5').length).toBeGreaterThan(0);
    expect(dialog.textContent).not.toContain('numberDecimal');
    expect(crashes).toEqual([]);
  });

  it('una cuenta se puede editar: nombre, dígitos y medios de pago', async () => {
    const { main, crashes, done } = await openPage('Cuentas');
    within(main).getAllByRole('button', { name: /Editar/ })[0].click();
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText('Nombre');
    fireEvent.change(input, { target: { value: '  BCP Sueldo  ' } });
    fireEvent.change(within(dialog).getByLabelText('Últimos 4 dígitos (opcional)'), { target: { value: '4821' } });
    fireEvent.change(within(dialog).getByLabelText('Medios de pago, separados por comas'), { target: { value: 'yape, , plin ' } });
    fireEvent.submit(input.form);
    await waitFor(() => expect(sent).toHaveLength(1));
    done();
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: expect.stringMatching(/^\/accounts\/a\d$/), body: { name: 'BCP Sueldo', last4: '4821', paymentMethods: ['yape', 'plin'] } });
    expect(crashes).toEqual([]);
  });

  it('el gráfico de gastos por día cambia al elegir una categoría', async () => {
    const { main, crashes, done } = await openPage('Inicio');
    const chart = within(main).getByRole('heading', { name: 'Gastos por día' }).closest('section');
    const bars = () => within(chart).getAllByRole('listitem');
    const spent = () => bars().filter((b) => !/S\/ 0\.00$/.test(b.getAttribute('aria-label'))).length;
    const all = spent();
    expect(all).toBeGreaterThan(0);
    fireEvent.change(within(chart).getByRole('combobox', { name: 'Categoría del gráfico' }), { target: { value: 'c1' } });
    expect(within(chart).getByRole('list', { name: /en Transporte/ })).toBeTruthy();
    expect(spent()).toBeLessThanOrEqual(all);
    fireEvent.mouseEnter(bars().find((b) => !/S\/ 0\.00$/.test(b.getAttribute('aria-label'))));
    expect(within(chart).getByRole('status').textContent).toMatch(/S\/ 22\.00/);
    done();
    expect(crashes).toEqual([]);
  });

  it('el gráfico oculta los pagos recurrentes hasta que se desmarca la opción', async () => {
    const { main, crashes, done } = await openPage('Inicio');
    const chart = within(main).getByRole('heading', { name: 'Gastos por día' }).closest('section');
    const total = () => within(chart).getByText((_, el) => el?.classList?.contains('daily-summary')).querySelector('b').textContent;
    const toggle = within(chart).getByRole('checkbox', { name: /Sin pagos recurrentes/ });
    expect(toggle.checked).toBe(true);
    expect(total()).toBe('S/ 67.50');
    fireEvent.click(toggle);
    expect(total()).toBe('S/ 1,867.50');
    done();
    expect(crashes).toEqual([]);
  });

  it('un movimiento histórico se marca en Movimientos', async () => {
    const { main, crashes, done } = await openPage('Movimientos');
    expect(within(main).getByText('Compra antigua').closest('tr').textContent).toMatch(/Histórico/);
    done();
    expect(crashes).toEqual([]);
  });

  it('un estado de cuenta en PDF pide la contraseña y la envía en una cabecera', async () => {
    const { main, crashes, done } = await openPage('Estado de cuenta');
    fireEvent.change(within(main).getByLabelText('Cuenta'), { target: { value: 'a2' } });
    const pdf = new File(['%PDF-1.4'], 'estado.pdf', { type: 'application/pdf' });
    fireEvent.change(within(main).getByLabelText('Archivo'), { target: { files: [pdf] } });
    fireEvent.change(within(main).getByLabelText('Contraseña del PDF (si tiene)'), { target: { value: 'clave-de-prueba' } });
    within(main).getByRole('button', { name: /Revisar/ }).click();
    expect(await within(main).findByText(/Leído del PDF de iO/)).toBeTruthy();
    expect(within(main).getByText(/3 movimientos en USD/)).toBeTruthy();
    expect(within(main).queryByLabelText(/consumos vienen en positivo/)).toBeNull();
    const request = sent.find((r) => r.path === '/statements/preview');
    expect(request.headers['X-Pdf-Password']).toBe('clave-de-prueba');
    done();
    expect(crashes).toEqual([]);
  });

  it('una tarjeta en dólares que usa la línea en soles descuenta su deuda convertida', async () => {
    const { main, crashes, done } = await openPage('Cuentas');
    const card = within(main).getByRole('heading', { name: 'Visa Interbank' }).closest('article');
    // Línea S/ 1,600 − S/ 1,250 − $10 × 3.75 = S/ 312.50
    expect(card.textContent).toMatch(/S\/ 312\.50/);
    expect(card.textContent).toMatch(/Incluye US\$ 10\.00 de Visa Interbank USD ≈ S\/ 37\.50/);
    const usd = within(main).getByRole('heading', { name: 'Visa Interbank USD' }).closest('article');
    expect(usd.textContent).toMatch(/usa la línea de Visa Interbank/);
    expect(usd.querySelector('strong').textContent).toMatch(/S\/ 312\.50/);
    within(usd).getByRole('button', { name: /Línea/ }).click();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: /Usa la línea de otra tarjeta/ }).checked).toBe(true);
    fireEvent.submit(within(dialog).getByLabelText('Tarjeta principal').form);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: '/accounts/a3', body: { sharesLimitWith: 'a2' } });
    done();
    expect(crashes).toEqual([]);
  });

  it('los selectores de cuentas muestran la moneda', async () => {
    const { main, crashes, done } = await openPage('Movimientos');
    const options = within(main).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('Visa Interbank (PEN)');
    expect(options).toContain('Visa Interbank USD (USD)');
    done();
    expect(crashes).toEqual([]);
  });

  it('un gasto se divide entre varias personas en partes iguales y se puede editar', async () => {
    const { main, crashes, done } = await openPage('Movimientos');
    within(within(main).getByText('Tambo').closest('tr')).getByRole('button', { name: /Editar/ }).click();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Gasto compartido/ }));
    fireEvent.change(within(dialog).getByLabelText('Persona 1'), { target: { value: 'Ana' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Agregar persona/ }));
    fireEvent.change(within(dialog).getByLabelText('Persona 2'), { target: { value: 'Luis' } });
    // S/ 45.50 entre tres: 15.16 cada uno y tu parte se queda el centavo que sobra.
    expect(within(dialog).getByText(/Tu parte: S\/ 15\.18/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Cuánto te debe la persona 2'), { target: { value: '20' } });
    fireEvent.submit(within(dialog).getByLabelText('Persona 1').form);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.shares).toEqual([
      { with: 'Ana', amount: 1516, settledAt: null, settlementId: null },
      { with: 'Luis', amount: 2000, settledAt: null, settlementId: null },
    ]);
    done();
    expect(crashes).toEqual([]);
  });

  it('en Revisión, cada persona de un gasto compartido paga por separado', async () => {
    const { main, crashes, done } = await openPage('Revisión');
    const luis = within(main).getByText('Luis').closest('li');
    expect(luis.textContent).toMatch(/entre 3/);
    fireEvent.click(within(luis).getByRole('button', { name: /Me pagó/ }));
    fireEvent.change(within(luis).getByRole('combobox'), { target: { value: 'a1' } });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: '/transactions/t7/settle', body: { accountId: 'a1', person: 1 } });
    done();
    expect(crashes).toEqual([]);
  });

  it('un préstamo muestra lo que debes y registra un pago con intereses', async () => {
    const { main, crashes, done } = await openPage('Cuentas');
    const card = within(main).getByRole('heading', { name: 'Préstamo de BCP' }).closest('article');
    expect(card.textContent).toMatch(/Debes\s*S\/ 2,500\.00/);
    expect(card.textContent).toMatch(/Faltan 10 cuotas de S\/ 270\.00/);
    fireEvent.click(within(card).getByRole('button', { name: /Pagar/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Intereses'), { target: { value: '20' } });
    fireEvent.submit(within(dialog).getByLabelText('Monto del pago').form);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/loans/a4/payments', body: { amount: 27000, interest: 2000, accountId: 'a1' } });
    done();
    expect(crashes).toEqual([]);
  });

  it('se crea un préstamo que te hicieron, con la cuenta donde entró el dinero', async () => {
    const { main, crashes, done } = await openPage('Cuentas');
    fireEvent.click(within(main).getByRole('button', { name: /Nuevo préstamo/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('¿Quién te prestó?'), { target: { value: 'BCP' } });
    fireEvent.change(within(dialog).getByLabelText('Monto del préstamo'), { target: { value: '3000' } });
    fireEvent.change(within(dialog).getByLabelText('¿En qué cuenta entró el dinero?'), { target: { value: 'a1' } });
    fireEvent.submit(within(dialog).getByLabelText('¿Quién te prestó?').form);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ path: '/loans', body: { direction: 'borrowed', with: 'BCP', principal: 300000, accountId: 'a1', currency: 'PEN' } });
    done();
    expect(crashes).toEqual([]);
  });
});
