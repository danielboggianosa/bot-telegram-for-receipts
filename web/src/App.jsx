import { useEffect, useState } from 'react';
import { api, dayMonth, getToken, setToken, shortDate, todayDate, useData } from './lib';
import { usePage, useTabState } from './navigation';
import { ActionSlot, Icon, Status, formValues, useAction } from './ui';
import { Version } from './Novedades';
import Summary from './pages/Summary';
import Home from './pages/Home';
import Review from './pages/Review';
import Transactions from './pages/Transactions';
import Accounts from './pages/Accounts';
import Budgets from './pages/Budgets';
import Categories from './pages/Categories';
import Usage from './pages/Usage';
import Recurring from './pages/Recurring';
import Data from './pages/Data';
import Goals from './pages/Goals';
import Wealth from './pages/Wealth';
import Insights from './pages/Insights';
import Statements from './pages/Statements';

// `headerOnMobile`: en celular se abre desde el menú «Más» para no saturar la barra inferior.
const PAGES = {
  Inicio: { Component: Home, icon: 'house', filters: ['currency'] },
  Movimientos: { Component: Transactions, icon: 'right-left', filters: ['month'] },
  Revisión: { Component: Review, icon: 'inbox', filters: [] },
  // `periods`: con periodo por sueldo se elige un periodo; «optional» permite además ver por mes calendario.
  Presupuestos: { Component: Budgets, icon: 'chart-pie', filters: ['month'], periods: 'only' },
  Recurrentes: { Component: Recurring, icon: 'rotate', filters: ['month'], periods: 'optional' },
  Metas: { Component: Goals, icon: 'piggy-bank', filters: [], headerOnMobile: true },
  Patrimonio: { Component: Wealth, icon: 'scale-balanced', filters: ['currency'], headerOnMobile: true },
  Comparativas: { Component: Insights, icon: 'chart-column', filters: ['currency'], headerOnMobile: true },
  'Estado de cuenta': { Component: Statements, icon: 'file-import', filters: [], headerOnMobile: true },
  Resumen: { Component: Summary, icon: 'gauge-high', filters: ['month', 'currency'], periods: 'optional', headerOnMobile: true },
  Cuentas: { Component: Accounts, icon: 'wallet', filters: ['month'], headerOnMobile: true },
  Categorías: { Component: Categories, icon: 'tags', filters: [], headerOnMobile: true },
  Tokens: { Component: Usage, icon: 'microchip', filters: ['month'], headerOnMobile: true },
  Datos: { Component: Data, icon: 'database', filters: [], headerOnMobile: true },
};

export const PAGE_NAMES = Object.keys(PAGES);


const shiftMonth = (month, by) => {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
};

// Botones para pasar al periodo o mes anterior y siguiente sin abrir el selector.
function Stepper({ what, onPrevious, onNext, children }) {
  return (
    <div className="stepper">
      <button type="button" className="link" aria-label={`${what} anterior`} title={`${what} anterior`} disabled={!onPrevious} onClick={onPrevious}><Icon name="chevron-left" /></button>
      {children}
      <button type="button" className="link" aria-label={`${what} siguiente`} title={`${what} siguiente`} disabled={!onNext} onClick={onNext}><Icon name="chevron-right" /></button>
    </div>
  );
}

const Brand = () => (
  <div className="brand"><span className="brand-icon"><Icon name="coins" /></span><span>Mis finanzas</span></div>
);

function Login({ onLogin }) {
  const [run, error] = useAction();
  const submit = (event) => {
    const { token } = formValues(event);
    setToken(token);
    run(async () => {
      try {
        await api('/categories');
        onLogin();
      } catch (e) {
        setToken('');
        throw e;
      }
    });
  };
  return (
    <div className="login-screen">
      <form className="card login" onSubmit={submit}>
        <div className="login-icon"><Icon name="coins" /></div>
        <h1>Mis finanzas</h1>
        <label className="field"><span>Clave del panel</span>
          <input name="token" type="password" required autoFocus />
        </label>
        <button>Entrar</button>
        {error}
        <Version interactive={false} />
      </form>
    </div>
  );
}

export default function App() {
  const [logged, setLogged] = useState(Boolean(getToken()));
  if (!logged) return <Login onLogin={() => setLogged(true)} />;
  return <Panel onLogout={() => { setToken(''); setLogged(false); }} />;
}


// Botón «Instalar» cuando el navegador ofrece instalar el panel como app.
function useInstall() {
  const [prompt, setPrompt] = useState(null);
  useEffect(() => {
    const keep = (event) => { event.preventDefault(); setPrompt(event); };
    const done = () => setPrompt(null);
    window.addEventListener('beforeinstallprompt', keep);
    window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('beforeinstallprompt', keep); window.removeEventListener('appinstalled', done); };
  }, []);
  return prompt && (async () => { await prompt.prompt(); setPrompt(null); });
}

