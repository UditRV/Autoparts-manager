import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useFetch, useList } from '../hooks.js';
import { useFmt, useT, errorText } from '../i18n/index.jsx';
import { Badge, Button, Card, DataTable, ErrorBox, Modal, PageHeader, Pagination, SearchBox, Spinner, StatusBadge, Money, useToast } from '../ui/index.jsx';
import { PartyModal, PayModal } from '../components.jsx';

function Statement({ kind, id, onClose, onPay }) {
  const t = useT(); const f = useFmt(); const nav = useNavigate(); const { can } = useAuth();
  const isCust = kind === 'customer';
  const { data, loading, error, reload } = useFetch(`/${isCust ? 'customers' : 'suppliers'}/${id}/statement`);
  const party = data?.[kind];
  return (
    <Modal title={party ? `${t('cust.statement')} – ${party.name}` : t('common.loading')} size="xl" onClose={onClose}
      footer={party && party.outstanding > 0 && can(isCust ? 'payments:customer' : 'payments:supplier') && <Button variant="gold" onClick={() => onPay(party, reload)}>{t(isCust ? 'cust.receive' : 'supp.pay')}</Button>}>
      {loading && !data ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} /> : (
        <>
          <div className="stats" style={{ marginBottom: 12 }}>
            <div className="stat stat-red"><div className="stat-label">{t(isCust ? 'cust.outstanding' : 'supp.outstanding')}</div><div className="stat-value">{f.money(party.outstanding)}</div></div>
            {party.opening_balance > 0 && <div className="stat"><div className="stat-label">{t(isCust ? 'cust.opening' : 'supp.opening')}</div><div className="stat-value">{f.money(party.opening_balance)}</div></div>}
          </div>
          <h3 className="mb">{t(isCust ? 'cust.invoices' : 'supp.purchases')}</h3>
          <DataTable rows={data.invoices} empty={t('common.no_results')} onRowClick={(r) => nav(`/${isCust ? 'sales' : 'purchases'}?open=${r.id}`)} columns={[
            { key: 'n', label: t('sale.invoice_no'), render: (r) => <strong>{r.invoice_no ?? r.purchase_no}</strong> },
            { key: 'invoice_date', label: t('common.date'), render: (r) => f.date(r.invoice_date) },
            { key: 'grand_total', label: t('common.total'), align: 'right', render: (r) => f.amount(r.grand_total) },
            { key: 'balance_due', label: t('common.balance'), align: 'right', render: (r) => f.amount(r.balance_due) },
            { key: 'payment_status', label: t('common.status'), render: (r) => <StatusBadge status={r.payment_status} /> },
          ]} />
          <h3 className="mt mb">{t('cust.payments')}</h3>
          <DataTable rows={data.payments} empty={t('common.no_results')} columns={[
            { key: 'paid_at', label: t('common.date'), render: (p) => f.dateTime(p.paid_at) },
            { key: 'kind', label: t('pay.kind'), render: (p) => <Badge tone={p.kind.endsWith('refund') ? 'amber' : 'green'}>{t(`pay.k.${p.kind}`)}</Badge> },
            { key: 'doc', label: t('pay.document'), render: (p) => p.invoice_no ?? p.purchase_no ?? t('cust.opening_paid') },
            { key: 'method', label: t('common.method'), render: (p) => t(`pay.${p.method}`) },
            { key: 'amount', label: t('common.amount'), align: 'right', render: (p) => f.amount(p.amount) },
          ]} />
        </>
      )}
    </Modal>
  );
}

