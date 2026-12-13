import { useState } from 'react';
import { useFetch, useList } from '../hooks.js';
import { useFmt, useT } from '../i18n/index.jsx';
import { Alert, Badge, Button, DataTable, ErrorBox, Input, Modal, PageHeader, Pagination, SearchBox, Select } from '../ui/index.jsx';

const ENTITIES = ['sale', 'purchase', 'product', 'customer', 'supplier', 'category', 'user', 'invite', 'settings', 'backup'];

export default function Audit() {
  const t = useT(); const f = useFmt();
  const list = useList('/audit', { sort: 'created_at', dir: 'desc', pageSize: 50 });
  const [open, setOpen] = useState(null);
  const p = list.params;
  return (
    <>
      <PageHeader title={t('audit.title')} sub={t('audit.help')} />
      <div className="toolbar">
        <SearchBox value={p.q} onChange={(q) => list.set({ q })} placeholder={t('audit.search_ph')} />
        <Select value={p.entity_type ?? ''} onChange={(e) => list.set({ entity_type: e.target.value })} aria-label={t('audit.entity')}><option value="">{t('audit.all_entities')}</option>{ENTITIES.map((x) => <option key={x} value={x}>{x}</option>)}</Select>
        <label className="row gap-s"><span className="muted">{t('common.from')}</span><Input type="date" value={p.from ?? ''} onChange={(e) => list.set({ from: e.target.value })} style={{ width: 'auto' }} /></label>
        <label className="row gap-s"><span className="muted">{t('common.to')}</span><Input type="date" value={p.to ?? ''} onChange={(e) => list.set({ to: e.target.value })} style={{ width: 'auto' }} /></label>
      </div>
      {list.error ? <ErrorBox error={list.error} onRetry={list.reload} /> : (
        <><DataTable rows={list.data?.items} loading={list.loading} onRowClick={setOpen} columns={[
          { key: 'created_at', label: t('audit.time'), render: (r) => <span className="nowrap">{f.dateTime(r.created_at)}</span> },
          { key: 'user_email', label: t('audit.user'), render: (r) => r.user_email ?? <span className="muted">{t('audit.system')}</span> },
          { key: 'action', label: t('audit.action'), render: (r) => <Badge tone="blue">{r.action}</Badge> },
          { key: 'entity', label: t('audit.entity'), render: (r) => <>{r.entity_type}<div className="sub">{r.entity_id}</div></> },
          { key: 'ip', label: t('audit.ip'), render: (r) => <span className="sub">{r.ip}</span> },
        ]} />
          <Pagination data={list.data} onPage={(page) => list.set({ page })} onPageSize={(pageSize) => list.set({ pageSize })} /></>
      )}
      {open && <Modal title={`${open.action} · ${open.entity_type}`} onClose={() => setOpen(null)}>
        <dl className="kv"><dt>{t('audit.time')}</dt><dd>{f.dateTime(open.created_at)}</dd><dt>{t('audit.user')}</dt><dd>{open.user_email ?? '—'}</dd><dt>{t('audit.ip')}</dt><dd>{open.ip ?? '—'}</dd><dt>ID</dt><dd>{open.entity_id ?? '—'}</dd></dl>
        <pre style={{ background: '#f5f6f8', padding: 12, borderRadius: 8, overflow: 'auto', fontSize: 12.5 }}>{JSON.stringify(open.details, null, 2)}</pre>
      </Modal>}
    </>
  );
}
