import { useEffect, useRef } from 'react';
import { amountToCents, isOperation } from './amount';
import { money } from './lib';

// Campo de monto que acepta operaciones como 3+4+5. Al salir del campo deja el resultado.
export default function AmountInput({ label, value, onChange, currency, required = true, placeholder }) {
  const input = useRef(null);
  const cents = amountToCents(value);
  const valid = cents !== null && cents > 0;
  const problem = value && !valid
    ? (cents === null ? 'Revisa la operación. Usa punto para los decimales.' : 'El resultado debe ser mayor que cero.')
    : '';

  // Impide guardar mientras la operación no sea válida.
  useEffect(() => input.current.setCustomValidity(problem), [problem]);

  const collapse = () => {
    if (valid && isOperation(value)) onChange((cents / 100).toFixed(2));
  };
  const addPlus = () => {
    if (value && !/[+\-*/x×÷]\s*$/i.test(value)) onChange(`${value}+`);
    input.current.focus();
  };

  return (
    <span className="amount">
      <span className="amount-box">
        <input ref={input} aria-label={label} type="text" inputMode="decimal" autoComplete="off" required={required}
          placeholder={placeholder || 'Ej. 3+4+5'} value={value} onChange={(e) => onChange(e.target.value)} onBlur={collapse}
          onKeyDown={(e) => {
            // Enter con una operación primero muestra el resultado; otro Enter guarda.
            if (e.key === 'Enter' && valid && isOperation(value)) {
              e.preventDefault();
              collapse();
            }
          }} />
        {/* preventDefault evita que el campo pierda el foco y se calcule antes de tiempo. */}
        <button type="button" className="plus" aria-label={`Sumar otro valor a ${label}`}
          onMouseDown={(e) => e.preventDefault()} onClick={addPlus}>+</button>
      </span>
      <span className={`amount-hint ${problem ? 'error' : ''}`} aria-live="polite">
        {problem || (valid && isOperation(value) ? `= ${money(cents, currency)}` : '')}
      </span>
    </span>
  );
}
