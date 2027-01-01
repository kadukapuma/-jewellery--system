import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, IconButton, Tooltip, LinearProgress, MenuItem, TextField, Typography } from '@mui/material';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import BackIcon from '@mui/icons-material/ArrowBack';
import ResetIcon from '@mui/icons-material/RestartAlt';
import ReportDirectory from './ReportDirectory';
import './reports.css';
import api, { errorMessage } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { todayYmd } from '../../utils/payments';
import { PRESETS } from './ReportParts';
import { Register, registers } from './Registers';
import { filterFields, groupOptions, localPreview } from './filters';
import SalesReport from './SalesReport';
import ProfitReport from './ProfitReport';
import StockReport from './StockReport';
import WastageReport from './WastageReport';
import BalancesReport from './BalancesReport';
import SalesReturnsReport from './SalesReturnsReport';
import PurchaseReturnsReport from './PurchaseReturnsReport';

const reports = [
  { key: 'sales', label: 'Sales', description: 'Daily sales, cashiers and payment methods', perms: ['reports.sales'], Component: SalesReport, remote: true },
  { key: 'sales-returns', label: 'Sales returns', description: 'Customer returns, refunds and reasons', perms: ['reports.sales_returns'], Component: SalesReturnsReport, remote: true },
  { key: 'purchase-returns', label: 'Purchase returns', description: 'Supplier returns, credits and settlements', perms: ['reports.purchase_returns'], Component: PurchaseReturnsReport, remote: true },
  { key: 'profit', label: 'Profit', description: 'Revenue, cost and margin by category', perms: ['reports.profit'], Component: ProfitReport, remote: true },
  { key: 'stock', label: 'Stock', description: 'Valuation, slow-moving items and missing tags', perms: ['reports.stock'], snapshot: true, Component: StockReport },
  { key: 'wastage', label: 'Wastage', description: 'Metal usage and fees by completion date', perms: ['reports.wastage'], Component: WastageReport, remote: true },
  { key: 'balances', label: 'Balances', description: 'Account ageing and metal with craftsmen', perms: ['reports.customer_balances', 'reports.supplier_balances', 'reports.craftsman_balances'], snapshot: true, Component: BalancesReport },
  ...registers,
];

const printCss = `
  @media print {
    @page { size: A4 landscape; margin: 12mm; }
    body * { visibility: hidden !important; }
    #report, #report * { visibility: visible !important; }
    #report { position: absolute; left: 0; top: 0; width: 100%; }
    .no-print { display: none !important; }
  }
`;

export default function ReportsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const allowed = reports.filter(r => can(...r.perms) && (!r.extra || can(r.extra)));
  const current = allowed.find(r => r.key === params.get('r'));
  return <Box className="reports-page" sx={{ color: 'text.primary', colorScheme: theme => theme.palette.mode,
    '--muted': theme => theme.palette.text.secondary,
    '--primary-text': theme => theme.palette.text.primary, '--paper': theme => theme.palette.background.paper }}>
    {current ? <ReportView key={current.key} report={current} back={() => setParams({})} />
      : <ReportDirectory reports={allowed} search={search} setSearch={setSearch} open={r => setParams({ r })} />}
  </Box>;
}

function DateFilters({ range, onChange }) {
  const preset = PRESETS.find(p => {
    const [from, to] = p.range();
    return range.from === from && range.to === to;
  });
  return <>
    <TextField select label="Period" value={preset?.key || 'custom'} onChange={e => {
      const [from, to] = PRESETS.find(p => p.key === e.target.value).range();
      onChange({ from, to });
    }}>
      {!preset && <MenuItem value="custom" disabled>Custom</MenuItem>}
      {PRESETS.map(p => <MenuItem key={p.key} value={p.key}>{p.label}</MenuItem>)}
    </TextField>
    {['from', 'to'].map(key => <TextField key={key} label={key === 'from' ? 'From' : 'To'} type="date"
      value={range[key]} slotProps={{ inputLabel: { shrink: true } }}
      onChange={e => e.target.value && onChange({ ...range, [key]: e.target.value })} />)}
  </>;
}

function defaultRange() {
  const [from, to] = PRESETS.find(p => p.key === 'month').range();
  return { from, to };
}

