import { useCallback, useEffect, useState } from 'react';

// "Categorías" -> "categorias": la sección va en la dirección (#/categorias).
const slug = (name) => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, '-');

// Sección actual según la dirección: sobrevive a recargar y funciona con atrás y adelante.
export function usePage(names) {
  const read = () => names.find((name) => `#/${slug(name)}` === window.location.hash) || names[0];
  const [page, setPage] = useState(read);
  useEffect(() => {
    const sync = () => {
      setPage(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const goTo = useCallback((name) => {
    window.location.hash = `/${slug(name)}`;
    window.scrollTo(0, 0);
  }, []);
  return [page, goTo];
}

// Estado que se conserva al recargar la pestaña (filtros de mes y moneda).
export function useTabState(key, initial, isValid) {
  const [value, setValue] = useState(() => {
    const saved = sessionStorage.getItem(key);
    return saved && isValid(saved) ? saved : initial;
  });
  useEffect(() => sessionStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}
