import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useList } from '../hooks.js';
import { useFmt, useT } from '../i18n/index.jsx';
import { DataTable, ErrorBox, Input, PageHeader, Pagination, SearchBox, Tabs, Money } from '../ui/index.jsx';

function ReturnList({ kind }) {
  const t = useT(); const f = useFmt(); const nav = useNavigate();
  const list = useList(`/returns/${kind}`, { sort: 'date', dir: 'desc' });
  const p = list.params;
  return (
    <>
      <div className="toolbar">
        <SearchBox value={p.q} onChange={(q) => list.set({ q })} placeholder={t('ret.search_ph')} />
        <label className="row gap-s"><span className="muted">{t('common.from')}</span><Input type="date" value={p.from ?? ''} onChange={(e) => list.set({ from: e.target.value })} style={{ width: 'auto' }} /></label>
        <label className="row gap-s"><span className="muted">{t('common.to')}</span><Input type="date" value={p.to ?? ''} onChange={(e) => list.set({ to: e.target.value })} style={{ width: 'auto' }} /></label>
      </div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <><DataTable rows={list.data?.items} loading={list.loading} sort={p.sort} dir={p.dir} onSort={list.sortBy}
          onRowClick={(r) => nav(`/${kind === 'sales' ? 'sales' : 'purchases'}?open=${r.doc_id}`)}
          columns={[
            { key: 'return_no', label: t('ret.no'), sortKey: 'number', render: (r) => <><strong className="nowrap">{r.return_no}</strong><div className="sub">{f.date(r.return_date)}</div></> },
            { key: 'doc_no', label: t('ret.original'), render: (r) => <>{r.doc_no}<div className="sub">{r.party_name}</div></> },
            { key: 'reason', label: t('common.reason') },
            { key: 'return_total', label: t('ret.value'), sortKey: 'total', align: 'right', render: (r) => <Money v={r.return_total} /> },
            { key: 'refund_amount', label: t('ret.refund'), align: 'right', render: (r) => (r.refund_amount > 0 ? f.amount(r.refund_amount) : '—') },
            { key: 'pdf', label: '', render: (r) => (kind === 'sales' ? <a href={`/api/returns/sales/${r.id}/pdf?lang=en`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{t('ret.credit_note_pdf')}</a> : null) },
          ]} />
          <Pagination data={list.data} onPage={(page) => list.set({ page })} onPageSize={(pageSize) => list.set({ pageSize })} /></>
      )}
    </>
  );
}

export default function Returns() {
  const { can } = useAuth(); const t = useT();
  const tabs = [...(can('sales:read') ? [{ key: 'sales', label: t('ret.sales') }] : []), ...(can('purchases:read') ? [{ key: 'purchases', label: t('ret.purchases') }] : [])];
  const [tab, setTab] = useState(tabs[0].key);
  return (<><PageHeader title={t('ret.title')} />{tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}<ReturnList key={tab} kind={tab} /></>);
}
