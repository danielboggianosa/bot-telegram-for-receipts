import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, getToken, setToken, todayDate } from './lib';
import { formValues, useAction } from './ui';
import Summary from './pages/Summary';
import Transactions from './pages/Transactions';
import Accounts from './pages/Accounts';
import Budgets from './pages/Budgets';
import Categories from './pages/Categories';
import './styles.css';

const PAGES = {
  Resumen: Summary,
  Movimientos: Transactions,
  Presupuestos: Budgets,
  Cuentas: Accounts,
  Categorías: Categories,
};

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
    <form className="card login" onSubmit={submit}>
      <h1>Mis finanzas</h1>
      <label className="field"><span>Clave del panel</span>
        <input name="token" type="password" required autoFocus />
      </label>
      <button>Entrar</button>
      {error}
    </form>
  );
}

function App() {
  const [logged, setLogged] = useState(Boolean(getToken()));
  const [page, setPage] = useState('Resumen');
  const [month, setMonth] = useState(todayDate().slice(0, 7));
  const [currency, setCurrency] = useState('PEN');
  if (!logged) return <Login onLogin={() => setLogged(true)} />;

  const Page = PAGES[page];
  return (
    <>
      <header>
        <h1>Mis finanzas</h1>
        <nav>
          {Object.keys(PAGES).map((name) => (
            <button key={name} className={name === page ? 'active' : ''} onClick={() => setPage(name)}>{name}</button>
          ))}
        </nav>
        <div className="filters">
          <input type="month" aria-label="Mes" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <select aria-label="Moneda del resumen" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option>PEN</option><option>USD</option>
          </select>
          <button className="link" onClick={() => { setToken(''); setLogged(false); }}>Salir</button>
        </div>
      </header>
      <main><Page month={month} currency={currency} /></main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
