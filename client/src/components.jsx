import { useEffect, useId, useRef, useState } from 'react';
import { api, newKey } from './api.js';
import { useT, useLang, errorText, fieldErrors } from './i18n/index.jsx';
import { Alert, Button, Field, Input, Modal, NumInput, Select, Textarea, useToast, cx, Badge } from './ui/index.jsx';
import { useDebounced, useOnClickOutside } from './hooks.js';
import { STATES, isValidGstin, normalizeGstin, PAYMENT_METHODS } from '@apm/shared';

export const vmsg = (t, code) => (code ? t(`val.${code}`) : '');

export function StateSelect({ value, onChange, ...rest }) {
  const { lang } = useLang();
  return <Select value={value} onChange={(e) => onChange(e.target.value)} {...rest}>{STATES.map((s) => <option key={s.code} value={s.code}>{s.code} – {lang === 'mr' ? s.mr : s.en}</option>)}</Select>;
}

export function MethodSelect({ value, onChange, ...rest }) {
  const t = useT();
  return <Select value={value} onChange={(e) => onChange(e.target.value)} {...rest}>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`pay.${m}`)}</option>)}</Select>;
}

/** Search-as-you-type picker. fetcher(q) -> items[]. Keyboard: ↑ ↓ Enter Esc. */
export function Autocomplete({ fetcher, renderItem, onPick, placeholder, itemDisabled, inputRef, autoFocus, onEnter, minChars = 0 }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [hl, setHl] = useState(0);
  const wrap = useRef(null);
  const dq = useDebounced(q, 200);
  const seq = useRef(0);
  const id = useId();
  useOnClickOutside(wrap, () => setOpen(false));
  useEffect(() => {
    if (dq.trim().length < minChars) { setItems([]); return; }
    const mine = ++seq.current;
    fetcher(dq).then((r) => { if (mine === seq.current) { setItems(r); setHl(0); } }).catch(() => {});
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (it) => { if (!it || itemDisabled?.(it)) return; onPick(it); setQ(''); setItems([]); setOpen(false); };
  const onKey = async (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHl((h) => Math.min(h + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHl((h) => Math.max(h - 1, 0)); }
    else if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'Enter') {
      e.preventDefault();
      const text = q.trim();
      if (onEnter && text) { const handled = await onEnter(text, items[hl]); if (handled) { setQ(''); setItems([]); setOpen(false); return; } }
      pick(items[hl]);
    }
  };
  return (
    <div className="suggest-wrap" ref={wrap} style={{ position: 'relative' }}>
      <input ref={inputRef} className="input" value={q} autoFocus={autoFocus} placeholder={placeholder} aria-label={placeholder} role="combobox" aria-expanded={open} aria-controls={id}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} autoComplete="off" />
      {open && items.length > 0 && (
        <div className="suggest" id={id} role="listbox">
          {items.map((it, i) => <button key={it.id} type="button" role="option" aria-selected={i === hl} className={cx(i === hl && 'hl')} disabled={itemDisabled?.(it)} onMouseEnter={() => setHl(i)} onClick={() => pick(it)}>{renderItem(it)}</button>)}
        </div>
      )}
    </div>
  );
}

export function PartyModal({ kind, initial, onSaved, onClose }) {
  const t = useT(); const toast = useToast();
  const isCust = kind === 'customer';
  const base = isCust ? '/customers' : '/suppliers';
  const [f, setF] = useState({ name: '', phone: '', email: '', gstin: '', address: '', state_code: '27', opening_balance: '', contact_person: '', ...(initial ?? {}), gstin: initial?.gstin ?? '', opening_balance: initial?.opening_balance ?? '' });
  const [errs, setErrs] = useState({});
  const [busy, setBusy] = useState(false);
  const [top, setTop] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v, ...(k === 'gstin' && isValidGstin(v) ? { state_code: normalizeGstin(v).slice(0, 2) } : {}) }));

  const validate = () => {
    const e = {};
    if (!f.name.trim()) e.name = t('val.required');
    const g = normalizeGstin(f.gstin);
    if (g && !isValidGstin(g)) e.gstin = t('val.invalid_gstin');
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) e.email = t('val.email');
    if (f.phone && !/^[0-9+\-() ]*$/.test(f.phone)) e.phone = t('val.invalid');
    if (f.opening_balance !== '' && Number(f.opening_balance) < 0) e.opening_balance = t('val.nonneg');
    return e;
  };
  const submit = async () => {
    const e = validate(); setErrs(e); setTop('');
    if (Object.keys(e).length) return;
    setBusy(true);
    const body = { name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim(), gstin: normalizeGstin(f.gstin), address: f.address.trim(), state_code: f.state_code, opening_balance: Number(f.opening_balance || 0), ...(isCust ? {} : { contact_person: f.contact_person }) };
    try {
      const saved = initial?.id ? await api.put(`${base}/${initial.id}`, body) : await api.post(base, body);
      toast.success(t(isCust ? 'cust.created' : 'supp.created'));
      onSaved(saved);
    } catch (err) { setErrs(fieldErrors(t, err)); setTop(errorText(t, err)); setBusy(false); }
  };
  return (
    <Modal title={t(isCust ? (initial?.id ? 'cust.edit' : 'cust.add') : (initial?.id ? 'supp.edit' : 'supp.add'))} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} onClick={submit}>{t('common.save')}</Button></>}>
      {top && <Alert tone="error">{top}</Alert>}
      <div className="form-grid">
        <Field label={t('common.name')} error={errs.name} className="span2">{(id) => <Input id={id} value={f.name} onChange={(e) => set('name')(e.target.value)} maxLength={150} />}</Field>
        <Field label={t('common.phone')} error={errs.phone}>{(id) => <Input id={id} type="tel" inputMode="tel" value={f.phone} onChange={(e) => set('phone')(e.target.value)} maxLength={20} />}</Field>
        {!isCust && <Field label={t('supp.contact')} optional>{(id) => <Input id={id} value={f.contact_person ?? ''} onChange={(e) => set('contact_person')(e.target.value)} />}</Field>}
        <Field label={t('common.email')} error={errs.email} optional>{(id) => <Input id={id} type="email" value={f.email} onChange={(e) => set('email')(e.target.value)} />}</Field>
        <Field label={t('cust.gstin')} error={errs.gstin} optional>{(id) => <Input id={id} value={f.gstin} onChange={(e) => set('gstin')(e.target.value.toUpperCase())} maxLength={15} />}</Field>
        <Field label={t('cust.state')}>{(id) => <StateSelect id={id} value={f.state_code} onChange={set('state_code')} />}</Field>
        <Field label={t(isCust ? 'cust.opening' : 'supp.opening')} error={errs.opening_balance} optional>{(id) => <NumInput id={id} value={f.opening_balance} onChange={set('opening_balance')} />}</Field>
        <Field label={t('common.address')} className="full" optional>{(id) => <Textarea id={id} value={f.address} onChange={(e) => set('address')(e.target.value)} maxLength={400} />}</Field>
      </div>
    </Modal>
  );
}

