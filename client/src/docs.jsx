import { useMemo, useRef, useState } from 'react';
import { api, newKey } from './api.js';
import { useAuth } from './auth.jsx';
import { useFetch } from './hooks.js';
import { useFmt, useT, errorText } from './i18n/index.jsx';
import { Alert, Badge, Button, Card, DataTable, ErrorBox, Field, Input, Modal, NumInput, Spinner, StatusBadge, Money, useToast } from './ui/index.jsx';
import { MethodSelect, PayModal } from './components.jsx';
import { proportionalReturn, toPaise, fromPaise, toMilli } from '@apm/shared';

export const KIND = {
  sale: { base: '/sales', number: 'invoice_no', party: 'customer_name', paid: 'amount_received', refunded: 'refunded_total', payPerm: 'payments:customer', retPerm: 'returns:sales' },
  purchase: { base: '/purchases', number: 'purchase_no', party: 'supplier_name', paid: 'amount_paid', refunded: 'refund_received', payPerm: 'payments:supplier', retPerm: 'returns:purchases' },
};

export function ReturnModal({ kind, doc, onClose, onDone }) {
  const t = useT(); const f = useFmt(); const toast = useToast(); const K = KIND[kind];
  const key = useRef(newKey());
  const [qty, setQty] = useState({}); const [restock, setRestock] = useState({}); const [reason, setReason] = useState('');
  const [refund, setRefund] = useState(''); const [method, setMethod] = useState('cash'); const [top, setTop] = useState(''); const [errs, setErrs] = useState({}); const [busy, setBusy] = useState(false);

  const prev = useMemo(() => {
    const m = new Map();
    for (const r of doc.returns) for (const it of r.items ?? []) {
      const k = kind === 'sale' ? it.sale_item_id : it.purchase_item_id;
      const e = m.get(k) ?? { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
      e.taxable += toPaise(it.taxable_value); e.cgst += toPaise(it.cgst); e.sgst += toPaise(it.sgst); e.igst += toPaise(it.igst); m.set(k, e);
    }
    return m;
  }, [doc, kind]);
  const lines = doc.items.map((it) => ({ it, remaining: Number((it.qty - it.returned_qty).toFixed(3)) })).filter((x) => x.remaining > 0);

  const est = useMemo(() => {
    let total = 0; let all = true; let any = false;
    for (const { it, remaining } of lines) {
      const q = Number(qty[it.id] || 0);
      if (q > 0) any = true;
      if (toMilli(q) !== toMilli(remaining)) all = false;
      if (q <= 0 || q > remaining) continue;
      const r = proportionalReturn({ qty: it.qty, returnedQty: it.returned_qty, retQty: q, line: { taxable: toPaise(it.taxable_value), cgst: toPaise(it.cgst), sgst: toPaise(it.sgst), igst: toPaise(it.igst) }, returnedSoFar: prev.get(it.id) ?? { taxable: 0, cgst: 0, sgst: 0, igst: 0 } });
      if (r) total += r.total;
    }
    const cap = toPaise(doc.grand_total) - toPaise(doc.return_total);
    const fully = any && all && lines.length === lines.filter(({ it }) => Number(qty[it.id] || 0) > 0).length;
    const value = fully ? cap : Math.min(total, cap);
    const credit = Math.max(0, -(toPaise(doc.balance_due) - value));
    return { value: fromPaise(value), credit: fromPaise(credit), any };
  }, [qty, lines, prev, doc]);

  const submit = async () => {
    const e = {}; const items = [];
    for (const { it, remaining } of lines) {
      const q = Number(qty[it.id] || 0);
      if (q < 0) e[it.id] = t('val.nonneg'); else if (q > remaining) e[it.id] = t('err.RETURN_EXCEEDS'); else if (q > 0) items.push({ item_id: it.id, qty: q, ...(kind === 'sale' ? { restock: restock[it.id] !== false } : {}) });
    }
    setErrs(e);
    if (Object.keys(e).length) return;
    if (!items.length) return setTop(t('val.no_items'));
    const ra = Number(refund || 0);
    if (ra > est.credit + 1e-9) return setTop(t('err.OVERPAYMENT', { max: f.amount(est.credit) }));
    setBusy(true); setTop('');
    try {
      await api.post(`${K.base}/${doc.id}/returns`, { items, reason, refund_amount: ra, ...(ra > 0 ? { refund_method: method } : {}) }, { key: key.current });
      toast.success(t(kind === 'sale' ? 'sale.return_saved' : 'purch.return_saved')); onDone();
    } catch (err) { setTop(errorText(t, err)); setBusy(false); }
  };
  return (
    <Modal title={t(kind === 'sale' ? 'sale.return_items' : 'purch.return')} size="lg" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} onClick={submit}>{t('common.save')}</Button></>}>
      {top && <Alert tone="error">{top}</Alert>}
      <DataTable rows={lines} rowKey={(x) => x.it.id} columns={[
        { key: 'n', label: t('sale.item'), render: ({ it }) => <><strong>{it.product_name}</strong><div className="sub">{it.product_code}</div></> },
        { key: 'r', label: t('ret.col_remaining'), align: 'right', render: ({ it, remaining }) => `${f.num(remaining)} / ${f.num(it.qty)}` },
        { key: 'q', label: t('sale.return_qty'), align: 'right', render: ({ it, remaining }) => <Field error={errs[it.id]}><input className="input num-in cart-input" type="number" min="0" max={remaining} step="any" value={qty[it.id] ?? ''} onChange={(e) => setQty({ ...qty, [it.id]: e.target.value })} aria-label={t('sale.return_qty')} /></Field> },
        ...(kind === 'sale' ? [{ key: 's', label: t('sale.restock'), render: ({ it }) => <input type="checkbox" checked={restock[it.id] !== false} onChange={(e) => setRestock({ ...restock, [it.id]: e.target.checked })} aria-label={t('sale.restock')} /> }] : []),
      ]} />
      <div className="form-grid mt">
        <Field label={t('common.reason')} optional className="full">{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('ret.reason_ph')} maxLength={300} />}</Field>
        <div className="full"><strong>{t('ret.value')}: <Money v={est.value} /></strong></div>
        {est.credit > 0 && (
          <>
            <Field label={`${t('sale.refund_now')} (${t('pay.max', { max: f.amount(est.credit) })})`}>{(id) => <NumInput id={id} value={refund} onChange={setRefund} step="0.01" />}</Field>
            <Field label={t('sale.refund_method')}>{(id) => <MethodSelect id={id} value={method} onChange={setMethod} />}</Field>
          </>
        )}
      </div>
    </Modal>
  );
}

