import { useRef, useState } from 'react';
import { api, qs } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useFetch, useList } from '../hooks.js';
import { useFmt, useLang, useT, errorText, fieldErrors } from '../i18n/index.jsx';
import { Alert, Badge, Button, Card, DataTable, ErrorBox, Field, Input, Modal, NumInput, PageHeader, Pagination, SearchBox, Select, Spinner, useConfirm, useToast } from '../ui/index.jsx';
import { vmsg } from '../components.jsx';
import { csvToObjects } from '../lib/csv.js';
import { GST_RATES, LEGACY_GST_RATES, UNITS } from '@apm/shared';

const EMPTY = { product_code: '', name: '', brand: '', part_number: '', category_id: '', vehicle_compatibility: '', hsn_code: '', gst_rate: 18, unit: 'pcs', purchase_price: '', selling_price: '', reorder_level: '', rack_location: '', barcode: '', opening_qty: '' };

function ProductForm({ product, categories, canSeeCost, onClose, onSaved }) {
  const t = useT(); const { lang } = useLang(); const toast = useToast();
  const editing = !!product?.id;
  const [f, setF] = useState(() => ({ ...EMPTY, ...(product ?? {}), category_id: product?.category_id ?? '', purchase_price: product?.purchase_price ?? '', selling_price: product?.selling_price ?? '', reorder_level: product?.reorder_level ?? '' }));
  const [errs, setErrs] = useState({}); const [top, setTop] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const rates = [...GST_RATES, ...(LEGACY_GST_RATES.includes(Number(f.gst_rate)) ? [Number(f.gst_rate)] : [])];

  const validate = () => {
    const e = {};
    if (!f.name.trim()) e.name = 'required';
    if (f.selling_price === '' ) e.selling_price = 'required'; else if (Number(f.selling_price) < 0) e.selling_price = 'nonneg';
    if (canSeeCost) { if (f.purchase_price === '') e.purchase_price = 'required'; else if (Number(f.purchase_price) < 0) e.purchase_price = 'nonneg'; }
    if (f.hsn_code && !/^\d{0,8}$/.test(f.hsn_code)) e.hsn_code = 'invalid';
    if (f.reorder_level !== '' && Number(f.reorder_level) < 0) e.reorder_level = 'nonneg';
    if (!editing && f.opening_qty !== '' && Number(f.opening_qty) < 0) e.opening_qty = 'nonneg';
    return e;
  };
  const submit = async () => {
    const e = validate(); setErrs(Object.fromEntries(Object.entries(e).map(([k, c]) => [k, vmsg(t, c === 'nonneg' ? 'nonneg' : c)]))); setTop('');
    if (Object.keys(e).length) return;
    setBusy(true);
    const body = { ...f, category_id: f.category_id || null, gst_rate: Number(f.gst_rate), purchase_price: Number(f.purchase_price || 0), selling_price: Number(f.selling_price), reorder_level: Number(f.reorder_level || 0), opening_qty: Number(f.opening_qty || 0), barcode: f.barcode?.trim() || null };
    if (!canSeeCost && editing) body.purchase_price = Number(product.purchase_price ?? 0);
    try {
      const saved = editing ? await api.put(`/products/${product.id}`, body) : await api.post('/products', body);
      toast.success(t(editing ? 'prod.updated' : 'prod.created')); onSaved(saved);
    } catch (err) { setErrs(fieldErrors(t, err)); setTop(errorText(t, err)); setBusy(false); }
  };
  const T = (k, props = {}) => (
    <Field label={t(`prod.${props.label ?? k}`)} error={errs[k]} hint={props.hint} optional={props.optional} className={props.cls}>
      {(id) => <Input id={id} value={f[k] ?? ''} onChange={(e) => set(k)(e.target.value)} maxLength={props.max ?? 200} inputMode={props.mode} />}
    </Field>
  );
  return (
    <Modal title={t(editing ? 'prod.edit' : 'prod.add')} size="lg" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} onClick={submit}>{t('common.save')}</Button></>}>
      {top && <Alert tone="error">{top}</Alert>}
      <div className="form-grid">
        {T('product_code', { label: 'code', hint: editing ? undefined : t('prod.code_auto'), optional: !editing, max: 50 })}
        {T('name', { cls: 'span2' })}
        {T('brand', { optional: true, max: 100 })}
        {T('part_number', { optional: true, max: 100 })}
        <Field label={t('prod.category')} optional>{(id) => <Select id={id} value={f.category_id} onChange={(e) => set('category_id')(e.target.value)}><option value="">—</option>{categories.map((c) => <option key={c.id} value={c.id}>{lang === 'mr' && c.name_mr ? c.name_mr : c.name}</option>)}</Select>}</Field>
        <Field label={t('prod.compat')} hint={t('prod.compat_hint')} className="full" optional>{(id) => <Input id={id} value={f.vehicle_compatibility} onChange={(e) => set('vehicle_compatibility')(e.target.value)} maxLength={500} />}</Field>
        {T('hsn_code', { label: 'hsn', mode: 'numeric', optional: true, max: 8 })}
        <Field label={t('prod.gst')}>{(id) => <Select id={id} value={f.gst_rate} onChange={(e) => set('gst_rate')(e.target.value)}>{rates.map((r) => <option key={r} value={r}>{r}%</option>)}</Select>}</Field>
        <Field label={t('common.unit')}>{(id) => <Select id={id} value={f.unit} onChange={(e) => set('unit')(e.target.value)}>{UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</Select>}</Field>
        {canSeeCost && <Field label={t('prod.purchase_price')} error={errs.purchase_price}>{(id) => <NumInput id={id} value={f.purchase_price} onChange={set('purchase_price')} step="0.01" />}</Field>}
        <Field label={t('prod.selling_price')} error={errs.selling_price}>{(id) => <NumInput id={id} value={f.selling_price} onChange={set('selling_price')} step="0.01" />}</Field>
        <Field label={t('prod.reorder')} error={errs.reorder_level} optional>{(id) => <NumInput id={id} value={f.reorder_level} onChange={set('reorder_level')} />}</Field>
        {!editing && <Field label={t('prod.opening')} error={errs.opening_qty} optional>{(id) => <NumInput id={id} value={f.opening_qty} onChange={set('opening_qty')} />}</Field>}
        {T('rack_location', { label: 'rack', optional: true, max: 50 })}
        {T('barcode', { optional: true, max: 64 })}
      </div>
    </Modal>
  );
}