// En celular, las secciones que no caben en la barra inferior.
function MoreMenu({ page, goTo, onLogout, install }) {
  const [open, setOpen] = useState(false);
  const extra = Object.entries(PAGES).filter(([, p]) => p.headerOnMobile);
  const pick = (action) => { setOpen(false); action(); };
  return (
    <div className="more">
      <button type="button" className="link more-toggle" aria-label="Más secciones" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="ellipsis-vertical" />
      </button>
      {open && (
        <>
          <div className="more-backdrop" onClick={() => setOpen(false)} />
          <nav className="more-menu" aria-label="Más secciones">
            {extra.map(([name, { icon }]) => (
              <button key={name} type="button" className={name === page ? 'active' : ''} onClick={() => pick(() => goTo(name))}><Icon name={icon} /> {name}</button>
            ))}
            {install && <button type="button" onClick={() => pick(install)}><Icon name="download" /> Instalar app</button>}
            <button type="button" onClick={() => pick(onLogout)}><Icon name="right-from-bracket" /> Salir</button>
            <Version />
          </nav>
        </>
      )}
    </div>
  );
}

function Panel({ onLogout }) {
  const install = useInstall();
  const [page, goTo] = usePage(Object.keys(PAGES));
  const [month, setMonth] = useTabState('month', todayDate().slice(0, 7), (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v));
  const [currency, setCurrency] = useTabState('currency', 'PEN', (v) => v === 'PEN' || v === 'USD');
  const [actionSlot, setActionSlot] = useState(null);
  // 'current' sigue al periodo abierto aunque se registre un pago nuevo.
  const [view, setView] = useTabState('period', 'current', (v) => /^(current|calendar|[a-f0-9]{24})$/.test(v));
  const { data: periodData, error: periodError, reload: reloadPeriods } = useData(['/periods']);

  const { Component, filters, periods: periodMode } = PAGES[page];
  const periods = periodData?.[0] || [];
  const usesPeriods = Boolean(periodMode) && periods.length > 0;
  const period = !usesPeriods || (view === 'calendar' && periodMode === 'optional') ? null
    : periods.find((p) => p.id === view) || periods.at(-1);
  const index = period ? periods.findIndex((p) => p.id === period.id) : -1;
  const goPeriod = (i) => periods[i] && (() => setView(periods[i].open ? 'current' : periods[i].id));
  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand />
        <nav aria-label="Secciones">
          {Object.entries(PAGES).map(([name, { icon, headerOnMobile }]) => (
            <button key={name} className={`${name === page ? 'active' : ''} ${headerOnMobile ? 'desktop-only' : ''}`} aria-current={name === page ? 'page' : undefined}
              onClick={() => goTo(name)}><Icon name={icon} /><span>{name}</span></button>
          ))}
          <Version className="desktop-only" />
        </nav>
      </aside>
      <div className="content">
        <header className="topbar">
          <span className="app-title" aria-hidden="true">{page}</span>
          <div className="filters">
            {usesPeriods && (
              <Stepper what="Periodo" onPrevious={goPeriod(index - 1)} onNext={index >= 0 ? goPeriod(index + 1) : null}>
                <select className="period-select" aria-label="Periodo" value={!period ? 'calendar' : period.open ? 'current' : period.id}
                  onChange={(e) => setView(e.target.value)}>
                  {[...periods].reverse().map((p) => (
                    <option key={p.id} value={p.open ? 'current' : p.id}>{p.open ? 'Actual: ' : ''}{dayMonth(p.start)} – {shortDate(p.end)}</option>
                  ))}
                  {periodMode === 'optional' && <option value="calendar">Por mes calendario</option>}
                </select>
              </Stepper>
            )}
            {filters.includes('month') && !period && (
              <Stepper what="Mes" onPrevious={() => setMonth(shiftMonth(month, -1))} onNext={() => setMonth(shiftMonth(month, 1))}>
                <input type="month" aria-label="Mes" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
              </Stepper>
            )}
            {filters.includes('currency') && (
              <select aria-label="Moneda del resumen" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option>PEN</option><option>USD</option>
              </select>
            )}
          </div>
          <div className="page-action" ref={setActionSlot} />
          {install && <button className="link install desktop-only" onClick={install}><Icon name="download" /> <span>Instalar</span></button>}
          <MoreMenu page={page} goTo={goTo} onLogout={onLogout} install={install} />
          <button className="link logout" aria-label="Salir" onClick={onLogout}>
            <Icon name="right-from-bracket" /> <span>Salir</span>
          </button>
        </header>
        <main>
          <h1>{page}</h1>
          <ActionSlot.Provider value={actionSlot}>
            {periodMode && !periodData ? <Status error={periodError} /> : (
              <Component month={month} currency={currency} goTo={goTo} period={period}
                reloadPeriods={reloadPeriods} currentPeriod={periods.find((p) => p.open) || null} showCurrent={() => setView('current')} />
            )}
          </ActionSlot.Provider>
        </main>
      </div>
    </div>
  );
}
