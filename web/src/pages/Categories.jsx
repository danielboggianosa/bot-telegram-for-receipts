import { api, useData } from '../lib';
import { Field, Status, formValues, useAction } from '../ui';

export default function Categories() {
  const { data, error, reload } = useData(['/categories']);
  const [run, actionError] = useAction();
  if (!data) return <Status error={error} />;
  const [categories] = data;

  const change = (path, options) => run(async () => { await api(path, options); reload(); });
  const create = (event) => {
    const form = event.currentTarget;
    const body = formValues(event);
    run(async () => { await api('/categories', { method: 'POST', body }); form.reset(); reload(); });
  };
  const rename = (c) => {
    const name = window.prompt('Nuevo nombre', c.name)?.trim();
    if (name) change(`/categories/${c._id}`, { method: 'PATCH', body: { name } });
  };

  return (
    <>
      {actionError}
      <section className="card"><ul>{categories.map((c) => (
        <li key={c._id}><span>{c.name} <small className="muted">{c.kind === 'income' ? 'ingreso' : 'gasto'}</small></span>
          <span className="actions">
            <button className="link" onClick={() => rename(c)}>Renombrar</button>
            <button className="link danger" onClick={() => window.confirm(`¿Eliminar "${c.name}"?`) && change(`/categories/${c._id}`, { method: 'DELETE' })}>Eliminar</button>
          </span></li>
      ))}</ul></section>
      <form className="card grid" onSubmit={create}>
        <h2>Nueva categoría</h2>
        <Field label="Nombre"><input name="name" required maxLength="60" /></Field>
        <Field label="Tipo"><select name="kind"><option value="expense">Gasto</option><option value="income">Ingreso</option></select></Field>
        <div className="actions"><button>Crear</button></div>
      </form>
    </>
  );
}
