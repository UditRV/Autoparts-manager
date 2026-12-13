import { useMemo, useState } from 'react';
import { useAuth } from '../auth.jsx';
import { useFetch } from '../hooks.js';
import { useFmt, useLang, useT } from '../i18n/index.jsx';
import { Alert, Button, Card, DataTable, ErrorBox, Input, PageHeader, Select, Spinner, Stat, Tabs } from '../ui/index.jsx';
import { downloadText, toCsv } from '../lib/csv.js';
import { qs } from '../api.js';

const iso = (d) => d.toLocaleDateString('en-CA');
function presets() {
  const now = new Date(); const y = now.getFullYear(); const m = now.getMonth();
  const fyStart = m >= 3 ? y : y - 1;
  return {
    today: [iso(now), iso(now)],
    month: [iso(new Date(y, m, 1)), iso(now)],
    lastMonth: [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))],
    fy: [`${fyStart}-04-01`, iso(now)],
  };
}

function Range({ range, setRange, group, setGroup }) {
  const t = useT(); const P = presets();
  return (
    <div className="toolbar">
      <label className="row gap-s"><span className="muted">{t('common.from')}</span><Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} style={{ width: 'auto' }} /></label>
      <label className="row gap-s"><span className="muted">{t('common.to')}</span><Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} style={{ width: 'auto' }} /></label>
      <Button size="sm" variant="ghost" onClick={() => setRange({ from: P.today[0], to: P.today[1] })}>{t('common.today')}</Button>
      <Button size="sm" variant="ghost" onClick={() => setRange({ from: P.month[0], to: P.month[1] })}>{t('common.this_month')}</Button>
      <Button size="sm" variant="ghost" onClick={() => setRange({ from: P.lastMonth[0], to: P.lastMonth[1] })}>←{t('common.this_month')}</Button>
      <Button size="sm" variant="ghost" onClick={() => setRange({ from: P.fy[0], to: P.fy[1] })}>FY</Button>
      {setGroup && <Select value={group} onChange={(e) => setGroup(e.target.value)} aria-label={t('rep.group')}><option value="day">{t('rep.day')}</option><option value="month">{t('rep.month')}</option></Select>}
    </div>
  );
}

function PeriodReport({ kind, range, setRange }) {
  const t = useT(); const f = useFmt();
  const [group, setGroup] = useState('day');
  const { data, loading, error, reload } = useFetch(`/reports/${kind}${qs({ ...range, group })}`);
  const exp = () => data && downloadText(`${kind}-${range.from}_${range.to}.csv`, toCsv(['period', 'bills', 'taxable', 'gst', 'total', 'returns', 'net'], data.rows.map((r) => [r.period, r.invoices, r.taxable, r.tax, r.total, r.returns, r.net])));
  return (
    <>
      <Range range={range} setRange={setRange} group={group} setGroup={setGroup} />
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Spinner /> : (
        <>
          <div className="stats">
            <Stat label={t('rep.invoices')} value={f.num(data.totals.invoices)} />
            <Stat tone="navy" label={t('rep.taxable')} value={f.money(data.totals.taxable)} />
            <Stat label={t('rep.tax')} value={f.money(data.totals.tax)} />
            <Stat tone="gold" label={t('common.total')} value={f.money(data.totals.total)} sub={`${t('rep.returns')}: ${f.money(data.totals.returns)}`} />
            <Stat tone="green" label={t('rep.net')} value={f.money(data.totals.net)} />
          </div>
          <Card title={t('rep.period')} actions={<Button size="sm" variant="ghost" onClick={exp}>{t('common.export')}</Button>}>
            <DataTable rows={data.rows} rowKey={(r) => r.period} loading={loading} columns={[
              { key: 'period', label: t('rep.period'), render: (r) => (group === 'month' ? r.period.slice(0, 7) : f.date(r.period)) },
              { key: 'invoices', label: t('rep.invoices'), align: 'right' },
              { key: 'taxable', label: t('rep.taxable'), align: 'right', render: (r) => f.amount(r.taxable) },
              { key: 'tax', label: t('rep.tax'), align: 'right', render: (r) => f.amount(r.tax) },
              { key: 'total', label: t('common.total'), align: 'right', render: (r) => f.amount(r.total) },
              { key: 'returns', label: t('rep.returns'), align: 'right', render: (r) => f.amount(r.returns) },
              { key: 'net', label: t('rep.net'), align: 'right', render: (r) => <strong>{f.amount(r.net)}</strong> },
            ]} />
          </Card>
          <div className="two-col mt">
            {kind === 'sales' && <Card title={t('rep.methods')}><DataTable rows={data.methods} rowKey={(r) => r.method} columns={[{ key: 'method', label: t('common.method'), render: (r) => t(`pay.${r.method}`) }, { key: 'total', label: t('common.amount'), align: 'right', render: (r) => f.amount(r.total) }]} /></Card>}
            {kind === 'sales' && <Card title={t('rep.top')}><DataTable rows={data.top_products} rowKey={(r) => r.product_code} columns={[{ key: 'product_name', label: t('common.name'), render: (r) => <><strong>{r.product_name}</strong><div className="sub">{r.product_code}</div></> }, { key: 'qty', label: t('common.qty'), align: 'right', render: (r) => f.num(r.qty) }, { key: 'revenue', label: t('common.amount'), align: 'right', render: (r) => f.amount(r.revenue) }]} /></Card>}
            {kind === 'purchases' && <Card title={t('rep.suppliers_top')}><DataTable rows={data.suppliers} rowKey={(r) => r.supplier_name} columns={[{ key: 'supplier_name', label: t('purch.supplier') }, { key: 'invoices', label: t('rep.invoices'), align: 'right' }, { key: 'total', label: t('common.amount'), align: 'right', render: (r) => f.amount(r.total) }]} /></Card>}
          </div>
        </>
      )}
    </>
  );
}