function AdjustModal({ product, onClose, onSaved }) {
  const t = useT(); const f = useFmt(); const toast = useToast();
  const [delta, setDelta] = useState(''); const [note, setNote] = useState(''); const [errs, setErrs] = useState({}); const [top, setTop] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async () => {
    const e = {}; const d = Number(delta);
    if (delta === '' || !d) e.delta = t('val.required'); else if (product.stock_qty + d < 0) e.delta = t('val.max_stock', { n: f.num(product.stock_qty) });
    if (!note.trim()) e.note = t('val.required');
    setErrs(e); if (Object.keys(e).length) return;
    setBusy(true);
    try { await api.post('/stock/adjustments', { product_id: product.id, qty_change: d, note: note.trim() }); toast.success(t('prod.adjusted')); onSaved(); } catch (err) { setTop(errorText(t, err)); setBusy(false); }
  };
  return (
    <Modal title={`${t('prod.adjust')} – ${product.name}`} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} onClick={submit}>{t('common.save')}</Button></>}>
      {top && <Alert tone="error">{top}</Alert>}
      <p>{t('prod.stock')}: <strong>{f.num(product.stock_qty)} {product.unit}</strong>{delta !== '' && Number(delta) ? <> → <strong>{f.num(product.stock_qty + Number(delta))}</strong></> : null}</p>
      <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
        <Field label={t('prod.qty_change')} error={errs.delta}>{(id) => <input id={id} className="input num-in" type="number" step="any" value={delta} onChange={(e) => setDelta(e.target.value)} />}</Field>
        <Field label={t('prod.adjust_reason')} error={errs.note}>{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />}</Field>
      </div>
    </Modal>
  );
}

