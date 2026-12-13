import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { useT } from './i18n/index.jsx';
import { Spinner, PageHeader, Button } from './ui/index.jsx';
import Layout from './Layout.jsx';
import Login from './pages/Login.jsx';
import Accept from './pages/Accept.jsx';

const page = (loader) => lazy(loader);
const Dashboard = page(() => import('./pages/Dashboard.jsx'));
const Products = page(() => import('./pages/Products.jsx'));
const Billing = page(() => import('./pages/Billing.jsx'));
const Sales = page(() => import('./pages/Sales.jsx'));
const Purchases = page(() => import('./pages/Purchases.jsx'));
const NewPurchase = page(() => import('./pages/NewPurchase.jsx'));
const Returns = page(() => import('./pages/Returns.jsx'));
const Customers = page(() => import('./pages/Customers.jsx'));
const Suppliers = page(() => import('./pages/Suppliers.jsx'));
const Reports = page(() => import('./pages/Reports.jsx'));
const Audit = page(() => import('./pages/Audit.jsx'));
const Team = page(() => import('./pages/Team.jsx'));
const Settings = page(() => import('./pages/Settings.jsx'));
const Account = page(() => import('./pages/Account.jsx'));

function Guard({ perm, any, children }) {
  const { can } = useAuth();
  const t = useT();
  const ok = perm ? can(perm) : any ? any.some(can) : true;
  if (ok) return children;
  return <><PageHeader title={t('err.FORBIDDEN')} /><p>{t('err.FORBIDDEN')}</p></>;
}

function NotFound() {
  const t = useT();
  return <div className="empty"><h1>{t('misc.not_found')}</h1><p><Button onClick={() => { window.location.href = '/'; }}>{t('misc.go_home')}</Button></p></div>;
}

export default function App() {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Spinner />;
  if (!user) {
    return (
      <Routes>
        <Route path="/accept/:token" element={<Accept />} />
        <Route path="*" element={<Login from={loc.pathname} />} />
      </Routes>
    );
  }
  return (
    <Layout>
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/accept/:token" element={<Navigate to="/" replace />} />
          <Route path="/billing" element={<Guard perm="sales:write"><Billing /></Guard>} />
          <Route path="/sales" element={<Guard perm="sales:read"><Sales /></Guard>} />
          <Route path="/purchases" element={<Guard perm="purchases:read"><Purchases /></Guard>} />
          <Route path="/purchases/new" element={<Guard perm="purchases:write"><NewPurchase /></Guard>} />
          <Route path="/returns" element={<Guard any={['sales:read', 'purchases:read']}><Returns /></Guard>} />
          <Route path="/products" element={<Guard perm="products:read"><Products /></Guard>} />
          <Route path="/customers" element={<Guard perm="customers:read"><Customers /></Guard>} />
          <Route path="/suppliers" element={<Guard perm="suppliers:read"><Suppliers /></Guard>} />
          <Route path="/reports" element={<Guard any={['reports:sales', 'reports:purchases', 'reports:stock']}><Reports /></Guard>} />
          <Route path="/audit" element={<Guard perm="audit:read"><Audit /></Guard>} />
          <Route path="/team" element={<Guard perm="team:manage"><Team /></Guard>} />
          <Route path="/settings" element={<Guard perm="settings:manage"><Settings /></Guard>} />
          <Route path="/account" element={<Account />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}
