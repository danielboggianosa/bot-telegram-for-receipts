import { money } from '../lib';
import { Bar, Stat } from '../ui';

// Totales de una moneda. `expense` es todo el gasto del mes o periodo, tenga o no presupuesto.
// En un periodo de sueldo, `income` son sus ingresos.
export default function BudgetTotals({ currency, budgets, expense, label, income, mixed = false, scope = 'mes' }) {
  const sum = (field) => budgets.reduce((total, b) => total + b[field], 0);
  const limit = sum('limit');
  const spent = sum('spent');
  const outside = mixed ? 0 : Math.max(0, expense - spent);
  // Igual que en Inicio: lo gastado sin presupuesto también descuenta.
  const remaining = limit - spent - outside;
  // Se redondea hacia abajo para no mostrar 100 % mientras quede presupuesto.
  const percent = limit > 0 ? Math.floor((spent / limit) * 100) : 0;
  const level = spent > limit ? 'exceeded' : spent >= limit * 0.8 ? 'warning' : 'ok';
  const show = (cents) => money(cents, currency);
  const free = income === undefined ? null : income - limit;

  return (
    <section aria-label={`Totales de ${label} en ${currency}`}>
      <div className="tiles">
        {free !== null && (
          <Stat tone={income > 0 && free < 0 ? 'danger' : 'success'} icon="sack-dollar" label={`Ingresos del periodo · ${currency}`} value={show(income)}>
            <small>{income === 0 ? 'Aún no registras ingresos en este periodo'
              : free >= 0 ? `Sin asignar: ${show(free)}` : `Faltan ${show(-free)} para cubrir lo proyectado`}</small>
          </Stat>
        )}
        <Stat tone="primary" icon="bullseye" label={`Total proyectado · ${currency}`} value={show(limit)}>
          <small>Presupuestos {show(sum('base'))} + recurrentes {show(sum('recurring'))}</small>
        </Stat>
        <Stat tone={level === 'ok' ? 'info' : 'warning'} icon="receipt" label={`Total gastado · ${currency}`} value={show(spent)}>
          <small>{percent}% de lo proyectado</small>
        </Stat>
        <Stat tone={remaining < 0 ? 'danger' : 'success'} icon={remaining < 0 ? 'triangle-exclamation' : 'piggy-bank'}
          label={`${remaining < 0 ? 'Excedido' : 'Disponible'} · ${currency}`} value={show(Math.abs(remaining))}>
          <small>{remaining < 0 ? 'Sobre el total proyectado' : 'Por gastar del total proyectado'}{outside > 0 && `, contando ${show(outside)} sin presupuesto`}</small>
        </Stat>
      </div>
      <div className="card">
        <div className="row total">
          <div><b>Gastado frente a proyectado ({currency})</b><span>{show(spent)} de {show(limit)}</span></div>
          <Bar value={spent} max={limit} level={level} />
        </div>
        {mixed && <p className="muted outside">Los totales suman el ciclo de cada presupuesto, que no coincide con el mes calendario.</p>}
        {outside > 0 && (
          <p className="muted outside">Además gastaste <b>{show(outside)}</b> fuera de lo proyectado. Gasto total del {scope}: <b>{show(expense)}</b>.</p>
        )}
      </div>
    </section>
  );
}
