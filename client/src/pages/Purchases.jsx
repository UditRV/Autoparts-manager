import { useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useList } from '../hooks.js';
import { useFmt, useT } from '../i18n/index.jsx';
import { Button, DataTable, ErrorBox, Input, PageHeader, Pagination, SearchBox, Select, StatusBadge, Money } from '../ui/index.jsx';
import { DocDetailModal } from '../docs.jsx';

export default function Purchases() {
  const { can } = useAuth(); const t = useT(); const f = useFmt();
  const [sp, setSp] = useSearchParams();
  const list = useList('/purchases', { sort: 'date', dir: 'desc' });
  const p = list.params; const open = sp.get('open');
  const cols = [
    { key: 'purchase_no', label: t('purch.no'), sortKey: 'number', render: (r) => <><strong className="nowrap">{r.purchase_no}</strong><div className="sub">{f.date(r.invoice_date)}</div></> },
    { key: 'supplier_name', label: t('purch.supplier'), sortKey: 'supplier', render: (r) => <>{r.supplier_name}<div className="sub">{r.supplier_invoice_no}</div></> },
    { key: 'grand_total', label: t('common.total'), sortKey: 'total', align: 'right', render: (r) => <Money v={r.grand_total} /> },
    { key: 'balance_due', label: t('purch.balance'), sortKey: 'balance', align: 'right', render: (r) => (r.balance_due > 0 ? <Money v={r.balance_due} /> : r.balance_due < 0 ? <span style={{ color: 'var(--ok)' }}>+{f.amount(-r.balance_due)}</span> : '—') },
    { key: 'payment_status', label: t('common.status'), render: (r) => <StatusBadge status={r.payment_status} /> },
  ];
  return (
    <>
      <PageHeader title={t('purch.title')}>{can('purchases:write') && <Link to="/purchases/new"><Button variant="gold">＋ {t('purch.new')}</Button></Link>}</PageHeader>
      <div className="toolbar">
        <SearchBox value={p.q} onChange={(q) => list.set({ q })} placeholder={t('purch.search_ph')} />
        <label className="row gap-s"><span className="muted">{t('common.from')}</span><Input type="date" value={p.from ?? ''} onChange={(e) => list.set({ from: e.target.value })} style={{ width: 'auto' }} /></label>
        <label className="row gap-s"><span className="muted">{t('common.to')}</span><Input type="date" value={p.to ?? ''} onChange={(e) => list.set({ to: e.target.value })} style={{ width: 'auto' }} /></label>
        <Select value={p.status ?? ''} onChange={(e) => list.set({ status: e.target.value })} aria-label={t('common.status')}><option value="">{t('common.all')}</option>{['paid', 'partial', 'unpaid', 'returned'].map((s) => <option key={s} value={s}>{t(`st.${s}`)}</option>)}</Select>
        <label className="check"><input type="checkbox" checked={p.due === '1' || p.due === true} onChange={(e) => list.set({ due: e.target.checked ? '1' : '' })} />{t('sale.due_only')}</label>
      </div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <><DataTable rows={list.data?.items} loading={list.loading} columns={cols} sort={p.sort} dir={p.dir} onSort={list.sortBy} onRowClick={(r) => setSp({ open: r.id })} />
          <Pagination data={list.data} onPage={(page) => list.set({ page })} onPageSize={(pageSize) => list.set({ pageSize })} /></>
      )}
      {open && <DocDetailModal kind="purchase" id={open} onClose={() => setSp({})} onChanged={list.reload} />}
    </>
  );
}
