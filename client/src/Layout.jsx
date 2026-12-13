import { useEffect, useState } from 'react';
import { NavLink, Link, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { useLang, useT } from './i18n/index.jsx';
import { api } from './api.js';
import { cx } from './ui/index.jsx';

const NAV = [
  { group: null, items: [{ to: '/', key: 'nav.dashboard', ico: '▦', end: true }] },
  { group: 'nav.group_sell', items: [
    { to: '/billing', key: 'nav.billing', ico: '＋', perm: 'sales:write' },
    { to: '/sales', key: 'nav.sales', ico: '₹', perm: 'sales:read' },
    { to: '/customers', key: 'nav.customers', ico: '☺', perm: 'customers:read' },
  ] },
  { group: 'nav.group_buy', items: [
    { to: '/purchases', key: 'nav.purchases', ico: '⇩', perm: 'purchases:read' },
    { to: '/suppliers', key: 'nav.suppliers', ico: '⚙', perm: 'suppliers:read' },
  ] },
  { group: 'nav.group_stock', items: [
    { to: '/products', key: 'nav.products', ico: '▤', perm: 'products:read' },
    { to: '/returns', key: 'nav.returns', ico: '↺', any: ['sales:read', 'purchases:read'] },
    { to: '/reports', key: 'nav.reports', ico: '≣', any: ['reports:sales', 'reports:purchases', 'reports:stock'] },
  ] },
  { group: 'nav.group_admin', items: [
    { to: '/audit', key: 'nav.audit', ico: '✎', perm: 'audit:read' },
    { to: '/team', key: 'nav.team', ico: '☷', perm: 'team:manage' },
    { to: '/settings', key: 'nav.settings', ico: '☰', perm: 'settings:manage' },
  ] },
];

export default function Layout({ children }) {
  const { user, can, logout } = useAuth();
  const { lang, setLang } = useLang();
  const t = useT();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);

  const allowed = (i) => (i.perm ? can(i.perm) : i.any ? i.any.some(can) : true);
  const chooseLang = (l) => { setLang(l); api.patch('/auth/me', { language: l }).catch(() => {}); };
  const initial = (user.name || user.email || '?').trim().charAt(0).toUpperCase();

  return (
    <div className="app">
      <aside className={cx('sidebar', open && 'open')} aria-label={t('nav.menu')}>
        <div className="brand"><span className="brand-mark" aria-hidden="true">AP</span><span>{t('app.name')}</span></div>
        <nav className="nav">
          {NAV.map((g, gi) => {
            const items = g.items.filter(allowed);
            if (!items.length) return null;
            return (
              <div key={gi}>
                {g.group && <div className="nav-group">{t(g.group)}</div>}
                {items.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive ? 'active' : '')}><span className="ico" aria-hidden="true">{i.ico}</span>{t(i.key)}</NavLink>)}
              </div>
            );
          })}
        </nav>
        <div className="nav" style={{ flex: 'none', borderTop: '1px solid rgba(255,255,255,.08)' }}>
          <NavLink to="/account"><span className="ico" aria-hidden="true">◉</span>{t('nav.account')}</NavLink>
          <a href="#logout" onClick={(e) => { e.preventDefault(); logout(); }}><span className="ico" aria-hidden="true">⏻</span>{t('nav.logout')}</a>
        </div>
      </aside>
      <div className={cx('backdrop', open && 'open')} onClick={() => setOpen(false)} />
      <div className="main">
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" aria-label={t('nav.menu')} onClick={() => setOpen(true)}>☰</button>
          <div className="grow" />
          <div className="lang" role="group" aria-label={t('common.language')}>
            <button type="button" aria-pressed={lang === 'en'} onClick={() => chooseLang('en')}>EN</button>
            <button type="button" aria-pressed={lang === 'mr'} onClick={() => chooseLang('mr')}>मराठी</button>
          </div>
          <Link to="/account" className="user-chip"><span className="avatar" aria-hidden="true">{initial}</span><span className="uname">{user.name || user.email}<br /><span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{t(`role.${user.role}`)}</span></span></Link>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
