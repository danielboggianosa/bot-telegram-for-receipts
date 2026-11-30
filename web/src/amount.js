// Calculadora para los campos de monto: + - * / sin usar eval.
// Las comas solo valen como separador de miles, para no leer "3,50" como 350.
const NUMBER = String.raw`(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)`;
const EXPRESSION = new RegExp(`^${NUMBER}(?:[+\\-*/]${NUMBER})*$`);
const TOKENS = new RegExp(`${NUMBER}|[+\\-*/]`, 'g');

const normalize = (text) => String(text ?? '').replace(/\s+/g, '').replace(/[x×]/gi, '*').replace(/÷/g, '/').replace(/−/g, '-');

export const isOperation = (text) => /[+\-*/]/.test(normalize(text));

// Devuelve el resultado en céntimos, o null si la expresión no es válida.
export function amountToCents(text) {
  const expression = normalize(text);
  if (expression.length > 200 || !EXPRESSION.test(expression)) return null;
  const tokens = expression.match(TOKENS);
  const value = (token) => Number(token.replace(/,/g, ''));

  // Primero multiplicaciones y divisiones; cada término se suma o resta al final.
  const terms = [value(tokens[0])];
  for (let i = 1; i < tokens.length; i += 2) {
    const operator = tokens[i];
    const next = value(tokens[i + 1]);
    if (operator === '+') terms.push(next);
    else if (operator === '-') terms.push(-next);
    else if (operator === '*') terms[terms.length - 1] *= next;
    else terms[terms.length - 1] /= next;
  }
  const total = terms.reduce((sum, term) => sum + term, 0);
  const cents = Math.round((total + Math.sign(total) * Number.EPSILON) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}
