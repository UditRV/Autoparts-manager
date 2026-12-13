import { useEffect, useMemo, useRef, useState } from 'react';
import { api, newKey } from '../api.js';
import { useFmt, useT, errorText } from '../i18n/index.jsx';
import { Alert, Button, Card, Empty, Field, Input, NumInput, PageHeader, Spinner, ErrorBox, useConfirm, useToast, Badge } from '../ui/index.jsx';
import { Autocomplete, MethodSelect, PartyPicker, StateSelect } from '../components.jsx';
import { DocDetailModal } from '../docs.jsx';
import { useShop } from '../lib/useShop.js';
import { computeDocument, fromPaise, toPaise } from '@apm/shared';

const num = (v) => (v === '' || v == null ? 0 : Number(v));

export default function Billing() {
  const t = useT(); const f = useFmt(); const toast = useToast(); const confirm = useConfirm();
  const shop = useShop();
  const [cart, setCart] = useState([]);
  const [customer, setCustomer] = useState(null);
  const [walkIn, setWalkIn] = useState('');
  const [docType, setDocType] = useState(null);
  const [inclusive, setInclusive] = useState(null);
  const [place, setPlace] = useState(null);
  const [method, setMethod] = useState('cash');
  const [received, setReceived] = useState('');
  const [receivedEdited, setReceivedEdited] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [top, setTop] = useState('');
  const [errs, setErrs] = useState({});
  const [created, setCreated] = useState(null);
  const key = useRef(newKey());
  const scanRef = useRef(null);

  const s = shop.data;
  const effDoc = docType ?? (s?.gstin ? 'gst' : 'non_gst');
  const effIncl = inclusive ?? s?.default_price_inclusive ?? false;
  const effPlace = place ?? customer?.state_code ?? s?.state_code ?? '27';
  const gst = effDoc === 'gst';

  const calc = useMemo(() => {
    if (!s) return null;
    return computeDocument(cart.map((c) => ({ qty: num(c.qty), unitPrice: num(c.unit_price), discountPct: num(c.discount_pct), gstRate: Number(c.product.gst_rate) })),
      { gst, intraState: effPlace === s.state_code, priceIncludesTax: gst && effIncl, roundOff: s.round_off_enabled });
  }, [cart, gst, effPlace, effIncl, s]);
  const grand = calc ? fromPaise(calc.totals.grand_total) : 0;
  const paid = receivedEdited ? received : (cart.length ? grand : '');
  const paidNum = num(paid);
  const balance = Math.max(0, Math.round((grand - paidNum) * 100) / 100);

  useEffect(() => { const h = (e) => { if (cart.length && !created) { e.preventDefault(); e.returnValue = ''; } }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [cart.length, created]);

  const addProduct = (p) => {
    setTop('');
    setCart((c) => {
      const i = c.findIndex((x) => x.product.id === p.id);
      if (i >= 0) return c.map((x, k) => (k === i ? { ...x, qty: String(num(x.qty) + 1) } : x));
      return [...c, { product: p, qty: '1', unit_price: String(p.selling_price), discount_pct: '' }];
    });
    setTimeout(() => scanRef.current?.focus(), 0);
  };
  const upd = (id, patch) => setCart((c) => c.map((x) => (x.product.id === id ? { ...x, ...patch } : x)));
  const del = (id) => setCart((c) => c.filter((x) => x.product.id !== id));

  const onEnter = async (text) => {
    try { addProduct(await api.get(`/products/lookup?code=${encodeURIComponent(text)}`)); return true; } catch { return false; }
  };

  const validate = () => {
    const e = {};
    if (!cart.length) e._ = t('val.no_items');
    cart.forEach((c) => {
      const q = num(c.qty);
      if (!(q > 0)) e[c.product.id] = t('val.positive'); else if (q > c.product.stock_qty) e[c.product.id] = t('val.max_stock', { n: f.num(c.product.stock_qty) });
      else if (num(c.unit_price) < 0 || c.unit_price === '') e[c.product.id] = t('val.nonneg');
    });
    if (calc && calc.totals.grand_total <= 0 && cart.length) e._ = t('val.invalid_total');
    if (paidNum < 0 || paidNum > grand + 1e-9) e.received = t('val.max_amount', { max: f.amount(grand) });
    else if (balance > 0 && !customer) e.received = t('val.pick_customer_credit');
    return e;
  };

  const reset = () => { setCart([]); setCustomer(null); setWalkIn(''); setDocType(null); setInclusive(null); setPlace(null); setReceived(''); setReceivedEdited(false); setNotes(''); setErrs({}); setTop(''); key.current = newKey(); setCreated(null); setTimeout(() => scanRef.current?.focus(), 50); };

  const save = async () => {
    const e = validate(); setErrs(e); setTop('');
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const body = {
        customer_id: customer?.id ?? null, customer_name: customer ? undefined : walkIn.trim(), doc_type: effDoc, place_of_supply: effPlace, price_includes_tax: gst ? effIncl : false,
        items: cart.map((c) => ({ product_id: c.product.id, qty: num(c.qty), unit_price: num(c.unit_price), discount_pct: num(c.discount_pct) })),
        payment_method: method, amount_received: toPaise(paidNum) / 100, notes,
      };
      const sale = await api.post('/sales', body, { key: key.current });
      toast.success(t('sale.created', { no: sale.invoice_no }));
      setCreated(sale.id);
    } catch (err) {
      setTop(errorText(t, err));
      if (err.code === 'INSUFFICIENT_STOCK' && Array.isArray(err.details)) setErrs(Object.fromEntries(err.details.map((d) => [d.product_id, t('val.max_stock', { n: f.num(d.available) })])));
      setBusy(false); return;
    }
    setBusy(false);
  };

  if (shop.loading && !s) return <Spinner />;
  if (shop.error) return <ErrorBox error={shop.error} onRetry={shop.reload} />;

  const totals = calc?.totals;
  return (
    <>
      <PageHeader title={t('sale.new')}>
        {cart.length > 0 && <Button variant="ghost" onClick={async () => { if (await confirm({ title: t('sale.clear'), message: t('misc.confirm_leave'), danger: true })) reset(); }}>{t('sale.clear')}</Button>}
      </PageHeader>
      {top && <Alert tone="error">{top}</Alert>}
      <div className="split">
        <div>
          <Card>
            <Autocomplete inputRef={scanRef} autoFocus placeholder={t('sale.scan')} fetcher={async (q) => (await api.get(`/products/search?q=${encodeURIComponent(q)}`)).items}
              onEnter={onEnter} itemDisabled={(p) => p.stock_qty <= 0}
              renderItem={(p) => <><span><strong>{p.name}</strong> <span className="muted">{[p.product_code, p.brand, p.part_number].filter(Boolean).join(' · ')}</span>{p.vehicle_compatibility && <div className="sub muted">{p.vehicle_compatibility}</div>}</span><span style={{ textAlign: 'right' }}><strong>{f.money(p.selling_price)}</strong><div className="sub">{p.stock_qty > 0 ? t('sale.available', { n: f.num(p.stock_qty) }) : t('prod.out')}</div></span></>} onPick={addProduct} />
            <div className="mt">
              {cart.length === 0 ? <Empty icon="🛒">{t('sale.empty')}</Empty> : (
                <div className="table-wrap"><table className="table stack">
                  <thead><tr><th>{t('sale.item')}</th><th className="r">{t('sale.qty')}</th><th className="r">{t('sale.rate')}</th><th className="r">{t('sale.disc')}</th>{gst && <th className="r">{t('sale.gst_pct')}</th>}<th className="r">{t('sale.line_total')}</th><th /></tr></thead>
                  <tbody>{cart.map((c, i) => {
                    const l = calc?.lines[i]; const err = errs[c.product.id];
                    return (
                      <tr key={c.product.id}>
                        <td data-label={t('sale.item')}><strong>{c.product.name}</strong><div className="sub">{c.product.product_code} · {t('sale.available', { n: f.num(c.product.stock_qty) })}</div>{err && <div className="err">{err}</div>}</td>
                        <td data-label={t('sale.qty')} className="r"><NumInput className="cart-input" value={c.qty} onChange={(v) => upd(c.product.id, { qty: v })} step="any" aria-label={t('sale.qty')} /></td>
                        <td data-label={t('sale.rate')} className="r"><NumInput className="cart-input wide" value={c.unit_price} onChange={(v) => upd(c.product.id, { unit_price: v })} step="0.01" aria-label={t('sale.rate')} /></td>
                        <td data-label={t('sale.disc')} className="r"><NumInput className="cart-input" value={c.discount_pct} onChange={(v) => upd(c.product.id, { discount_pct: v })} step="0.01" placeholder="0" aria-label={t('sale.disc')} /></td>
                        {gst && <td data-label={t('sale.gst_pct')} className="r">{c.product.gst_rate}%</td>}
                        <td data-label={t('sale.line_total')} className="r num"><strong>{f.amount(l ? fromPaise(l.total) : 0)}</strong></td>
                        <td className="r"><Button size="sm" variant="ghost" onClick={() => del(c.product.id)} aria-label={t('common.delete')}>✕</Button></td>
                      </tr>
                    );
                  })}</tbody></table></div>
              )}
              {errs._ && <div className="err mt">{errs._}</div>}
            </div>
          </Card>
        </div>
        <div className="sumbar">
          <Card>
            <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
              <Field label={t('sale.customer')}>
                <PartyPicker kind="customer" value={customer} onChange={(c) => { setCustomer(c); setPlace(null); }} placeholder={t('sale.pick_customer')} />
              </Field>
              {!customer && <Field label={t('sale.walk_in_name')} optional>{(id) => <Input id={id} value={walkIn} onChange={(e) => setWalkIn(e.target.value)} maxLength={150} />}</Field>}
              <Field label={t('sale.doc_type')}>
                {(id) => <select id={id} className="input" value={effDoc} onChange={(e) => setDocType(e.target.value)}><option value="gst" disabled={!s?.gstin}>{t('sale.gst_invoice')}</option><option value="non_gst">{t('sale.non_gst')}</option></select>}
              </Field>
              {!s?.gstin && <Alert tone="warn">{t('set.gst_warning')}</Alert>}
              {gst && <label className="check"><input type="checkbox" checked={effIncl} onChange={(e) => setInclusive(e.target.checked)} />{t('sale.incl_tax')}</label>}
              {gst && <Field label={t('sale.place')}>{(id) => <StateSelect id={id} value={effPlace} onChange={setPlace} />}</Field>}
            </div>
            <table className="totals mt"><tbody>
              <tr><td>{t('sale.subtotal')}</td><td>{f.amount(fromPaise(totals?.subtotal ?? 0))}</td></tr>
              {totals?.discount > 0 && <tr><td>{t('sale.discount')}</td><td>- {f.amount(fromPaise(totals.discount))}</td></tr>}
              {gst && <tr><td>{t('sale.taxable')}</td><td>{f.amount(fromPaise(totals?.taxable ?? 0))}</td></tr>}
              {gst && totals?.cgst > 0 && <><tr><td>{t('sale.cgst')}</td><td>{f.amount(fromPaise(totals.cgst))}</td></tr><tr><td>{t('sale.sgst')}</td><td>{f.amount(fromPaise(totals.sgst))}</td></tr></>}
              {gst && totals?.igst > 0 && <tr><td>{t('sale.igst')}</td><td>{f.amount(fromPaise(totals.igst))}</td></tr>}
              {totals?.round_off !== 0 && totals && <tr><td>{t('sale.round_off')}</td><td>{f.amount(fromPaise(totals.round_off))}</td></tr>}
              <tr className="grand"><td>{t('sale.grand_total')}</td><td>{f.money(grand)}</td></tr>
            </tbody></table>
            <div className="form-grid mt" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <Field label={t('sale.pay_method')}>{(id) => <MethodSelect id={id} value={method} onChange={setMethod} />}</Field>
              <Field label={t('sale.received')} error={errs.received}>{(id) => <NumInput id={id} value={paid} onChange={(v) => { setReceived(v); setReceivedEdited(true); }} step="0.01" />}</Field>
            </div>
            <div className="row mt" style={{ justifyContent: 'space-between' }}>
              <span>{balance > 0 ? <Badge tone="red">{t('sale.balance')}: {f.money(balance)}</Badge> : cart.length ? <Badge tone="green">{t('st.paid')}</Badge> : null}</span>
              <span className="pay-quick"><Button size="sm" variant="ghost" onClick={() => setReceivedEdited(false)}>{t('sale.full_paid')}</Button><Button size="sm" variant="ghost" onClick={() => { setReceived('0'); setReceivedEdited(true); }}>{t('st.credit')}</Button></span>
            </div>
            <Field label={t('common.notes')} optional className="mt">{(id) => <Input id={id} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}</Field>
            <div className="mobile-pay mt"><Button variant="gold" size="lg" loading={busy} disabled={!cart.length} onClick={save} style={{ width: '100%' }}>{busy ? t('sale.saving') : `${t('sale.save')} · ${f.money(grand)}`}</Button></div>
          </Card>
        </div>
      </div>
      {created && <DocDetailModal kind="sale" id={created} onClose={reset} />}
    </>
  );
}