function ReportView({ report, back }) {
  const [range, setRange] = useState(defaultRange);
  const [filters, setFilters] = useState({});
  const [selectedGroup, setSelectedGroup] = useState('');
  const [base, setBase] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const preview = useRef(null);
  const invalid = !report.snapshot && range.from > range.to;
  const period = report.snapshot ? {} : range;
  const periodKey = JSON.stringify(period);
  const query = JSON.stringify(report.remote ? { ...period, ...filters } : period);
  useEffect(() => {
    if (invalid) return;
    const controller = new AbortController();
    api.get('/reports/' + report.key, { params: JSON.parse(query), signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (query === periodKey) setBase({ periodKey, data });
        setResult({ query, data });
      })
      .catch(err => {
        if (!controller.signal.aborted) setResult({ query, error: errorMessage(err) });
      });
    return () => controller.abort();
  }, [report, query, periodKey, invalid]);

  const fields = useMemo(() => filterFields(report, base?.periodKey === periodKey ? base.data : null), [report, base, periodKey]);
  const active = !invalid && result?.query === query ? result : null;
  const options = groupOptions(report, active?.data);
  const [group, groupLabel] = options.find(([key]) => key === selectedGroup) || options[0] || [];
  const data = useMemo(() => localPreview(report, active?.data, filters, group), [report, active, filters, group]);
  const change = (key, value) => {
    const next = { ...filters };
    if (value) next[key] = value;
    else delete next[key];
    setFilters(next);
  };
  const summary = [report.snapshot ? 'As of ' + todayYmd() : range.from + ' to ' + range.to,
    groupLabel,
    ...fields.filter(f => filters[f.key]).map(f => f.label + ' = ' +
      (f.options.find(o => o.value === filters[f.key])?.label ?? filters[f.key])),
    filters.search && 'Search = ' + filters.search].filter(Boolean).join(' · ');
  async function download() {
    setBusy(true);
    setPdfError('');
    const node = preview.current;
    try {
      const { downloadReport } = await import('./reportPdf');
      if (node === preview.current) downloadReport(node, report, summary, data);
    } catch (err) {
      setPdfError('PDF download failed. ' + errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const Component = report.Component || Register;
  return <>
    <style>{printCss}</style>
    <div className="reports-heading no-print">
      <div className="report-title">
        <Tooltip title="All reports"><IconButton aria-label="All reports" onClick={back}><BackIcon fontSize="small" /></IconButton></Tooltip>
        <div>
          <h1>{report.label}</h1>
          <Typography color="text.secondary" variant="body2">{report.description}</Typography>
        </div>
      </div>
      <div className="report-actions">
        <Button variant="outlined" startIcon={<PrintIcon />} disabled={!data} onClick={() => window.print()}>Print</Button>
        <Button variant="contained" startIcon={<DownloadIcon />} disabled={!data || busy} onClick={download}>{busy ? 'Preparing…' : 'Download PDF'}</Button>
      </div>
    </div>
    <section className="reports-panel no-print report-filters" aria-label="Filters">
      <div className="filter-fields">
        {!report.snapshot && <DateFilters range={range} onChange={value => { setRange(value); setFilters({}); }} />}
        {options.length > 0 && <TextField select label={report.key === 'balances' ? 'Account type' : 'Group by'}
          value={group} onChange={e => setSelectedGroup(e.target.value)}>
          {options.map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
        </TextField>}
        {(report.columns || report.key === 'balances') && <TextField label={report.columns ? 'Search records' : 'Name or phone'}
          type="search" value={filters.search || ''} onChange={e => change('search', e.target.value)} />}
        {fields.map(f => <TextField select key={f.key} label={f.label} value={filters[f.key] ?? ''}
          slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
          onChange={e => change(f.key, e.target.value)}>
          <MenuItem value="">All</MenuItem>
          {f.options.map(o => <MenuItem key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</MenuItem>)}
        </TextField>)}
      </div>
      <Button aria-label="Reset filters" size="small" startIcon={<ResetIcon />} onClick={() => {
        setRange(defaultRange()); setFilters({}); setSelectedGroup('');
      }}>Reset</Button>
    </section>
    {invalid && <Alert severity="warning">Choose an end date on or after the start date.</Alert>}
    {!invalid && !active && <LinearProgress />}
    {(active?.error || pdfError) && <Alert severity="error">{active?.error || pdfError}</Alert>}
    {data && <Box id="report" role="region" aria-label="Report preview" ref={preview} key={JSON.stringify([query, filters, group])}>
      <Typography sx={{ display: 'none', '@media print': { display: 'block' }, fontWeight: 700 }}>{report.label}</Typography>
      <Typography sx={{ display: 'none', '@media print': { display: 'block' }, mb: 2 }}>{summary}</Typography>
      <Component report={report} data={data} group={group} />
    </Box>}
  </>;
}
