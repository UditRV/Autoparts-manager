import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useT, errorText } from '../i18n/index.jsx';
import { Alert, Button, Field, Input, Spinner } from '../ui/index.jsx';
import { LangSwitch } from './Login.jsx';

export default function Accept() {
  const { token } = useParams();
  const { accept } = useAuth();
  const t = useT();
  const nav = useNavigate();
  const [info, setInfo] = useState(null);
  const [bad, setBad] = useState(false);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { api.get(`/auth/invite/${encodeURIComponent(token)}`).then((i) => { setInfo(i); setName(i.name || ''); }).catch(() => setBad(true)); }, [token]);

  const errs = { pw: pw.length < 10 ? t('val.password_min') : '', pw2: pw2 !== pw ? t('val.mismatch') : '' };
  const submit = async (e) => {
    e.preventDefault(); setTouched(true);
    if (errs.pw || errs.pw2) return;
    setBusy(true); setError(null);
    try { await accept({ token, password: pw, name }); nav('/', { replace: true }); } catch (err) { setError(err); setBusy(false); }
  };
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit} noValidate>
        <div className="login-top"><LangSwitch /></div>
        <div className="brand"><span className="brand-mark" aria-hidden="true">AP</span><span>{t('app.name')}</span></div>
        {!info && !bad && <Spinner />}
        {bad && <Alert tone="error">{t('auth.link_invalid')}</Alert>}
        {info && (
          <>
            <h2>{info.kind === 'invite' ? t('auth.accept_invite') : t('auth.accept_reset')}</h2>
            {info.kind === 'invite' && <p className="muted">{t('auth.invite_as', { role: t(`role.${info.role}`), email: info.email })}</p>}
            {error && <Alert tone="error">{errorText(t, error)}</Alert>}
            <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
              {info.kind === 'invite' && <Field label={t('auth.your_name')} optional>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}</Field>}
              <Field label={t('auth.new_password')} hint={t('auth.password_hint')} error={touched ? errs.pw : ''}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
              <Field label={t('auth.confirm_password')} error={touched ? errs.pw2 : ''}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />}</Field>
            </div>
            <Button type="submit" variant="gold" size="lg" loading={busy} className="mt" style={{ width: '100%' }}>{t('auth.set_password')}</Button>
          </>
        )}
      </form>
    </div>
  );
}
