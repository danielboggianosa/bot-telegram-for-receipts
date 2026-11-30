import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, dayMonth, getToken, setToken, shortDate, todayDate, useData } from './lib';
import { usePage, useTabState } from './navigation';
import { ActionSlot, Icon, Status, formValues, useAction } from './ui';
import Summary from './pages/Summary';
import Transactions from './pages/Transactions';
import Accounts from './pages/Accounts';
import Budgets from './pages/Budgets';
import Categories from './pages/Categories';
import Usage from './pages/Usage';
import Recurring from './pages/Recurring';
import Data from './pages/Data';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/600.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import '@fortawesome/fontawesome-free/css/fontawesome.min.css';
import '@fortawesome/fontawesome-free/css/solid.min.css';
import './styles.css';

const PAGES = {
  // `periods`: con periodo por sueldo se elige un periodo; «optional» permite además ver por mes calendario.
  Resumen: { Component: Summary, icon: 'gauge-high', filters: ['month', 'currency'], periods: 'optional' },
  Movimientos: { Component: Transactions, icon: 'right-left', filters: ['month'] },
  Presupuestos: { Component: Budgets, icon: 'chart-pie', filters: ['month'], periods: 'only' },
  Recurrentes: { Component: Recurring, icon: 'rotate', filters: ['month'], periods: 'optional' },
  Cuentas: { Component: Accounts, icon: 'wallet', filters: ['month'] },
  Categorías: { Component: Categories, icon: 'tags', filters: [] },
  Tokens: { Component: Usage, icon: 'microchip', filters: ['month'], headerOnMobile: true },
  // En celular se abre desde el encabezado para no saturar la barra inferior.
  Datos: { Component: Data, icon: 'database', filters: [], headerOnMobile: true },
};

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
      </form>
    </div>
  );
}

function App() {
  const [logged, setLogged] = useState(Boolean(getToken()));
  if (!logged) return <Login onLogin={() => setLogged(true)} />;
  return <Panel onLogout={() => { setToken(''); setLogged(false); }} />;
}

function Panel({ onLogout }) {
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
  return (
    <div className="shell">
      <aside className="sidebar">
        <Brand />
        <nav aria-label="Secciones">
          {Object.entries(PAGES).map(([name, { icon, headerOnMobile }]) => (
            <button key={name} className={`${name === page ? 'active' : ''} ${headerOnMobile ? 'desktop-only' : ''}`} aria-current={name === page ? 'page' : undefined}
              onClick={() => goTo(name)}><Icon name={icon} /><span>{name}</span></button>
          ))}
        </nav>
      </aside>
      <div className="content">
        <header className="topbar">
          <span className="app-title" aria-hidden="true">{page}</span>
          <div className="filters">
            {usesPeriods && (
              <select className="period-select" aria-label="Periodo" value={!period ? 'calendar' : period.open ? 'current' : period.id}
                onChange={(e) => setView(e.target.value)}>
                {[...periods].reverse().map((p) => (
                  <option key={p.id} value={p.open ? 'current' : p.id}>{p.open ? 'Actual: ' : ''}{dayMonth(p.start)} – {shortDate(p.end)}</option>
                ))}
                {periodMode === 'optional' && <option value="calendar">Por mes calendario</option>}
              </select>
            )}
            {filters.includes('month') && !period && (
              <input type="month" aria-label="Mes" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            )}
            {filters.includes('currency') && (
              <select aria-label="Moneda del resumen" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option>PEN</option><option>USD</option>
              </select>
            )}
          </div>
          <div className="page-action" ref={setActionSlot} />
          <button className="link to-data" aria-label="Exportar datos" onClick={() => goTo('Datos')}>
            <Icon name="database" />
          </button>
          <button className="link logout" aria-label="Salir" onClick={onLogout}>
            <Icon name="right-from-bracket" /> <span>Salir</span>
          </button>
        </header>
        <main>
          <h1>{page}</h1>
          <ActionSlot.Provider value={actionSlot}>
            {periodMode && !periodData ? <Status error={periodError} /> : (
              <Component month={month} currency={currency} goTo={goTo} period={period}
                reloadPeriods={reloadPeriods} showCurrent={() => setView('current')} />
            )}
          </ActionSlot.Provider>
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
