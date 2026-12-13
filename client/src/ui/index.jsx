import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT, useFmt, errorText } from '../i18n/index.jsx';
import { useDebounced } from '../hooks.js';

export const cx = (...a) => a.filter(Boolean).join(' ');

export function Button({ variant = 'primary', size, loading, children, className, ...rest }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || loading} className={cx('btn', `btn-${variant}`, size && `btn-${size}`, className)}>
      {loading && <span className="spin" aria-hidden="true" />}{children}
    </button>
  );
}

export function Field({ label, error, hint, optional, children, className, htmlFor }) {
  const t = useT();
  const id = useId();
  return (
    <div className={cx('field', error && 'has-error', className)}>
      {label && <label htmlFor={htmlFor ?? id}>{label}{optional && <span className="opt"> ({t('common.optional')})</span>}</label>}
      {typeof children === 'function' ? children(id) : children}
      {error ? <div className="err" role="alert">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}
export const Input = ({ className, ...p }) => <input className={cx('input', className)} {...p} />;
export const Select = ({ className, children, ...p }) => <select className={cx('input', className)} {...p}>{children}</select>;
export const Textarea = ({ className, ...p }) => <textarea className={cx('input', className)} rows={3} {...p} />;

export function Badge({ tone = 'grey', children }) { return <span className={cx('badge', `badge-${tone}`)}>{children}</span>; }

const STATUS_TONE = { paid: 'green', partial: 'amber', credit: 'red', unpaid: 'red', returned: 'grey' };
export function StatusBadge({ status }) { const t = useT(); return <Badge tone={STATUS_TONE[status] ?? 'grey'}>{t(`st.${status}`)}</Badge>; }

export function Spinner({ label }) { const t = useT(); return <div className="center-pad"><span className="spin spin-lg" aria-hidden="true" /><span className="sr">{label ?? t('common.loading')}</span></div>; }
export function Empty({ children, icon = '∅' }) { const t = useT(); return <div className="empty"><div className="empty-ico" aria-hidden="true">{icon}</div><div>{children ?? t('common.no_results')}</div></div>; }
export function ErrorBox({ error, onRetry }) {
  const t = useT();
  return <div className="alert alert-error" role="alert"><span>{errorText(t, error)}</span>{onRetry && <Button size="sm" variant="ghost" onClick={onRetry}>{t('common.retry')}</Button>}</div>;
}
export const Alert = ({ tone = 'info', children }) => <div className={cx('alert', `alert-${tone}`)} role={tone === 'error' ? 'alert' : undefined}>{children}</div>;

export function Money({ v, className }) { const f = useFmt(); return <span className={cx('num', className)}>{f.money(v)}</span>; }

// ---------------------------------------------------------------- Modal
export function Modal({ title, onClose, children, footer, size = 'md', dismissable = true }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape' && dismissable) onClose?.(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    const first = ref.current?.querySelector('input:not([disabled]), select, textarea, button.btn-primary');
    first?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); prev?.focus?.(); };
  }, [onClose, dismissable]);
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && dismissable) onClose?.(); }}>
      <div className={cx('modal', `modal-${size}`)} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="modal-head"><h2 id={titleId}>{title}</h2>{dismissable && <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>}</div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>, document.body);
}