function GstReport({ range, setRange }) {
  const t = useT(); const f = useFmt();
  const { data, error, reload } = useFetch(`/reports/gst${qs(range)}`);
  const cols = [{ key: 'rate', label: t('rep.rate'), render: (r) => `${r.rate}%` }, { key: 'taxable', label: t('rep.taxable'), align: 'right', render: (r) => f.amount(r.taxable) }, { key: 'cgst', label: t('sale.cgst'), align: 'right', render: (r) => f.amount(r.cgst) }, { key: 'sgst', label: t('sale.sgst'), align: 'right', render: (r) => f.amount(r.sgst) }, { key: 'igst', label: t('sale.igst'), align: 'right', render: (r) => f.amount(r.igst) }];
  const exp = () => data && downloadText(`gst-${range.from}_${range.to}.csv`, toCsv(['section', 'rate', 'taxable', 'cgst', 'sgst', 'igst'], [['output', data.output], ['credit_notes', data.credit_notes], ['input', data.input], ['debit_notes', data.debit_notes]].flatMap(([s, rows]) => rows.map((r) => [s, r.rate, r.taxable, r.cgst, r.sgst, r.igst]))));
  return (
    <>
      <Range range={range} setRange={setRange} />
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Spinner /> : (
        <>
          <Alert tone="info">{t('rep.note_gst')}</Alert>
          <div className="stats">
            <Stat tone="navy" label={t('rep.output')} value={f.money(data.totals.output_tax)} />
            <Stat label={t('rep.input')} value={f.money(data.totals.input_tax)} />
            <Stat tone={data.totals.net_payable > 0 ? 'red' : 'green'} label={t(data.totals.net_payable >= 0 ? 'rep.net_payable' : 'rep.net_credit')} value={f.money(Math.abs(data.totals.net_payable))} />
          </div>
          <div className="two-col">
            <Card title={t('rep.output')} actions={<Button size="sm" variant="ghost" onClick={exp}>{t('common.export')}</Button>}><DataTable rows={data.output} rowKey={(r) => r.rate} columns={cols} /></Card>
            <Card title={t('rep.credit_notes')}><DataTable rows={data.credit_notes} rowKey={(r) => r.rate} columns={cols} /></Card>
            <Card title={t('rep.input')}><DataTable rows={data.input} rowKey={(r) => r.rate} columns={cols} /></Card>
            <Card title={t('rep.debit_notes')}><DataTable rows={data.debit_notes} rowKey={(r) => r.rate} columns={cols} /></Card>
          </div>
          <Card title={t('rep.hsn')} className="mt"><DataTable rows={data.hsn} rowKey={(r) => `${r.hsn}|${r.rate}`} columns={[{ key: 'hsn', label: t('prod.hsn'), render: (r) => r.hsn || '—' }, { key: 'rate', label: t('rep.rate'), render: (r) => `${r.rate}%` }, { key: 'qty', label: t('common.qty'), align: 'right', render: (r) => f.num(r.qty) }, { key: 'taxable', label: t('rep.taxable'), align: 'right', render: (r) => f.amount(r.taxable) }, { key: 'tax', label: t('rep.tax'), align: 'right', render: (r) => f.amount(r.tax) }]} /></Card>
        </>
      )}
    </>
  );
}

