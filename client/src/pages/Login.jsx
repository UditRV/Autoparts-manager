import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import { useLang, useT, errorText } from '../i18n/index.jsx';
import { Alert, Button, Field, Input } from '../ui/index.jsx';

export function LangSwitch() {
  const { lang, setLang } = useLang();
  return <div className="lang" role="group"><button type="button" aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button><button type="button" aria-pressed={lang === 'mr'} onClick={() => setLang('mr')}>मराठी</button></div>;
}

export default function Login() {
  const { login } = useAuth();
  const t = useT();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [touched, setTouched] = useState(false);

  const submit = async (e) => {
    e.preventDefault(); setTouched(true);
    if (!email.trim() || !password) return;
    setBusy(true); setError(null);
    try { await login(email.trim(), password); } catch (err) { setError(err); setBusy(false); }
  };
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit} noValidate>
        <div className="login-top"><LangSwitch /></div>
        <div className="brand"><span className="brand-mark" aria-hidden="true">AP</span><span>{t('app.name')}</span></div>
        <p className="muted">{t('auth.welcome')}</p>
        {error && <Alert tone="error">{errorText(t, error)}</Alert>}
        <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
          <Field label={t('auth.email')} error={touched && !email.trim() ? t('val.required') : ''}>{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}</Field>
          <Field label={t('auth.password')} error={touched && !password ? t('val.required') : ''}>{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        </div>
        <Button type="submit" variant="gold" size="lg" loading={busy} className="mt" style={{ width: '100%' }}>{busy ? t('auth.signing_in') : t('auth.sign_in')}</Button>
        <p className="muted mt" style={{ fontSize: 12.5 }}>{t('auth.forgot')}</p>
      </form>
    </div>
  );
}