// ---------------------------------------------------------------- Toasts & confirm
const ToastCtx = createContext(null);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((tone, text) => {
    const id = Math.random().toString(36).slice(2);
    setItems((x) => [...x, { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'error' ? 7000 : 3500);
  }, []);
  const api = useMemo(() => ({ success: (m) => push('success', m), error: (m) => push('error', m), info: (m) => push('info', m) }), [push]);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite">{items.map((i) => <div key={i.id} className={cx('toast', `toast-${i.tone}`)}>{i.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

const ConfirmCtx = createContext(null);
export function ConfirmProvider({ children }) {
  const t = useT();
  const [state, setState] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setState({ ...opts, resolve })), []);
  const close = (v) => { state.resolve(v); setState(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {state && (
        <Modal title={state.title ?? t('common.confirm')} size="sm" onClose={() => close(false)}
          footer={<><Button variant="ghost" onClick={() => close(false)}>{t('common.cancel')}</Button><Button variant={state.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{state.confirmText ?? t('common.confirm')}</Button></>}>
          <p>{state.message}</p>
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmCtx);

// ---------------------------------------------------------------- Table, pagination, search
export function DataTable({ columns, rows, loading, sort, dir, onSort, rowKey = (r) => r.id, onRowClick, empty, footer }) {
  const t = useT();
  if (!rows && loading) return <Spinner />;
  if (rows && rows.length === 0 && !loading) return <Empty>{empty}</Empty>;
  return (
    <div className={cx('table-wrap', loading && 'is-loading')}>
      <table className="table stack">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={cx(c.align === 'right' && 'r', c.className)} aria-sort={c.sortKey && sort === c.sortKey ? (dir === 'desc' ? 'descending' : 'ascending') : undefined}>
                {c.sortKey && onSort
                  ? <button type="button" className="th-sort" onClick={() => onSort(c.sortKey)}>{c.label}<span aria-hidden="true">{sort === c.sortKey ? (dir === 'desc' ? ' ▼' : ' ▲') : ''}</span></button>
                  : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(rows ?? []).map((r, i) => (
            <tr key={rowKey(r) ?? i} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx(onRowClick && 'clickable')}
              tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r); } : undefined}>
              {columns.map((c) => <td key={c.key} data-label={c.label} className={cx(c.align === 'right' && 'r', c.className)}>{c.render ? c.render(r) : r[c.key]}</td>)}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
      <span className="sr" aria-live="polite">{loading ? t('common.loading') : ''}</span>
    </div>
  );
}

export function Pagination({ data, onPage, onPageSize }) {
  const t = useT(); const f = useFmt();
  if (!data || !data.total) return null;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const from = (data.page - 1) * data.pageSize + 1;
  const to = Math.min(data.total, data.page * data.pageSize);
  return (
    <div className="pager">
      <span className="muted">{t('common.showing', { from: f.num(from), to: f.num(to), total: f.num(data.total) })}</span>
      <span className="pager-ctl">
        {onPageSize && <select className="input input-sm" value={data.pageSize} onChange={(e) => onPageSize(Number(e.target.value))} aria-label={t('common.rows')}>{[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}</select>}
        <Button variant="ghost" size="sm" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>‹ {t('common.previous')}</Button>
        <span className="muted">{t('common.page_of', { page: data.page, pages })}</span>
        <Button variant="ghost" size="sm" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>{t('common.next')} ›</Button>
      </span>
    </div>
  );
}

export function SearchBox({ value = '', onChange, placeholder, autoFocus }) {
  const [text, setText] = useState(value);
  const debounced = useDebounced(text, 300);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } onChange(debounced); /* eslint-disable-next-line */ }, [debounced]);
  return (
    <div className="search">
      <span aria-hidden="true">⌕</span>
      <input className="input" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} aria-label={placeholder} />
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return <div className="tabs" role="tablist">{tabs.map((x) => <button key={x.key} role="tab" aria-selected={value === x.key} type="button" className={cx('tab', value === x.key && 'on')} onClick={() => onChange(x.key)}>{x.label}</button>)}</div>;
}

export function Card({ title, actions, children, className }) {
  return <section className={cx('card', className)}>{(title || actions) && <div className="card-head"><h3>{title}</h3><div className="card-actions">{actions}</div></div>}{children}</section>;
}
export function PageHeader({ title, children, sub }) {
  return <div className="page-head"><div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div><div className="page-actions">{children}</div></div>;
}
export function Stat({ label, value, sub, tone }) {
  return <div className={cx('stat', tone && `stat-${tone}`)}><div className="stat-label">{label}</div><div className="stat-value">{value}</div>{sub && <div className="stat-sub">{sub}</div>}</div>;
}

/** Number input that keeps what the user types (no cursor jumps), reports a Number or '' */
export function NumInput({ value, onChange, min = 0, step = 'any', ...rest }) {
  return <input className="input num-in" type="number" inputMode="decimal" min={min} step={step} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : e.target.value)} {...rest} />;
}
