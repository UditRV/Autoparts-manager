import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useFetch } from '../hooks.js';
import { useFmt, useT, errorText, fieldErrors } from '../i18n/index.jsx';
import { Alert, Button, Card, ErrorBox, Field, Input, PageHeader, Spinner, Textarea, useToast } from '../ui/index.jsx';
import { StateSelect } from '../components.jsx';
import { fiscalYear, isValidGstin, normalizeGstin } from '@apm/shared';

function Backup() {
  const t = useT(); const toast = useToast(); const { logout } = useAuth();
  const [file, setFile] = useState(null); const [confirmText, setConfirmText] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const pick = async (e) => {
    const fl = e.target.files?.[0]; setErr(''); if (!fl) return setFile(null);
    try { const data = JSON.parse(await fl.text()); setFile({ name: fl.name, data }); } catch { setFile(null); setErr(t('err.BACKUP_INVALID')); }
  };
  const restore = async () => {
    setBusy(true); setErr('');
    try { await api.post('/backup/restore?confirm=RESTORE', file.data); toast.success(t('bk.done')); await logout().catch(() => {}); window.location.href = '/'; }
    catch (e) { setErr(errorText(t, e)); setBusy(false); }
  };
  return (
    <Card title={t('bk.title')} className="mt">
      <p className="muted">{t('bk.help')}</p>
      <a href="/api/backup/export"><Button variant="gold">⬇ {t('bk.download')}</Button></a>
      <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '20px 0' }} />
      <h3>{t('bk.restore')}</h3>
      <Alert tone="warn">{t('bk.warning')}</Alert>
      {err && <Alert tone="error">{err}</Alert>}
      <input type="file" accept=".json,application/json" onChange={pick} aria-label={t('bk.choose')} />
      {file && (
        <div className="form-grid mt">
          <p className="full">{t('bk.file_ready', { name: file.name, created: file.data.created_at ?? '' })}</p>
          <Field label={t('bk.type')}>{(id) => <Input id={id} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} autoComplete="off" />}</Field>
          <div style={{ alignSelf: 'end' }}><Button variant="danger" loading={busy} disabled={confirmText !== 'RESTORE'} onClick={restore}>{t('bk.restore_btn')}</Button></div>
        </div>
      )}
    </Card>
  );
}

export default function Settings() {
  const t = useT(); const toast = useToast(); const { can } = useAuth();
  const { data, loading, error, reload } = useFetch('/settings');
  const [f, setF] = useState(null); const [errs, setErrs] = useState({}); const [top, setTop] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setF({ ...data, gstin: data.gstin ?? '' }); }, [data]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !f) return <Spinner />;
  if (!f) return null;
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v, ...(k === 'gstin' && isValidGstin(v) ? { state_code: normalizeGstin(v).slice(0, 2) } : {}) }));
  const txt = (k, label, props = {}) => <Field label={t(label)} error={errs[k]} optional={props.optional} hint={props.hint} className={props.cls}>{(id) => (props.area ? <Textarea id={id} value={f[k] ?? ''} onChange={(e) => set(k)(e.target.value)} maxLength={props.max} /> : <Input id={id} value={f[k] ?? ''} onChange={(e) => set(k)(e.target.value)} maxLength={props.max ?? 150} />)}</Field>;
  const save = async () => {
    const e = {}; const g = normalizeGstin(f.gstin);
    if (!f.shop_name.trim()) e.shop_name = t('val.required');
    if (g && !isValidGstin(g)) e.gstin = t('val.invalid_gstin'); else if (g && g.slice(0, 2) !== f.state_code) e.gstin = t('val.gstin_state_mismatch');
    if (!/^[A-Za-z0-9]{1,3}$/.test(f.invoice_prefix)) e.invoice_prefix = t('val.invalid');
    setErrs(e); setTop(''); if (Object.keys(e).length) return;
    setBusy(true);
    try { await api.put('/settings', { ...f, gstin: g, invoice_prefix: f.invoice_prefix.toUpperCase() }); toast.success(t('set.saved')); reload(); } catch (err) { setErrs(fieldErrors(t, err)); setTop(errorText(t, err)); }
    setBusy(false);
  };
  const example = `${(f.invoice_prefix || 'AP').toUpperCase()}/${fiscalYear(new Date().toLocaleDateString('en-CA'))}/00001`;
  return (
    <>
      <PageHeader title={t('set.title')}><Button variant="gold" loading={busy} onClick={save}>{t('common.save')}</Button></PageHeader>
      {top && <Alert tone="error">{top}</Alert>}
      <Card title={t('set.shop')}>
        {!f.gstin && <Alert tone="warn">{t('set.gst_warning')}</Alert>}
        <div className="form-grid">
          {txt('shop_name', 'set.shop_name', { cls: 'span2' })}{txt('shop_name_mr', 'set.shop_name_mr', { optional: true, cls: 'span2' })}
          {txt('owner_name', 'set.owner_name', { optional: true })}{txt('phone', 'common.phone', { optional: true, max: 30 })}{txt('email', 'common.email', { optional: true })}
          {txt('gstin', 'set.gstin', { optional: true, max: 15 })}
          <Field label={t('set.state')}>{(id) => <StateSelect id={id} value={f.state_code} onChange={set('state_code')} />}</Field>
          {txt('address', 'common.address', { optional: true, area: true, max: 500, cls: 'full' })}{txt('address_mr', 'set.address_mr', { optional: true, area: true, max: 500, cls: 'full' })}
        </div>
      </Card>
      <Card title={t('sale.title')} className="mt">
        <div className="form-grid">
          {txt('invoice_prefix', 'set.prefix', { hint: t('set.prefix_help', { example }), max: 3 })}
          <label className="check"><input type="checkbox" checked={f.round_off_enabled} onChange={(e) => set('round_off_enabled')(e.target.checked)} />{t('set.round_off')}</label>
          <label className="check"><input type="checkbox" checked={f.default_price_inclusive} onChange={(e) => set('default_price_inclusive')(e.target.checked)} />{t('set.inclusive')}</label>
          {txt('bank_details', 'set.bank', { optional: true, area: true, max: 500, cls: 'full' })}
          {txt('invoice_terms', 'set.terms', { optional: true, area: true, max: 1000, cls: 'full' })}{txt('invoice_terms_mr', 'set.terms_mr', { optional: true, area: true, max: 1000, cls: 'full' })}
        </div>
      </Card>
      {can('backup:manage') && <Backup />}
    </>
  );
}