export default function PartyPage({ kind }) {
  const { can } = useAuth(); const t = useT(); const f = useFmt(); const toast = useToast();
  const isCust = kind === 'customer';
  const base = isCust ? '/customers' : '/suppliers';
  const list = useList(base, { sort: 'name', dir: 'asc' });
  const [modal, setModal] = useState(null);
  const p = list.params;
  const canWrite = can(isCust ? 'customers:write' : 'suppliers:write');
  const canPay = can(isCust ? 'payments:customer' : 'payments:supplier');
  const pay = (party, after) => setModal({ type: 'pay', party, after });
  const cols = [
    { key: 'name', label: t('common.name'), sortKey: 'name', render: (r) => <><strong>{r.name}</strong> {!r.active && <Badge>{t('common.inactive')}</Badge>}<div className="sub">{[r.phone, r.gstin].filter(Boolean).join(' · ')}</div></> },
    { key: 'address', label: t('common.address'), render: (r) => <span className="sub">{r.address}</span> },
    { key: 'outstanding', label: t(isCust ? 'cust.outstanding' : 'supp.outstanding'), sortKey: 'outstanding', align: 'right', render: (r) => (r.outstanding > 0 ? <strong style={{ color: 'var(--bad)' }}>{f.money(r.outstanding)}</strong> : r.outstanding < 0 ? <span style={{ color: 'var(--ok)' }}>+{f.amount(-r.outstanding)}</span> : '—') },
    { key: 'a', label: '', render: (r) => (
      <span className="row gap-s" onClick={(e) => e.stopPropagation()}>
        <Button size="sm" variant="ghost" onClick={() => setModal({ type: 'statement', r })}>{t('cust.statement')}</Button>
        {canPay && r.outstanding > 0 && <Button size="sm" variant="gold" onClick={() => pay(r)}>{t(isCust ? 'cust.receive' : 'supp.pay')}</Button>}
        {canWrite && <Button size="sm" variant="ghost" onClick={() => setModal({ type: 'form', r })}>{t('common.edit')}</Button>}
      </span>) },
  ];
  return (
    <>
      <PageHeader title={t(isCust ? 'cust.title' : 'supp.title')}>{canWrite && <Button variant="gold" onClick={() => setModal({ type: 'form' })}>＋ {t(isCust ? 'cust.add' : 'supp.add')}</Button>}</PageHeader>
      <div className="toolbar">
        <SearchBox value={p.q} onChange={(q) => list.set({ q })} placeholder={t(isCust ? 'cust.search_ph' : 'supp.search_ph')} />
        <label className="check"><input type="checkbox" checked={p.balance === 'due'} onChange={(e) => list.set({ balance: e.target.checked ? 'due' : '' })} />{t('cust.with_balance')}</label>
        <label className="check"><input type="checkbox" checked={p.active === 'all'} onChange={(e) => list.set({ active: e.target.checked ? 'all' : 'true' })} />{t('common.show_inactive')}</label>
      </div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <><DataTable rows={list.data?.items} loading={list.loading} columns={cols} sort={p.sort} dir={p.dir} onSort={list.sortBy} onRowClick={(r) => setModal({ type: 'statement', r })} />
          <Pagination data={list.data} onPage={(page) => list.set({ page })} onPageSize={(pageSize) => list.set({ pageSize })} /></>
      )}
      {modal?.type === 'form' && <PartyModal kind={kind} initial={modal.r} onClose={() => setModal(null)} onSaved={() => { setModal(null); list.reload(); }} />}
      {modal?.type === 'statement' && <Statement kind={kind} id={modal.r.id} onClose={() => setModal(null)} onPay={(party, reload) => setModal({ type: 'pay', party, after: reload, from: modal.r })} />}
      {modal?.type === 'pay' && (
        <PayModal title={`${t(isCust ? 'cust.receive' : 'supp.pay')} – ${modal.party.name}`} max={modal.party.outstanding} help={t('cust.on_account_help')} submitLabel={t('pay.record')}
          onClose={() => setModal(modal.from ? { type: 'statement', r: modal.from } : null)}
          onSubmit={async (body, key) => { const r = await api.post('/payments/on-account', { ...body, party: kind, party_id: modal.party.id }, { key }); toast.success(t('cust.applied', { amount: f.money(r.amount) })); list.reload(); modal.after?.(); setModal(modal.from ? { type: 'statement', r: modal.from } : null); }} />
      )}
    </>
  );
}
