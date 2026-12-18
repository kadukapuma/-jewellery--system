import { Box, Button, ButtonBase, InputAdornment, TextField, Typography } from '@mui/material';
import Search from '@mui/icons-material/Search';
import ChevronRight from '@mui/icons-material/ChevronRight';
import Sales from '@mui/icons-material/BarChartOutlined';
import Refund from '@mui/icons-material/AssignmentReturnOutlined';
import Shipping from '@mui/icons-material/LocalShippingOutlined';
import Profit from '@mui/icons-material/TrendingUp';
import Stock from '@mui/icons-material/Inventory2Outlined';
import Scale from '@mui/icons-material/ScaleOutlined';
import Balance from '@mui/icons-material/AccountBalanceWalletOutlined';
import Invoice from '@mui/icons-material/ReceiptLongOutlined';
import Diamond from '@mui/icons-material/DiamondOutlined';
import Payments from '@mui/icons-material/PaymentsOutlined';
import Inventory from '@mui/icons-material/FactCheckOutlined';
import Jobs from '@mui/icons-material/HandymanOutlined';

const icons = {
  sales: Sales, 'sales-returns': Refund, 'purchase-returns': Shipping, profit: Profit,
  stock: Stock, wastage: Scale, balances: Balance, invoices: Invoice, 'sold-items': Diamond,
  receipts: Payments, inventory: Inventory, jobs: Jobs,
};

export default function ReportDirectory({ reports, search, setSearch, open }) {
  const list = reports.filter(r => (r.label + ' ' + r.description).toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <Box className="reports-heading">
      <Box>
        <h1>Reports</h1>
        <Typography variant="body2" color="text.secondary">Select a report to filter, preview and export.</Typography>
      </Box>
      <TextField type="search" placeholder="Search reports" value={search} onChange={e => setSearch(e.target.value)}
        sx={{ width: { xs: '100%', sm: 290 } }} slotProps={{
          htmlInput: { 'aria-label': 'Search reports' },
          input: { startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> },
        }} />
    </Box>
    {!list.length && <Box className="reports-empty">
      {reports.length ? <>No matching reports. <Button onClick={() => setSearch('')}>Clear search</Button></> : 'No reports available.'}
    </Box>}
    <div className="reports-directory">
      {['Summary reports', 'Detailed reports'].map((title, i) => {
        const group = list.filter(r => Boolean(r.columns) === Boolean(i));
        return group.length > 0 && <section key={title} className="reports-panel">
          <h2>{title} <span>{group.length}</span></h2>
          {group.map(r => {
            const Icon = icons[r.key];
            return <ButtonBase key={r.key} className="report-link" onClick={() => open(r.key)}>
              <span className="report-symbol"><Icon fontSize="small" /></span>
              <span className="report-name">{r.label}<small>{r.description}</small></span>
              <ChevronRight fontSize="small" />
            </ButtonBase>;
          })}
        </section>;
      })}
    </div>
  </>;
}
