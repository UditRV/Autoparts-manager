import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DICT } from './dict.js';

const Ctx = createContext(null);
const KEY = 'apm_lang';

export function makeTranslator(lang) {
  const idx = lang === 'mr' ? 1 : 0;
  return (key, params) => {
    const entry = DICT[key];
    let s = entry ? entry[idx] : key;
    if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}

export function makeFormatters(lang) {
  const loc = lang === 'mr' ? 'mr-IN-u-nu-latn' : 'en-IN';
  const money = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
  const dateF = new Intl.DateTimeFormat(loc, { day: '2-digit', month: 'short', year: 'numeric' });
  const dateTimeF = new Intl.DateTimeFormat(loc, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const parse = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(s));
  return {
    money: (n) => `₹ ${money.format(Number(n) || 0)}`,
    amount: (n) => money.format(Number(n) || 0),
    num: (n) => num.format(Number(n) || 0),
    date: (s) => (s ? dateF.format(parse(s)) : '—'),
    dateTime: (s) => (s ? dateTimeF.format(new Date(s)) : '—'),
  };
}

export function LangProvider({ children }) {
  const [lang, setLangState] = useState(() => (localStorage.getItem(KEY) === 'mr' ? 'mr' : 'en'));
  const setLang = useCallback((l) => { const v = l === 'mr' ? 'mr' : 'en'; localStorage.setItem(KEY, v); setLangState(v); }, []);
  useEffect(() => { document.documentElement.lang = lang; document.title = makeTranslator(lang)('app.name'); }, [lang]);
  const value = useMemo(() => ({ lang, setLang, t: makeTranslator(lang), f: makeFormatters(lang) }), [lang, setLang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);
export const useT = () => useContext(Ctx).t;
export const useFmt = () => useContext(Ctx).f;

/** Human message for an ApiError, in the current language. */
export function errorText(t, err) {
  if (!err) return '';
  const key = `err.${err.code}`;
  if (DICT[key]) return t(key, { max: err.details?.max ?? '' });
  return err.message || t('err.INTERNAL');
}

/** Map server validation details to { fieldPath: translated message }. */
export function fieldErrors(t, err) {
  const out = {};
  if (err?.code !== 'VALIDATION' && err?.code !== 'DUPLICATE' && err?.code !== 'IMPORT_FAILED') return out;
  for (const d of Array.isArray(err.details) ? err.details : []) {
    if (!d.path) continue;
    const key = `val.${d.code}`;
    out[d.path] = DICT[key] ? t(key) : t('val.invalid');
  }
  return out;
}