function LedgerModal({ product, onClose }) {
  const t = useT(); const f = useFmt();
  const list = useList(`/products/${product.id}/ledger`, { pageSize: 15 });
  return (
    <Modal title={t('prod.ledger_for', { name: product.name })} size="lg" onClose={onClose}>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <>
          <DataTable rows={list.data?.items} loading={list.loading} columns={[
            { key: 'created_at', label: t('common.date'), render: (r) => <span className="nowrap">{f.dateTime(r.created_at)}</span> },
            { key: 'movement_type', label: t('prod.type'), render: (r) => <Badge tone={r.qty_change > 0 ? 'green' : 'amber'}>{t(`mv.${r.movement_type}`)}</Badge> },
            { key: 'qty_change', label: t('prod.change'), align: 'right', render: (r) => <span className="num">{r.qty_change > 0 ? '+' : ''}{f.num(r.qty_change)}</span> },
            { key: 'qty_after', label: t('prod.qty_after'), align: 'right', render: (r) => f.num(r.qty_after) },
            { key: 'note', label: t('common.notes') }, { key: 'user_name', label: t('audit.user') },
          ]} />
          <Pagination data={list.data} onPage={(page) => list.set({ page })} />
        </>
      )}
    </Modal>
  );
}

function CategoriesModal({ onClose, onChanged }) {
  const t = useT(); const toast = useToast(); const confirm = useConfirm();
  const { data, reload } = useFetch('/categories');
  const [edit, setEdit] = useState(null); const [err, setErr] = useState('');
  const save = async () => {
    if (!edit.name.trim()) return setErr(t('val.required'));
    try { if (edit.id) await api.put(`/categories/${edit.id}`, edit); else await api.post('/categories', edit); setEdit(null); setErr(''); reload(); onChanged(); } catch (e) { setErr(errorText(t, e)); }
  };
  const del = async (c) => { if (!(await confirm({ title: t('common.delete'), message: c.name, danger: true, confirmText: t('common.delete') }))) return; try { await api.delete(`/categories/${c.id}`); reload(); onChanged(); } catch (e) { toast.error(errorText(t, e)); } };
  return (
    <Modal title={t('prod.manage_categories')} onClose={onClose}>
      {err && <Alert tone="error">{err}</Alert>}
      {edit ? (
        <div className="form-grid">
          <Field label={t('prod.category_name')}>{(id) => <Input id={id} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
          <Field label={t('prod.category_name_mr')} optional>{(id) => <Input id={id} value={edit.name_mr ?? ''} onChange={(e) => setEdit({ ...edit, name_mr: e.target.value })} />}</Field>
          <div className="row full"><Button onClick={save}>{t('common.save')}</Button><Button variant="ghost" onClick={() => { setEdit(null); setErr(''); }}>{t('common.cancel')}</Button></div>
        </div>
      ) : (
        <>
          <Button size="sm" onClick={() => setEdit({ name: '', name_mr: '', description: '' })}>＋ {t('common.add')}</Button>
          <div className="mt">{!data ? <Spinner /> : <DataTable rows={data.items} columns={[
            { key: 'name', label: t('common.name'), render: (c) => <><strong>{c.name}</strong>{c.name_mr && <div className="sub">{c.name_mr}</div>}</> },
            { key: 'product_count', label: t('prod.title'), align: 'right' },
            { key: 'a', label: '', render: (c) => <span className="row gap-s"><Button size="sm" variant="ghost" onClick={() => setEdit(c)}>{t('common.edit')}</Button><Button size="sm" variant="ghost" onClick={() => del(c)}>{t('common.delete')}</Button></span> },
          ]} />}</div>
        </>
      )}
    </Modal>
  );
}

function ImportModal({ onClose, onDone }) {
  const t = useT(); const toast = useToast();
  const [rows, setRows] = useState(null); const [errors, setErrors] = useState([]); const [top, setTop] = useState(''); const [busy, setBusy] = useState(false);
  const onFile = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    setErrors([]); setTop('');
    setRows(csvToObjects(await file.text()));
  };
  const submit = async () => {
    setBusy(true); setErrors([]); setTop('');
    try { const r = await api.post('/products/import', { rows }); toast.success(t('prod.import_done', r)); onDone(); }
    catch (e) { setTop(errorText(t, e)); setErrors(Array.isArray(e.details) ? e.details : []); setBusy(false); }
  };
  return (
    <Modal title={t('prod.import_title')} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} disabled={!rows?.length} onClick={submit}>{t('common.import')}</Button></>}>
      <p className="muted">{t('prod.import_help')}</p>
      <input type="file" accept=".csv,text/csv" onChange={onFile} aria-label={t('common.upload')} />
      {rows && <p className="mt"><strong>{t('prod.import_rows', { n: rows.length })}</strong></p>}
      {top && <Alert tone="error">{top}</Alert>}
      {errors.length > 0 && <ul>{errors.slice(0, 30).map((e, i) => <li key={i}>{t('prod.import_error_row', { row: e.row, field: e.path, msg: vmsg(t, e.code) })}</li>)}</ul>}
    </Modal>
  );
}

