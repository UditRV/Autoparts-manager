import { useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useList } from '../hooks.js';
import { useFmt, useT } from '../i18n/index.jsx';
import { Button, DataTable, ErrorBox, Input, PageHeader, Pagination, SearchBox, Select, StatusBadge, Money } from '../ui/index.jsx';
import { DocDetailModal } from '../docs.jsx';

export default function Sales() {
  const { can } = useAuth(); const t = useT(); const f = useFmt();
  const [sp, setSp] = useSearchParams();
  const list = useList('/sales', { sort: 'date', dir: 'desc' });
  const p = list.params; const open = sp.get('open');
  const cols = [
    { key: 'invoice_no', label: t('sale.invoice_no'), sortKey: 'number', render: (r) => <><strong className="nowrap">{r.invoice_no}</strong><div className="sub">{f.date(r.invoice_date)}</div></> },
    { key: 'customer_name', label: t('sale.customer'), sortKey: 'customer', render: (r) => <>{r.customer_name}<div className="sub">{r.customer_phone}</div></> },
    { key: 'grand_total', label: t('common.total'), sortKey: 'total', align: 'right', render: (r) => <Money v={r.grand_total} /> },
    { key: 'balance_due', label: t('common.balance'), sortKey: 'balance', align: 'right', render: (r) => (r.balance_due > 0 ? <Money v={r.balance_due} className="neg" /> : r.balance_due < 0 ? <span style={{ color: 'var(--ok)' }}>+{f.amount(-r.balance_due)}</span> : '—') },
    { key: 'payment_status', label: t('common.status'), render: (r) => <StatusBadge status={r.payment_status} /> },
  ];
  return (
    <>
      <PageHeader title={t('sale.title')}>{can('sales:write') && <Link to="/billing"><Button variant="gold">＋ {t('sale.new')}</Button></Link>}</PageHeader>
      <div className="toolbar">
        <SearchBox value={p.q} onChange={(q) => list.set({ q })} placeholder={t('sale.search_ph')} />
        <label className="row gap-s"><span className="muted">{t('common.from')}</span><Input type="date" value={p.from ?? ''} onChange={(e) => list.set({ from: e.target.value })} style={{ width: 'auto' }} /></label>
        <label className="row gap-s"><span className="muted">{t('common.to')}</span><Input type="date" value={p.to ?? ''} onChange={(e) => list.set({ to: e.target.value })} style={{ width: 'auto' }} /></label>
        <Select value={p.status ?? ''} onChange={(e) => list.set({ status: e.target.value })} aria-label={t('common.status')}><option value="">{t('common.all')}</option>{['paid', 'partial', 'credit', 'returned'].map((s) => <option key={s} value={s}>{t(`st.${s}`)}</option>)}</Select>
        <Select value={p.doc_type ?? ''} onChange={(e) => list.set({ doc_type: e.target.value })} aria-label={t('sale.doc_type')}><option value="">{t('sale.all_types')}</option><option value="gst">{t('sale.tax_invoice')}</option><option value="non_gst">{t('sale.bill_of_supply')}</option></Select>
        <label className="check"><input type="checkbox" checked={p.due === '1' || p.due === true} onChange={(e) => list.set({ due: e.target.checked ? '1' : '' })} />{t('sale.due_only')}</label>
      </div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <><DataTable rows={list.data?.items} loading={list.loading} columns={cols} sort={p.sort} dir={p.dir} onSort={list.sortBy} onRowClick={(r) => setSp({ open: r.id })} />
          <Pagination data={list.data} onPage={(page) => list.set({ page })} onPageSize={(pageSize) => list.set({ pageSize })} /></>
      )}
      {open && <DocDetailModal kind="sale" id={open} onClose={() => setSp({})} onChanged={list.reload} />}
    </>
  );
}
