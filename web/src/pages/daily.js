// Gasto de cada día entre dos fechas, por categoría, a partir de una lista de movimientos.
export function byDay(movements, { start, end }) {
  const days = new Map();
  for (let time = Date.parse(`${start}T00:00:00Z`); time <= Date.parse(`${end}T00:00:00Z`); time += 86_400_000) {
    const date = new Date(time).toISOString().slice(0, 10);
    days.set(date, { date, total: 0, categories: {}, recurring: 0, recurringCategories: {} });
  }
  for (const t of movements) {
    const day = days.get(t.date);
    if (!day) continue;
    for (const part of t.splits?.length ? t.splits : [t]) {
      const id = part.categoryId || 'none';
      day.total += part.amount;
      day.categories[id] = (day.categories[id] || 0) + part.amount;
      if (t.recurringId) {
        day.recurring += part.amount;
        day.recurringCategories[id] = (day.recurringCategories[id] || 0) + part.amount;
      }
    }
  }
  return [...days.values()];
}
