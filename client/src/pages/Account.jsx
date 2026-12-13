import { useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLang, useT, errorText } from '../i18n/index.jsx';
import { Alert, Button, Card, Field, Input, PageHeader, Select, useToast } from '../ui/index.jsx';

export default function Account() {
  const { user, setUser } = useAuth(); const { lang, setLang } = useLang(); const t = useT(); const toast = useToast();
  const [name, setName] = useState(user.name ?? ''); const [pbusy, setPbusy] = useState(false);
  const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [errs, setErrs] = useState({}); const [top, setTop] = useState(''); const [busy, setBusy] = useState(false);

  const saveProfile = async () => { setPbusy(true); try { const r = await api.patch('/auth/me', { name, language: lang }); setUser(r.user); toast.success(t('common.saved')); } catch (e) { toast.error(errorText(t, e)); } setPbusy(false); };
  const changePw = async () => {
    const e = {}; if (!cur) e.cur = t('val.required'); if (pw.length < 10) e.pw = t('val.password_min'); if (pw2 !== pw) e.pw2 = t('val.mismatch');
    setErrs(e); setTop(''); if (Object.keys(e).length) return;
    setBusy(true);
    try { await api.post('/auth/change-password', { current_password: cur, new_password: pw }); toast.success(t('acc.changed')); setCur(''); setPw(''); setPw2(''); } catch (err) { setTop(errorText(t, err)); }
    setBusy(false);
  };
  return (
    <>
      <PageHeader title={t('acc.title')} />
      <div className="two-col">
        <Card title={t('acc.profile')}>
          <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
            <Field label={t('common.email')}>{(id) => <Input id={id} value={user.email} readOnly />}</Field>
            <Field label={t('acc.role')}>{(id) => <Input id={id} value={t(`role.${user.role}`)} readOnly />}</Field>
            <Field label={t('common.name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />}</Field>
            <Field label={t('acc.language')}>{(id) => <Select id={id} value={lang} onChange={(e) => setLang(e.target.value)}><option value="en">English</option><option value="mr">मराठी</option></Select>}</Field>
          </div>
          <Button className="mt" loading={pbusy} onClick={saveProfile}>{t('common.save')}</Button>
        </Card>
        <Card title={t('acc.password')}>
          {top && <Alert tone="error">{top}</Alert>}
          <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
            <Field label={t('acc.current')} error={errs.cur}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />}</Field>
            <Field label={t('auth.new_password')} error={errs.pw} hint={t('auth.password_hint')}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
            <Field label={t('auth.confirm_password')} error={errs.pw2}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />}</Field>
          </div>
          <Button className="mt" loading={busy} onClick={changePw}>{t('acc.password')}</Button>
        </Card>
      </div>
    </>
  );
}
