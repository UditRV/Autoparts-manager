import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, newKey } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useFmt, useT, errorText, fieldErrors } from '../i18n/index.jsx';
import { Alert, Button, Card, Empty, Field, Input, NumInput, PageHeader, Spinner, ErrorBox, Select, useToast, Badge } from '../ui/index.jsx';
import { Autocomplete, MethodSelect, PartyPicker } from '../components.jsx';
import { DocDetailModal } from '../docs.jsx';
import { useShop } from '../lib/useShop.js';
import { computeDocument, fromPaise, toPaise, GST_RATES, LEGACY_GST_RATES } from '@apm/shared';

const num = (v) => (v === '' || v == null ? 0 : Number(v));
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export default function NewPurchase() {
  const t = useT(); const f = useFmt(); const toast = useToast(); const nav = useNavigate(); const { can } = useAuth();
  const shop = useShop(); const s = shop.data;
  const [supplier, setSupplier] = useState(null);
  const [invNo, setInvNo] = useState(''); const [date, setDate] = useState(today());
  const [docType, setDocType] = useState('gst'); const [cart, setCart] = useState([]);
  const [method, setMethod] = useState('bank'); const [paid, setPaid] = useState(''); const [updatePrice, setUpdatePrice] = useState(true); const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false); const [top, setTop] = useState(''); const [errs, setErrs] = useState({}); const [created, setCreated] = useState(null);
  const key = useRef(newKey());
  const gst = docType === 'gst';
  const place = supplier?.state_code ?? s?.state_code ?? '27';
  const canCost = can('purchases:read');

  const calc = useMemo(() => (s ? computeDocument(cart.map((c) => ({ qty: num(c.qty), unitPrice: num(c.unit_price), discountPct: num(c.discount_pct), gstRate: Number(c.gst_rate) })), { gst, intraState: place === s.state_code, roundOff: s.round_off_enabled }) : null), [cart, gst, place, s]);
  const grand = calc ? fromPaise(calc.totals.grand_total) : 0;

  const add = (p) => setCart((c) => (c.some((x) => x.product.id === p.id) ? c.map((x) => (x.product.id === p.id ? { ...x, qty: String(num(x.qty) + 1) } : x))
    : [...c, { product: p, qty: '1', unit_price: String(p.purchase_price ?? ''), discount_pct: '', gst_rate: String(p.gst_rate) }]));
  const upd = (id, patch) => setCart((c) => c.map((x) => (x.product.id === id ? { ...x, ...patch } : x)));

  const save = async () => {
    const e = {};
    if (!supplier) e.supplier = t('val.required');
    if (!cart.length) e._ = t('val.no_items');
    cart.forEach((c) => { if (!(num(c.qty) > 0) || c.unit_price === '' || num(c.unit_price) < 0) e[c.product.id] = t('val.positive'); });
    if (num(paid) > grand + 1e-9) e.paid = t('val.max_amount', { max: f.amount(grand) });
    if (cart.length && grand <= 0) e._ = t('val.invalid_total');
    setErrs(e); setTop('');
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const r = await api.post('/purchases', {
        supplier_id: supplier.id, supplier_invoice_no: invNo.trim(), invoice_date: date, doc_type: docType, place_of_supply: place,
        items: cart.map((c) => ({ product_id: c.product.id, qty: num(c.qty), unit_price: num(c.unit_price), discount_pct: num(c.discount_pct), gst_rate: gst ? Number(c.gst_rate) : undefined })),
        payment_method: method, amount_paid: toPaise(num(paid)) / 100, update_purchase_price: updatePrice, notes,
      }, { key: key.current });
      toast.success(t('purch.created', { no: r.purchase_no })); setCreated(r.id);
    } catch (err) {
      const fe = fieldErrors(t, err); setErrs((x) => ({ ...x, ...(fe.supplier_invoice_no ? { inv: t('purch.dup_invoice') } : {}) })); setTop(errorText(t, err));
    }
    setBusy(false);
  };
  if (shop.loading && !s) return <Spinner />;
  if (shop.error) return <ErrorBox error={shop.error} onRetry={shop.reload} />;
  const rates = [...GST_RATES, ...LEGACY_GST_RATES];
  return (
    <>
      <PageHeader title={t('purch.new')} />
      {top && <Alert tone="error">{top}</Alert>}
      <div className="split">
        <Card>
          <div className="form-grid mb">
            <Field label={t('purch.supplier')} error={errs.supplier} className="span2"><PartyPicker kind="supplier" value={supplier} onChange={setSupplier} placeholder={t('purch.pick_supplier')} /></Field>
            <Field label={t('purch.supplier_invoice')} error={errs.inv} optional>{(id) => <Input id={id} value={invNo} onChange={(e) => setInvNo(e.target.value)} maxLength={60} />}</Field>
            <Field label={t('purch.date')}>{(id) => <Input id={id} type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />}</Field>
            <Field label={t('sale.doc_type')}>{(id) => <Select id={id} value={docType} onChange={(e) => setDocType(e.target.value)}><option value="gst">{t('sale.gst_invoice')}</option><option value="non_gst">{t('sale.non_gst')}</option></Select>}</Field>
          </div>
          <Autocomplete placeholder={t('sale.search_product')} fetcher={async (q) => (await api.get(`/products/search?q=${encodeURIComponent(q)}`)).items} onPick={add}
            renderItem={(p) => <><span><strong>{p.name}</strong> <span className="muted">{[p.product_code, p.brand, p.part_number].filter(Boolean).join(' · ')}</span></span><span className="sub">{t('prod.stock')}: {f.num(p.stock_qty)}</span></>} />
          <div className="mt">
            {cart.length === 0 ? <Empty icon="📦">{t('purch.empty')}</Empty> : (
              <div className="table-wrap"><table className="table stack">
                <thead><tr><th>{t('sale.item')}</th><th className="r">{t('sale.qty')}</th><th className="r">{t('purch.cost')}</th><th className="r">{t('sale.disc')}</th>{gst && <th className="r">{t('sale.gst_pct')}</th>}<th className="r">{t('sale.line_total')}</th><th /></tr></thead>
                <tbody>{cart.map((c, i) => (
                  <tr key={c.product.id}>
                    <td data-label={t('sale.item')}><strong>{c.product.name}</strong><div className="sub">{c.product.product_code}</div>{errs[c.product.id] && <div className="err">{errs[c.product.id]}</div>}</td>
                    <td data-label={t('sale.qty')} className="r"><NumInput className="cart-input" value={c.qty} onChange={(v) => upd(c.product.id, { qty: v })} step="any" aria-label={t('sale.qty')} /></td>
                    <td data-label={t('purch.cost')} className="r"><NumInput className="cart-input wide" value={c.unit_price} onChange={(v) => upd(c.product.id, { unit_price: v })} step="0.01" aria-label={t('purch.cost')} /></td>
                    <td data-label={t('sale.disc')} className="r"><NumInput className="cart-input" value={c.discount_pct} onChange={(v) => upd(c.product.id, { discount_pct: v })} step="0.01" placeholder="0" aria-label={t('sale.disc')} /></td>
                    {gst && <td data-label={t('sale.gst_pct')} className="r"><select className="input input-sm" value={c.gst_rate} onChange={(e) => upd(c.product.id, { gst_rate: e.target.value })} aria-label={t('sale.gst_pct')}>{rates.map((r) => <option key={r} value={r}>{r}%</option>)}</select></td>}
                    <td data-label={t('sale.line_total')} className="r num"><strong>{f.amount(calc ? fromPaise(calc.lines[i].total) : 0)}</strong></td>
                    <td className="r"><Button size="sm" variant="ghost" onClick={() => setCart(cart.filter((x) => x.product.id !== c.product.id))} aria-label={t('common.delete')}>✕</Button></td>
                  </tr>))}</tbody></table></div>
            )}
            {errs._ && <div className="err mt">{errs._}</div>}
          </div>
        </Card>
        <div className="sumbar"><Card>
          <table className="totals"><tbody>
            <tr><td>{t('sale.subtotal')}</td><td>{f.amount(fromPaise(calc?.totals.subtotal ?? 0))}</td></tr>
            {calc?.totals.discount > 0 && <tr><td>{t('sale.discount')}</td><td>- {f.amount(fromPaise(calc.totals.discount))}</td></tr>}
            {gst && <tr><td>{t('sale.taxable')}</td><td>{f.amount(fromPaise(calc?.totals.taxable ?? 0))}</td></tr>}
            {gst && calc?.totals.cgst > 0 && <><tr><td>{t('sale.cgst')}</td><td>{f.amount(fromPaise(calc.totals.cgst))}</td></tr><tr><td>{t('sale.sgst')}</td><td>{f.amount(fromPaise(calc.totals.sgst))}</td></tr></>}
            {gst && calc?.totals.igst > 0 && <tr><td>{t('sale.igst')}</td><td>{f.amount(fromPaise(calc.totals.igst))}</td></tr>}
            {calc && calc.totals.round_off !== 0 && <tr><td>{t('sale.round_off')}</td><td>{f.amount(fromPaise(calc.totals.round_off))}</td></tr>}
            <tr className="grand"><td>{t('sale.grand_total')}</td><td>{f.money(grand)}</td></tr>
          </tbody></table>
          <div className="form-grid mt" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Field label={t('sale.pay_method')}>{(id) => <MethodSelect id={id} value={method} onChange={setMethod} />}</Field>
            <Field label={t('purch.paid_now')} error={errs.paid}>{(id) => <NumInput id={id} value={paid} onChange={setPaid} step="0.01" placeholder="0" />}</Field>
          </div>
          <p className="mt">{num(paid) < grand ? <Badge tone="red">{t('purch.balance')}: {f.money(Math.max(0, grand - num(paid)))}</Badge> : <Badge tone="green">{t('st.paid')}</Badge>}</p>
          {canCost && <label className="check mt"><input type="checkbox" checked={updatePrice} onChange={(e) => setUpdatePrice(e.target.checked)} />{t('purch.update_price')}</label>}
          <Field label={t('common.notes')} optional className="mt">{(id) => <Input id={id} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}</Field>
          <div className="mobile-pay mt"><Button variant="gold" size="lg" loading={busy} disabled={!cart.length} onClick={save} style={{ width: '100%' }}>{t('purch.save')} · {f.money(grand)}</Button></div>
        </Card></div>
      </div>
      {created && <DocDetailModal kind="purchase" id={created} onClose={() => nav('/purchases')} />}
    </>
  );
}
