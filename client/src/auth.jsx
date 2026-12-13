import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setCsrf, setUnauthorizedHandler } from './api.js';
import { useLang } from './i18n/index.jsx';
import { can as canRole } from '@apm/shared';

const Ctx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const { setLang } = useLang();

  // A language chosen on this device (e.g. on the login screen) wins and is saved to the account;
  // on a fresh device with no choice yet, the account's saved language is used.
  const apply = useCallback((res) => {
    setCsrf(res.csrfToken ?? null);
    setUser(res.user);
    const local = localStorage.getItem('apm_lang');
    if (local === 'en' || local === 'mr') {
      if (res.user && local !== res.user.language) api.patch('/auth/me', { language: local }).catch(() => {});
    } else if (res.user?.language) setLang(res.user.language);
  }, [setLang]);

  useEffect(() => {
    setUnauthorizedHandler(() => { setCsrf(null); setUser(null); });
    api.get('/auth/me').then(apply).catch(() => setUser(null)).finally(() => setReady(true));
  }, [apply]);

  const value = useMemo(() => ({
    user, ready,
    login: async (email, password) => apply(await api.post('/auth/login', { email, password })),
    accept: async (body) => apply(await api.post('/auth/accept', body)),
    logout: async () => { try { await api.post('/auth/logout'); } finally { setCsrf(null); setUser(null); } },
    setUser,
    can: (perm) => !!user && canRole(user.role, perm),
  }), [user, ready, apply]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
