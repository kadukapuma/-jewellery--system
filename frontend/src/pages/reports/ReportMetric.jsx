import { Link } from 'react-router-dom';
import Open from '@mui/icons-material/NorthEast';

export default function ReportMetric({ label, value, unit, note, tone, to }) {
  return <div className="report-metric" data-stat-label={label} data-stat-value={[value, unit].filter(v => v != null).join(' ')}>
    {to ? <Link to={to}>{label} <Open sx={{ fontSize: 13 }} /></Link> : <span>{label}</span>}
    <strong className={tone === 'gold' ? 'highlight' : undefined}>{value}{unit && <small> {unit}</small>}</strong>
    {note && <small>{note}</small>}
  </div>;
}