function StockReport() {
  const t = useT(); const f = useFmt(); const { lang } = useLang();
  const { data, error, reload } = useFetch('/reports/stock');
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const exp = () => downloadText('reorder-list.csv', toCsv(['code', 'name', 'brand', 'stock', 'reorder_level', 'unit', 'rack'], data.reorder.map((r) => [r.product_code, r.name, r.brand, r.stock_qty, r.reorder_level, r.unit, r.rack_location])));
  return (
    <>
      <div className="stats"><Stat label={t('rep.products_n')} value={f.num(data.totals.products)} /><Stat tone="navy" label={t('rep.cost_value')} value={f.money(data.totals.cost)} /><Stat tone="gold" label={t('rep.retail_value')} value={f.money(data.totals.retail)} /></div>
      <div className="two-col">
        <Card title={t('rep.by_category')}><DataTable rows={data.by_category} rowKey={(r) => r.category} columns={[{ key: 'category', label: t('prod.category'), render: (r) => (lang === 'mr' && r.category_mr ? r.category_mr : r.category) }, { key: 'products', label: t('rep.products_n'), align: 'right' }, { key: 'cost', label: t('rep.cost_value'), align: 'right', render: (r) => f.amount(r.cost) }, { key: 'retail', label: t('rep.retail_value'), align: 'right', render: (r) => f.amount(r.retail) }]} /></Card>
        <Card title={t('rep.reorder_list')} actions={<Button size="sm" variant="ghost" onClick={exp}>{t('common.export')}</Button>}><DataTable rows={data.reorder} columns={[{ key: 'name', label: t('common.name'), render: (r) => <><strong>{r.name}</strong><div className="sub">{r.product_code}{r.rack_location ? ` · ${r.rack_location}` : ''}</div></> }, { key: 'stock_qty', label: t('prod.stock'), align: 'right', render: (r) => `${f.num(r.stock_qty)} ${r.unit}` }, { key: 'reorder_level', label: t('prod.reorder'), align: 'right', render: (r) => f.num(r.reorder_level) }]} /></Card>
      </div>
    </>
  );
}

function OutstandingReport() {
  const t = useT(); const f = useFmt();
  const { data, error, reload } = useFetch('/reports/outstanding');
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const cols = [{ key: 'name', label: t('common.name'), render: (r) => <><strong>{r.name}</strong><div className="sub">{r.phone}</div></> }, { key: 'oldest_due', label: t('rep.oldest'), render: (r) => f.date(r.oldest_due) }, { key: 'outstanding', label: t('cust.outstanding'), align: 'right', render: (r) => <strong>{f.amount(r.outstanding)}</strong> }];
  const sum = (rows) => rows.reduce((a, r) => a + r.outstanding, 0);
  const exp = (name, rows) => downloadText(`${name}.csv`, toCsv(['name', 'phone', 'oldest_due', 'outstanding'], rows.map((r) => [r.name, r.phone, r.oldest_due, r.outstanding])));
  return (
    <div className="two-col">
      {data.customers && <Card title={`${t('rep.customers_due')} · ${f.money(sum(data.customers))}`} actions={<Button size="sm" variant="ghost" onClick={() => exp('customers-due', data.customers)}>{t('common.export')}</Button>}><DataTable rows={data.customers} columns={cols} /></Card>}
      {data.suppliers && <Card title={`${t('rep.suppliers_due')} · ${f.money(sum(data.suppliers))}`} actions={<Button size="sm" variant="ghost" onClick={() => exp('suppliers-due', data.suppliers)}>{t('common.export')}</Button>}><DataTable rows={data.suppliers} columns={cols} /></Card>}
    </div>
  );
}

export default function Reports() {
  const { can } = useAuth(); const t = useT();
  const P = useMemo(presets, []);
  const [range, setRange] = useState({ from: P.month[0], to: P.month[1] });
  const tabs = [
    ...(can('reports:sales') ? [{ key: 'sales', label: t('rep.sales') }] : []),
    ...(can('reports:purchases') ? [{ key: 'purchases', label: t('rep.purchases') }] : []),
    ...(can('reports:sales') && can('reports:purchases') ? [{ key: 'gst', label: t('rep.gst') }] : []),
    ...(can('reports:stock') ? [{ key: 'stock', label: t('rep.stock') }] : []),
    { key: 'outstanding', label: t('rep.outstanding') },
  ];
  const [tab, setTab] = useState(tabs[0].key);
  return (
    <>
      <PageHeader title={t('rep.title')} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'sales' && <PeriodReport kind="sales" range={range} setRange={setRange} />}
      {tab === 'purchases' && <PeriodReport kind="purchases" range={range} setRange={setRange} />}
      {tab === 'gst' && <GstReport range={range} setRange={setRange} />}
      {tab === 'stock' && <StockReport />}
      {tab === 'outstanding' && <OutstandingReport />}
    </>
  );
}
