import { useState } from 'react';
import { api } from '../api.js';
import { useFetch } from '../hooks.js';
import { useFmt, useT, errorText, fieldErrors } from '../i18n/index.jsx';
import { Alert, Badge, Button, Card, DataTable, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, useConfirm, useToast } from '../ui/index.jsx';
import { ASSIGNABLE_ROLES } from '@apm/shared';

function LinkModal({ link, onClose }) {
  const t = useT(); const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(link); } catch { const i = document.getElementById('invite-link'); i?.select(); document.execCommand?.('copy'); } setCopied(true); };
  return (
    <Modal title={t('team.link')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.done')}</Button>}>
      <Alert tone="warn">{t('team.link_note')}</Alert>
      <div className="row" style={{ flexWrap: 'nowrap' }}><input id="invite-link" className="input" readOnly value={link} onFocus={(e) => e.target.select()} /><Button variant="gold" onClick={copy}>{copied ? t('common.copied') : t('common.copy')}</Button></div>
    </Modal>
  );
}

function InviteModal({ onClose, onCreated }) {
  const t = useT(); const [f, setF] = useState({ email: '', name: '', role: 'billing' }); const [errs, setErrs] = useState({}); const [top, setTop] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async () => {
    const e = {}; if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) e.email = t('val.email'); setErrs(e); if (Object.keys(e).length) return;
    setBusy(true);
    try { onCreated(await api.post('/team/invites', f)); } catch (err) { setErrs(fieldErrors(t, err)); setTop(errorText(t, err)); setBusy(false); }
  };
  return (
    <Modal title={t('team.invite')} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button loading={busy} onClick={submit}>{t('team.create_invite')}</Button></>}>
      {top && <Alert tone="error">{top}</Alert>}
      <div className="form-grid">
        <Field label={t('common.email')} error={errs.email}>{(id) => <Input id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label={t('common.name')} optional>{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label={t('team.role')} hint={t(`team.role_help_${f.role}`)} className="full">{(id) => <Select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</Select>}</Field>
      </div>
    </Modal>
  );
}

export default function Team() {
  const t = useT(); const f = useFmt(); const toast = useToast(); const confirm = useConfirm();
  const users = useFetch('/team/users'); const invites = useFetch('/team/invites');
  const [modal, setModal] = useState(null);
  const act = async (fn) => { try { await fn(); users.reload(); invites.reload(); } catch (e) { toast.error(errorText(t, e)); } };
  const toggle = async (u) => {
    if (u.active && !(await confirm({ title: t('team.deactivate'), message: t('team.confirm_deactivate', { name: u.name || u.email }), danger: true, confirmText: t('team.deactivate') }))) return;
    act(async () => { await api.patch(`/team/users/${u.id}`, { active: !u.active }); toast.success(t('team.updated')); });
  };
  return (
    <>
      <PageHeader title={t('team.title')}><Button variant="gold" onClick={() => setModal({ type: 'invite' })}>＋ {t('team.invite')}</Button></PageHeader>
      <Card title={t('team.users')}>
        {users.error ? <ErrorBox error={users.error} onRetry={users.reload} /> : !users.data ? <Spinner /> : (
          <DataTable rows={users.data.items} columns={[
            { key: 'name', label: t('common.name'), render: (u) => <><strong>{u.name || '—'}</strong> {!u.active && <Badge tone="red">{t('common.inactive')}</Badge>}<div className="sub">{u.email}</div></> },
            { key: 'role', label: t('team.role'), render: (u) => (u.role === 'owner' ? <Badge tone="gold">{t('role.owner')}</Badge> : <Select value={u.role} aria-label={t('team.role')} onChange={(e) => act(async () => { await api.patch(`/team/users/${u.id}`, { role: e.target.value }); toast.success(t('team.updated')); })}>{ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</Select>) },
            { key: 'last_login_at', label: t('team.last_login'), render: (u) => (u.last_login_at ? f.dateTime(u.last_login_at) : t('team.never')) },
            { key: 'a', label: '', render: (u) => u.role === 'owner' ? null : (
              <span className="row gap-s">
                <Button size="sm" variant="ghost" onClick={() => act(async () => setModal({ type: 'link', link: (await api.post(`/team/users/${u.id}/reset-link`)).link }))}>{t('team.reset_link')}</Button>
                <Button size="sm" variant="ghost" onClick={() => toggle(u)}>{u.active ? t('team.deactivate') : t('team.activate')}</Button>
              </span>) },
          ]} />
        )}
      </Card>
      {invites.data?.items.length > 0 && (
        <Card title={t('team.invites')}>
          <DataTable rows={invites.data.items} columns={[
            { key: 'email', label: t('common.email'), render: (i) => <>{i.email}<div className="sub">{i.name}</div></> },
            { key: 'role', label: t('team.role'), render: (i) => (i.role ? t(`role.${i.role}`) : '—') },
            { key: 'expires_at', label: t('team.expires'), render: (i) => f.dateTime(i.expires_at) },
            { key: 'a', label: '', render: (i) => <Button size="sm" variant="ghost" onClick={() => act(() => api.delete(`/team/invites/${i.id}`))}>{t('team.revoke')}</Button> },
          ]} />
        </Card>
      )}
      {modal?.type === 'invite' && <InviteModal onClose={() => setModal(null)} onCreated={(r) => { toast.success(t('team.invite_created')); invites.reload(); setModal({ type: 'link', link: r.link }); }} />}
      {modal?.type === 'link' && <LinkModal link={modal.link} onClose={() => setModal(null)} />}
    </>
  );
}