export function DocDetailModal({ kind, id, onClose, onChanged }) {
  const { can } = useAuth(); const t = useT(); const f = useFmt(); const toast = useToast();
  const K = KIND[kind];
  const { data: d, loading, error, reload } = useFetch(`${K.base}/${id}`);
  const [modal, setModal] = useState(null);
  const changed = () => { setModal(null); reload(); onChanged?.(); };
  const canPay = can(K.payPerm); const canRet = can(K.retPerm);
  const remainingAny = d?.items.some((i) => i.qty - i.returned_qty > 0);
  const post = (path) => async (body, key) => { await api.post(`${K.base}/${id}/${path}`, body, { key }); toast.success(t(path === 'payments' ? 'sale.payment_saved' : 'sale.refund_saved')); changed(); };
  const paidNet = d ? d[K.paid] - d[K.refunded] : 0;
  return (
    <Modal title={d ? `${d[K.number]}` : t('common.loading')} size="xl" onClose={onClose}
      footer={d && (
        <>
          {kind === 'sale' && <><a href={`/api/sales/${id}/pdf?lang=en`} target="_blank" rel="noreferrer"><Button variant="ghost">{t('sale.pdf_en')}</Button></a><a href={`/api/sales/${id}/pdf?lang=mr`} target="_blank" rel="noreferrer"><Button variant="ghost">{t('sale.pdf_mr')}</Button></a></>}
          {canRet && remainingAny && <Button variant="ghost" onClick={() => setModal('return')}>{t(kind === 'sale' ? 'sale.return_items' : 'purch.return')}</Button>}
          {canPay && d.balance_due < 0 && <Button variant="gold" onClick={() => setModal('refund')}>{t(kind === 'sale' ? 'sale.refund' : 'purch.refund')}</Button>}
          {canPay && d.balance_due > 0 && <Button variant="gold" onClick={() => setModal('pay')}>{t(kind === 'sale' ? 'sale.receive' : 'purch.pay')}</Button>}
        </>
      )}>
      {loading && !d ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} /> : (
        <>
          <div className="two-col">
            <dl className="kv">
              <dt>{t('common.date')}</dt><dd>{f.date(d.invoice_date)}</dd>
              <dt>{kind === 'sale' ? t('sale.customer') : t('purch.supplier')}</dt><dd>{d[K.party]}{d.customer_phone ? ` · ${d.customer_phone}` : ''}</dd>
              {kind === 'purchase' && d.supplier_invoice_no && <><dt>{t('purch.supplier_invoice')}</dt><dd>{d.supplier_invoice_no}</dd></>}
              <dt>{t('common.status')}</dt><dd><StatusBadge status={d.payment_status} /> {kind === 'sale' && <Badge tone="blue">{d.doc_type === 'gst' ? t('sale.tax_invoice') : t('sale.bill_of_supply')}</Badge>}</dd>
              {d.created_by_name && <><dt>{t('common.created_by')}</dt><dd>{d.created_by_name} · {f.dateTime(d.created_at)}</dd></>}
              {d.notes && <><dt>{t('common.notes')}</dt><dd>{d.notes}</dd></>}
            </dl>
            <table className="totals"><tbody>
              <tr><td>{t('sale.subtotal')}</td><td>{f.amount(d.subtotal)}</td></tr>
              {d.discount_total > 0 && <tr><td>{t('sale.discount')}</td><td>- {f.amount(d.discount_total)}</td></tr>}
              <tr><td>{t('sale.taxable')}</td><td>{f.amount(d.taxable_total)}</td></tr>
              {d.cgst_total > 0 && <><tr><td>{t('sale.cgst')}</td><td>{f.amount(d.cgst_total)}</td></tr><tr><td>{t('sale.sgst')}</td><td>{f.amount(d.sgst_total)}</td></tr></>}
              {d.igst_total > 0 && <tr><td>{t('sale.igst')}</td><td>{f.amount(d.igst_total)}</td></tr>}
              {d.round_off !== 0 && <tr><td>{t('sale.round_off')}</td><td>{f.amount(d.round_off)}</td></tr>}
              <tr className="grand"><td>{t('sale.grand_total')}</td><td>{f.money(d.grand_total)}</td></tr>
              {d.return_total > 0 && <tr><td>{t('sale.credit_note')}</td><td>- {f.amount(d.return_total)}</td></tr>}
              <tr><td>{t(kind === 'sale' ? 'sale.received' : 'purch.paid_now')}</td><td>{f.amount(paidNet)}</td></tr>
              {d.balance_due > 0 && <tr><td><strong>{t(kind === 'sale' ? 'sale.balance' : 'purch.balance')}</strong></td><td><strong style={{ color: 'var(--bad)' }}>{f.money(d.balance_due)}</strong></td></tr>}
              {d.balance_due < 0 && <tr><td><strong>{t(kind === 'sale' ? 'sale.credit_due' : 'purch.credit_due')}</strong></td><td><strong style={{ color: 'var(--ok)' }}>{f.money(-d.balance_due)}</strong></td></tr>}
            </tbody></table>
          </div>
          <h3 className="mt mb">{t('sale.item')}</h3>
          <DataTable rows={d.items} columns={[
            { key: 'n', label: t('sale.item'), render: (i) => <><strong>{i.product_name}</strong><div className="sub">{i.product_code}{i.hsn_code ? ` · HSN ${i.hsn_code}` : ''}</div></> },
            { key: 'qty', label: t('common.qty'), align: 'right', render: (i) => `${f.num(i.qty)} ${i.unit}${i.returned_qty > 0 ? ` (${t('sale.returned_qty')} ${f.num(i.returned_qty)})` : ''}` },
            { key: 'unit_price', label: t('sale.rate'), align: 'right', render: (i) => f.amount(i.unit_price) },
            { key: 'discount_pct', label: t('sale.disc'), align: 'right', render: (i) => (i.discount_pct ? `${i.discount_pct}%` : '—') },
            { key: 'gst_rate', label: t('sale.gst_pct'), align: 'right', render: (i) => `${i.gst_rate}%` },
            { key: 'line_total', label: t('common.amount'), align: 'right', render: (i) => f.amount(i.line_total) },
          ]} />
          {d.payments.length > 0 && <><h3 className="mt mb">{t('sale.payments')}</h3><DataTable rows={d.payments} columns={[
            { key: 'paid_at', label: t('common.date'), render: (p) => f.dateTime(p.paid_at) },
            { key: 'kind', label: t('pay.kind'), render: (p) => <Badge tone={p.kind.endsWith('refund') ? 'amber' : 'green'}>{t(`pay.k.${p.kind}`)}</Badge> },
            { key: 'method', label: t('common.method'), render: (p) => t(`pay.${p.method}`) },
            { key: 'reference_no', label: t('common.reference') },
            { key: 'amount', label: t('common.amount'), align: 'right', render: (p) => f.amount(p.amount) },
          ]} /></>}
          {d.returns.length > 0 && <><h3 className="mt mb">{t('sale.returns')}</h3><DataTable rows={d.returns} columns={[
            { key: 'return_no', label: t('ret.no'), render: (r) => <strong>{r.return_no}</strong> },
            { key: 'return_date', label: t('common.date'), render: (r) => f.date(r.return_date) },
            { key: 'reason', label: t('common.reason') },
            { key: 'return_total', label: t('ret.value'), align: 'right', render: (r) => f.amount(r.return_total) },
            { key: 'pdf', label: '', render: (r) => (kind === 'sale' ? <a href={`/api/returns/sales/${r.id}/pdf?lang=en`} target="_blank" rel="noreferrer">PDF</a> : null) },
          ]} /></>}
        </>
      )}
      {modal === 'pay' && <PayModal title={t(kind === 'sale' ? 'sale.receive' : 'purch.pay')} max={d.balance_due} onSubmit={post('payments')} onClose={() => setModal(null)} />}
      {modal === 'refund' && <PayModal title={t(kind === 'sale' ? 'sale.refund' : 'purch.refund')} max={-d.balance_due} onSubmit={post('refunds')} onClose={() => setModal(null)} />}
      {modal === 'return' && <ReturnModal kind={kind} doc={d} onClose={() => setModal(null)} onDone={changed} />}
    </Modal>
  );
}