export default function Products() {
  const { can } = useAuth(); const t = useT(); const f = useFmt(); const { lang } = useLang(); const toast = useToast(); const confirm = useConfirm();
  const canWrite = can('products:write'); const canCost = can('purchases:read');
  const list = useList('/products', { sort: 'name', dir: 'asc', active: 'true' });
  const cats = useFetch('/categories');
  const [modal, setModal] = useState(null);
  const done = () => { setModal(null); list.reload(); };
  const p = list.params;
  const archive = async (r) => {
    const to = !r.active;
    if (!to && !(await confirm({ title: t('prod.archive'), message: r.name }))) return;
    try { await api.patch(`/products/${r.id}/active`, { active: to }); list.reload(); } catch (e) { toast.error(errorText(t, e)); }
  };
  const cols = [
    { key: 'name', label: t('common.name'), sortKey: 'name', render: (r) => <><strong>{r.name}</strong> {!r.active && <Badge>{t('prod.archived')}</Badge>}<div className="sub">{[r.product_code, r.brand, r.part_number].filter(Boolean).join(' · ')}</div>{r.vehicle_compatibility && <div className="sub">{r.vehicle_compatibility}</div>}</> },
    { key: 'category', label: t('prod.category'), render: (r) => (lang === 'mr' && r.category_name_mr ? r.category_name_mr : r.category_name) || '—' },
    { key: 'stock_qty', label: t('prod.stock'), sortKey: 'stock', align: 'right', render: (r) => <><span className="num">{f.num(r.stock_qty)} {r.unit}</span> {r.stock_qty === 0 ? <Badge tone="red">{t('prod.out')}</Badge> : r.low_stock ? <Badge tone="amber">{t('prod.low')}</Badge> : null}{r.rack_location && <div className="sub">{r.rack_location}</div>}</> },
    { key: 'selling_price', label: t('prod.selling_price'), sortKey: 'price', align: 'right', render: (r) => <><span className="num">{f.money(r.selling_price)}</span><div className="sub">{r.gst_rate}% GST{canCost && r.purchase_price !== undefined ? ` · ${t('prod.purchase_price')} ${f.money(r.purchase_price)}` : ''}</div></> },
    { key: 'a', label: '', render: (r) => (
      <span className="row gap-s" onClick={(e) => e.stopPropagation()}>
        {can('stock:adjust') && <Button size="sm" variant="ghost" onClick={() => setModal({ type: 'adjust', r })}>{t('prod.adjust')}</Button>}
        <Button size="sm" variant="ghost" onClick={() => setModal({ type: 'ledger', r })}>{t('prod.ledger')}</Button>
        {canWrite && <Button size="sm" variant="ghost" onClick={() => setModal({ type: 'form', r })}>{t('common.edit')}</Button>}
        {canWrite && <Button size="sm" variant="ghost" onClick={() => archive(r)}>{r.active ? t('prod.archive') : t('prod.unarchive')}</Button>}
      </span>) },
  ];
  return (
    <>
      <PageHeader title={t('prod.title')}>
        {can('categories:write') && <Button variant="ghost" onClick={() => setModal({ type: 'cats' })}>{t('prod.manage_categories')}</Button>}
        {canWrite && <Button variant="ghost" onClick={() => setModal({ type: 'import' })}>{t('common.import')}</Button>}
        <a href="/api/products/export.csv"><Button variant="ghost">{t('common.export')}</Button></a>
        {canWrite && <Button variant="gold" onClick={() => setModal({ type: 'form' })}>＋ {t('prod.add')}</Button>}
      </PageHeader>
      <div className="toolbar">
        <SearchBox value={p.q} onChange={(q) => list.set({ q })} placeholder={t('prod.search_ph')} />
        <Select value={p.category_id ?? ''} onChange={(e) => list.set({ category_id: e.target.value })} aria-label={t('prod.category')}><option value="">{t('prod.all_categories')}</option>{(cats.data?.items ?? []).map((c) => <option key={c.id} value={c.id}>{lang === 'mr' && c.name_mr ? c.name_mr : c.name}</option>)}</Select>
        <Select value={p.stock ?? ''} onChange={(e) => list.set({ stock: e.target.value })} aria-label={t('prod.stock')}><option value="">{t('prod.stock_all')}</option><option value="alert">{t('prod.stock_alert')}</option><option value="low">{t('prod.low')}</option><option value="out">{t('prod.out')}</option><option value="in">{t('prod.in_stock')}</option></Select>
        <Select value={`${p.sort}:${p.dir}`} onChange={(e) => { const [sort, dir] = e.target.value.split(':'); list.set({ sort, dir }); }} aria-label={t('common.sort')}>
          <option value="name:asc">{t('prod.sort_name')} ↑</option><option value="name:desc">{t('prod.sort_name')} ↓</option><option value="stock:asc">{t('prod.sort_stock')} ↑</option><option value="stock:desc">{t('prod.sort_stock')} ↓</option><option value="price:asc">{t('prod.sort_price')} ↑</option><option value="price:desc">{t('prod.sort_price')} ↓</option><option value="updated:desc">{t('prod.sort_updated')}</option></Select>
        <label className="check"><input type="checkbox" checked={p.active === 'all'} onChange={(e) => list.set({ active: e.target.checked ? 'all' : 'true' })} />{t('common.show_inactive')}</label>
      </div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <><DataTable rows={list.data?.items} loading={list.loading} columns={cols} sort={p.sort} dir={p.dir} onSort={list.sortBy} /><Pagination data={list.data} onPage={(page) => list.set({ page })} onPageSize={(pageSize) => list.set({ pageSize })} /></>
      )}
      {modal?.type === 'form' && <ProductForm product={modal.r} categories={cats.data?.items ?? []} canSeeCost={canCost} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'adjust' && <AdjustModal product={modal.r} onClose={() => setModal(null)} onSaved={done} />}
      {modal?.type === 'ledger' && <LedgerModal product={modal.r} onClose={() => setModal(null)} />}
      {modal?.type === 'cats' && <CategoriesModal onClose={() => setModal(null)} onChanged={() => { cats.reload(); list.reload(); }} />}
      {modal?.type === 'import' && <ImportModal onClose={() => setModal(null)} onDone={() => { done(); cats.reload(); }} />}
    </>
  );
}
