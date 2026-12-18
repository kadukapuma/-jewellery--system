import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { todayYmd } from '../../utils/payments';

// ReportTable keeps off-page rows in the DOM. Read textContent so those rows
// and the same permission-dependent columns as the preview are exported.
function readTable(section) {
  const table = section.querySelector('table');
  const cells = row => Array.from(row.cells, cell => cell.textContent.trim());
  const header = table.tHead.rows[0];
  return {
    head: [cells(header)],
    body: Array.from(table.tBodies[0].rows, row => {
      const values = cells(row);
      if (row.cells.length === 1) return [{ content: values[0], colSpan: header.cells.length }];
      return row.hasAttribute('data-total')
        ? values.map(content => ({ content, styles: { fontStyle: 'bold', fillColor: [245, 239, 225] } }))
        : values;
    }),
    columnStyles: Object.fromEntries(Array.from(header.cells, (cell, i) => [i,
      { halign: cell.classList.contains('MuiTableCell-alignRight') ? 'right' : 'left' }])),
  };
}

// Built-in PDF fonts lack Sinhala and Tamil. Let the browser shape those
// cells with local fonts while keeping ordinary table text selectable.
function localScriptCells() {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const labels = new WeakMap();
  const font = '27px sans-serif';
  return {
    didParseCell({ cell }) {
      const text = cell.text.join(' ');
      if (!/[^\u0000-\u00ff\u2010-\u2026]/u.test(text)) return;
      labels.set(cell, text);
      ctx.font = font;
      const width = ctx.measureText(text).width / 3;
      cell.text = ['x'.repeat(Math.ceil(width / 4))];
    },
    willDrawCell({ cell }) {
      if (labels.has(cell)) cell.text = [];
    },
    didDrawCell({ cell, doc }) {
      if (!labels.has(cell)) return;
      const width = cell.width - 10;
      canvas.width = Math.ceil(width * 3);
      canvas.height = Math.ceil((cell.height - 8) * 3);
      ctx.font = font;
      ctx.fillStyle = '#333';
      ctx.textBaseline = 'middle';
      const lines = [];
      let line = '';
      for (const word of labels.get(cell).split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (line && ctx.measureText(next).width > canvas.width) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      lines.push(line);
      const step = canvas.height / lines.length;
      lines.forEach((str, i) => ctx.fillText(str, 0, (i + 0.5) * step, canvas.width));
      doc.addImage(canvas, 'PNG', cell.x + 5, cell.y + 4, width, canvas.height / 3);
    },
  };
}

export function downloadReport(node, report, summary, data) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4', compress: true });
  const { width, height } = doc.internal.pageSize;
  const margin = 32;
  doc.setProperties({ title: report.label });
  const section = node.querySelector('[data-report-table]');
  const table = readTable(section);
  const stats = Array.from(node.querySelectorAll('[data-stat-label]'), ({ dataset: d }) =>
    d.statLabel + ' ' + d.statValue);
  const notes = Array.from(node.querySelectorAll('[role="alert"]'), el => el.textContent);
  const headings = [summary, stats.join('   ·   '), ...notes].filter(Boolean);
  table.head.unshift(...headings.map(content => [{
    content, colSpan: table.head[0].length,
    styles: { fillColor: [249, 248, 245], textColor: [56, 48, 38], fontStyle: 'normal', halign: 'left' },
  }]));
  autoTable(doc, {
    ...localScriptCells(), ...table, startY: 48, margin: { left: margin, right: margin, top: 48, bottom: 36 },
    rowPageBreak: 'avoid', styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [91, 73, 41] }, alternateRowStyles: { fillColor: [249, 248, 245] },
  });
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'bold').setFontSize(16).setTextColor(56, 48, 38).text(report.label + ' - ' + section.dataset.reportTable, margin, 29);
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(100)
      .text('Generated ' + todayYmd(), width - margin, 28, { align: 'right' })
      .text(`Page ${page} of ${pages}`, width - margin, height - 18, { align: 'right' });
  }
  doc.save(`${report.key}_${data.from ? data.from + '_' + data.to : todayYmd()}.pdf`);
}
