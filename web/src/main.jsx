import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, getToken, setToken, todayDate } from './lib';
import { usePage, useTabState } from './navigation';
import { ActionSlot, Icon, formValues, useAction } from './ui';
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
  Resumen: { Component: Summary, icon: 'gauge-high', filters: ['month', 'currency'] },
  Movimientos: { Component: Transactions, icon: 'right-left', filters: ['month'] },
  Presupuestos: { Component: Budgets, icon: 'chart-pie', filters: ['month'] },
  Recurrentes: { Component: Recurring, icon: 'rotate', filters: ['month'] },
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
  const [page, goTo] = usePage(Object.keys(PAGES));
  const [month, setMonth] = useTabState('month', todayDate().slice(0, 7), (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v));
  const [currency, setCurrency] = useTabState('currency', 'PEN', (v) => v === 'PEN' || v === 'USD');
  const [actionSlot, setActionSlot] = useState(null);
  if (!logged) return <Login onLogin={() => setLogged(true)} />;

  const { Component, filters } = PAGES[page];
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
            {filters.includes('month') && (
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
          <button className="link logout" aria-label="Salir" onClick={() => { setToken(''); setLogged(false); }}>
            <Icon name="right-from-bracket" /> <span>Salir</span>
          </button>
        </header>
        <main>
          <h1>{page}</h1>
          <ActionSlot.Provider value={actionSlot}>
            <Component month={month} currency={currency} goTo={goTo} />
          </ActionSlot.Provider>
        </main>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
