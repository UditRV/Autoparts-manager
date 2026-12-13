import { Link } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { useFetch } from '../hooks.js';
import { useFmt, useT } from '../i18n/index.jsx';
import { Button, Card, DataTable, Empty, ErrorBox, PageHeader, Spinner, Stat, StatusBadge, Money } from '../ui/index.jsx';

export default function Dashboard() {
  const { user, can } = useAuth();
  const t = useT(); const f = useFmt();
  const { data: d, loading, error, reload } = useFetch('/reports/dashboard');
  if (loading && !d) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const max = Math.max(1, ...(d.daily_sales ?? []).map((x) => x.total));
  return (
    <>
      <PageHeader title={t('dash.welcome', { name: user.name || user.email })} sub={f.date(d.today)}>
        {can('sales:write') && <Link to="/billing"><Button variant="gold">＋ {t('dash.quick_sale')}</Button></Link>}
      </PageHeader>
      <div className="stats">
        {d.sales_today && <Stat tone="gold" label={t('dash.sales_today')} value={f.money(d.sales_today.total)} sub={t('dash.invoices_n', { n: d.sales_today.invoices })} />}
        {d.sales_month && <Stat tone="navy" label={t('dash.sales_month')} value={f.money(d.sales_month.total)} sub={t('dash.invoices_n', { n: d.sales_month.invoices })} />}
        {d.collected_today !== undefined && <Stat tone="green" label={t('dash.collected_today')} value={f.money(d.collected_today)} sub={`${t('dash.returns_today')}: ${f.money(d.returns_today)}`} />}
        {d.receivables && <Stat tone="red" label={t('dash.receivables')} value={f.money(d.receivables.total)} sub={t('dash.parties_n', { n: d.receivables.parties })} />}
        {d.payables && <Stat tone="red" label={t('dash.payables')} value={f.money(d.payables.total)} sub={t('dash.parties_n', { n: d.payables.parties })} />}
        {d.purchases_month && <Stat label={t('dash.purchases_month')} value={f.money(d.purchases_month.total)} sub={t('dash.invoices_n', { n: d.purchases_month.invoices })} />}
        {d.stock_value && <Stat label={t('dash.stock_value')} value={f.money(d.stock_value.cost)} />}
        {d.low_stock && <Stat tone={d.low_stock.low + d.low_stock.out ? 'red' : 'green'} label={t('dash.low_stock')} value={f.num(d.low_stock.low)} sub={`${t('dash.out_of_stock')}: ${f.num(d.low_stock.out)}`} />}
      </div>
      <div className="two-col">
        {d.daily_sales && (
          <Card title={t('dash.last14')}>
            <div className="bars" role="img" aria-label={t('dash.last14')}>{d.daily_sales.map((x, i) => <div key={x.day} className={`bar${i === d.daily_sales.length - 1 ? ' today' : ''}`} style={{ height: `${Math.max(2, (x.total / max) * 100)}%` }} title={`${f.date(x.day)}: ${f.money(x.total)}`} />)}</div>
            <div className="bar-labels">{d.daily_sales.map((x) => <span key={x.day}>{x.day.slice(8)}</span>)}</div>
          </Card>
        )}
        {d.low_stock_items && (
          <Card title={t('dash.reorder')} actions={can('products:read') && <Link to="/products">{t('dash.view_all')}</Link>}>
            {d.low_stock_items.length === 0 ? <Empty icon="✓">{t('dash.all_good')}</Empty> : (
              <DataTable rows={d.low_stock_items} columns={[
                { key: 'name', label: t('common.name'), render: (r) => <><strong>{r.name}</strong><div className="sub">{r.product_code}</div></> },
                { key: 'stock_qty', label: t('prod.stock'), align: 'right', render: (r) => <span className="num">{f.num(r.stock_qty)} {r.unit}</span> },
                { key: 'reorder_level', label: t('prod.reorder'), align: 'right', render: (r) => f.num(r.reorder_level) },
              ]} />
            )}
          </Card>
        )}
        {d.recent_sales && (
          <Card title={t('dash.recent_sales')} actions={<Link to="/sales">{t('dash.view_all')}</Link>}>
            {d.recent_sales.length === 0 ? <Empty>{t('dash.no_sales')}</Empty> : (
              <DataTable rows={d.recent_sales} columns={[
                { key: 'invoice_no', label: t('sale.invoice_no'), render: (r) => <><strong className="nowrap">{r.invoice_no}</strong><div className="sub">{r.customer_name}</div></> },
                { key: 'grand_total', label: t('common.total'), align: 'right', render: (r) => <Money v={r.grand_total} /> },
                { key: 'payment_status', label: t('common.status'), render: (r) => <StatusBadge status={r.payment_status} /> },
              ]} />
            )}
          </Card>
        )}
        {d.top_products && d.top_products.length > 0 && (
          <Card title={t('dash.top_products')}>
            <DataTable rows={d.top_products} rowKey={(r) => r.product_code} columns={[
              { key: 'product_name', label: t('common.name'), render: (r) => <><strong>{r.product_name}</strong><div className="sub">{r.product_code}</div></> },
              { key: 'qty', label: t('common.qty'), align: 'right', render: (r) => f.num(r.qty) },
              { key: 'revenue', label: t('common.amount'), align: 'right', render: (r) => <Money v={r.revenue} /> },
            ]} />
          </Card>
        )}
      </div>
    </>
  );
}