/** Pick an existing party (or create one). value = party object | null */
export function PartyPicker({ kind, value, onChange, placeholder }) {
  const t = useT();
  const base = kind === 'customer' ? '/customers' : '/suppliers';
  const [adding, setAdding] = useState(false);
  if (value) {
    return (
      <div className="row" style={{ justifyContent: 'space-between', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 10px', minHeight: 40 }}>
        <span><strong>{value.name}</strong>{value.phone ? <span className="muted"> · {value.phone}</span> : null}{value.outstanding > 0 && <> <Badge tone="red">{kind === 'customer' ? t('cust.outstanding') : t('supp.outstanding')}: ₹{value.outstanding}</Badge></>}</span>
        <Button variant="link" onClick={() => onChange(null)}>{t('common.clear')}</Button>
      </div>
    );
  }
  return (
    <>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <div className="grow"><Autocomplete placeholder={placeholder ?? t('common.search')} fetcher={async (q) => (await api.get(`${base}?q=${encodeURIComponent(q)}&pageSize=12`)).items}
          renderItem={(p) => <><span><strong>{p.name}</strong> <span className="muted">{p.phone}</span></span>{p.outstanding > 0 && <span className="badge badge-red">₹{p.outstanding}</span>}</>} onPick={onChange} /></div>
        <Button variant="ghost" onClick={() => setAdding(true)}>{t(kind === 'customer' ? 'sale.new_customer' : 'purch.new_supplier')}</Button>
      </div>
      {adding && <PartyModal kind={kind} onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); onChange({ ...p, outstanding: p.opening_balance ?? 0 }); }} />}
    </>
  );
}

/** Record a payment / refund against a document or party. onSubmit(body, key) must return a promise. */
export function PayModal({ title, max, onSubmit, onClose, help, submitLabel }) {
  const t = useT();
  const key = useRef(newKey());
  const [amount, setAmount] = useState(max ?? '');
  const [method, setMethod] = useState('cash');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [top, setTop] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const a = Number(amount);
    if (!(a > 0)) return setErr(t('val.positive'));
    if (max !== undefined && a > max + 1e-9) return setErr(t('val.max_amount', { max }));
    if (Math.abs(a * 100 - Math.round(a * 100)) > 1e-6) return setErr(t('val.too_many_decimals'));
    setErr(''); setTop(''); setBusy(true);
    try { await onSubmit({ amount: a, method, reference_no: ref, note }, key.current); } catch (e) { setTop(errorText(t, e)); setBusy(false); }
  };
  return (
    <Modal title={title} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} onClick={submit}>{submitLabel ?? t('pay.record')}</Button></>}>
      {top && <Alert tone="error">{top}</Alert>}
      {help && <p className="muted">{help}</p>}
      <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
        <Field label={t('pay.amount')} error={err} hint={max !== undefined ? t('pay.max', { max }) : undefined}>{(id) => <NumInput id={id} value={amount} onChange={setAmount} step="0.01" />}</Field>
        <Field label={t('common.method')}>{(id) => <MethodSelect id={id} value={method} onChange={setMethod} />}</Field>
        <Field label={t('common.reference')} optional>{(id) => <Input id={id} value={ref} onChange={(e) => setRef(e.target.value)} maxLength={100} />}</Field>
        <Field label={t('common.notes')} optional>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />}</Field>
      </div>
    </Modal>
  );
}
