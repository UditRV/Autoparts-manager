import { useCallback, useEffect, useRef, useState } from 'react';
import { api, qs } from './api.js';

/** Server-paged list: params -> fetch. Changing any filter resets to page 1. */
export function useList(endpoint, initial = {}) {
  const [params, setParams] = useState({ page: 1, pageSize: 25, ...initial });
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    setState((s) => ({ ...s, loading: true, error: null }));
    api.get(`${endpoint}${qs(params)}`, { signal: ac.signal })
      .then((data) => setState({ data, loading: false, error: null }))
      .catch((error) => { if (error.name !== 'AbortError') setState((s) => ({ ...s, loading: false, error })); });
    return () => ac.abort();
  }, [endpoint, params, tick]);
  const set = useCallback((patch) => setParams((p) => ({ ...p, ...patch, page: 'page' in patch ? patch.page : 1 })), []);
  const sortBy = useCallback((key) => setParams((p) => ({ ...p, page: 1, sort: key, dir: p.sort === key && p.dir === 'asc' ? 'desc' : 'asc' })), []);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  return { ...state, params, set, sortBy, reload };
}

/** One-off fetch (dashboards, details, reports). */
export function useFetch(url, deps = []) {
  const [state, setState] = useState({ data: null, loading: !!url, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) { setState({ data: null, loading: false, error: null }); return undefined; }
    const ac = new AbortController();
    setState((s) => ({ ...s, loading: true, error: null }));
    api.get(url, { signal: ac.signal })
      .then((data) => setState({ data, loading: false, error: null }))
      .catch((error) => { if (error.name !== 'AbortError') setState((s) => ({ ...s, loading: false, error })); });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, tick, ...deps]);
  return { ...state, reload: () => setTick((x) => x + 1) };
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const h = setTimeout(() => setV(value), ms); return () => clearTimeout(h); }, [value, ms]);
  return v;
}

export function useOnClickOutside(ref, handler) {
  const h = useRef(handler); h.current = handler;
  useEffect(() => {
    const fn = (e) => { if (ref.current && !ref.current.contains(e.target)) h.current(e); };
    document.addEventListener('mousedown', fn); document.addEventListener('touchstart', fn);
    return () => { document.removeEventListener('mousedown', fn); document.removeEventListener('touchstart', fn); };
  }, [ref]);
}
