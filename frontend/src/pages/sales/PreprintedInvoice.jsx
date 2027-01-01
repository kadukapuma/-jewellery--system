import { createPortal } from 'react-dom';
import billForm from '../../assets/bill-form.webp';
import { formatAmount, formatDate, formatMoney } from '../../utils/format';

// The bill on the shop's pre-printed form (9.5 x 5.5 in continuous paper, hole strips included).
// On paper only the values print, placed in the blanks; on screen a picture of the form is behind them.
// All positions are in mm from the top-left corner of the paper, left hole strip included.
const FORM = {
  // Move everything on paper after a test print: + is right / down, - is left / up. The screen does not move.
  offsetX: 0,
  offsetY: 0,
  // Dotted lines: y is the line itself, the text sits just above it.
  name: { x: 36, y: 45.5, w: 139 },
  date: { x: 189, y: 45.5, w: 34 },
  address: { x: 40, y: 53.8, w: 183 },
  // No blank on the form for these: printed in the empty space above the shop's address.
  billNo: { x: 138, y: 16, w: 85, align: 'right' },
  rowsTop: 65.7,
  rowHeight: 6.29,
  rows: 9,
  columns: {
    qty: { x: 19.8, w: 17.5, align: 'center' },
    description: { x: 37.3, w: 99.5 },
    rate: { x: 137.1, w: 18.8, align: 'right' },
    grams: { x: 156.2, w: 19.1, align: 'center' },
    milligrams: { x: 175.3, w: 19, align: 'center' },
    amount: { x: 194.3, w: 28.8, align: 'right' },
  },
};

// The part of the paper shown in the picture (bill-form.webp): the printed bill without the hole strips.
const PICTURE = { x: 13.5, y: 3, w: 213, h: 133 };

const LINE_BOX = 6; // height of a text box on a dotted line
const ABOVE_LINE = 4.8; // from the top of that box to the dotted line

const CSS = `
  .bill-form { position: relative; overflow: hidden; }
  .bill-form div {
    position: absolute; box-sizing: border-box; padding: 0 0.7mm; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
    font-family: Arial, Helvetica, sans-serif; font-size: 10pt; color: #000;
  }
  .bill-screen { overflow-x: auto; max-width: ${PICTURE.w}mm; margin: 0 auto; }
  .bill-screen .bill-form {
    width: ${PICTURE.x + PICTURE.w}mm; height: ${PICTURE.y + PICTURE.h}mm; margin: -${PICTURE.y}mm 0 0 -${PICTURE.x}mm;
    background: url("${billForm}") ${PICTURE.x}mm ${PICTURE.y}mm / ${PICTURE.w}mm ${PICTURE.h}mm no-repeat;
  }
  .bill-screen .bill-form + .bill-form { margin-top: 2mm; }
  .bill-form-root { display: none; }
  @media print {
    @page { size: 9.5in 5.5in; margin: 0; }
    html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
    body > *:not(.bill-form-root) { display: none !important; }
    .bill-form-root { display: block; }
    /* A little shorter than the paper, so rounding never feeds an extra blank form. */
    .bill-form-root .bill-form { width: 241.3mm; height: 139.2mm; break-after: page; }
    .bill-form-root .bill-form:last-child { break-after: auto; }
    .bill-form-root .bill-form div { translate: ${FORM.offsetX}mm ${FORM.offsetY}mm; }
  }
`;

function Cell({ x, y, w, h, align = 'left', bold, children }) {
  return (
    <div style={{
      left: `${x}mm`, top: `${y}mm`, width: `${w}mm`, height: `${h}mm`, lineHeight: `${h}mm`,
      textAlign: align, fontWeight: bold ? 700 : 400,
    }}>
      {children}
    </div>
  );
}

const OnLine = ({ at, ...props }) => <Cell {...at} y={at.y - ABOVE_LINE} h={LINE_BOX} {...props} />;

const InRow = ({ row, column, ...props }) => (
  <Cell {...FORM.columns[column]} y={FORM.rowsTop + row * FORM.rowHeight} h={FORM.rowHeight} {...props} />
);

function ItemRow({ line, row }) {
  // Whole milligrams first, so 7.9996 g is 8 g 000 mg and never 7 g 1000 mg.
  const mg = Math.round(Number(line.net_weight_g) * 1000);
  return (
    <>
      <InRow row={row} column="qty">{line.qty}</InRow>
      <InRow row={row} column="description">{line.item_name} · {line.karat_name} · {line.item_code}</InRow>
      <InRow row={row} column="rate">{formatAmount(line.pound_price_used)}</InRow>
      <InRow row={row} column="grams">{Math.floor(mg / 1000)}</InRow>
      <InRow row={row} column="milligrams">{String(mg % 1000).padStart(3, '0')}</InRow>
      {/* Listed at the max price, as on screen; any discount is shown once above the total. */}
      <InRow row={row} column="amount">{formatMoney(Number(line.price_max) || line.line_total)}</InRow>
    </>
  );
}

function BillForms({ sale }) {
  const discount = Number(sale.discount) || 0;
  const totalRow = FORM.rows - 1;
  // Every form keeps its last rows free for the discount and total, which print on the last form only.
  const perForm = totalRow - (discount ? 1 : 0);
  const forms = [];
  for (let i = 0; i < sale.lines.length; i += perForm) forms.push(sale.lines.slice(i, i + perForm));

  return forms.map((lines, n) => (
    <section className="bill-form" key={lines[0].id}>
      <OnLine at={FORM.billNo} bold>
        {sale.status === 'cancelled' ? 'CANCELLED · ' : ''}{sale.invoice_no}{forms.length > 1 ? ` · Page ${n + 1} of ${forms.length}` : ''}
      </OnLine>
      <OnLine at={FORM.name}>{sale.customer_name || 'Walk-in customer'}</OnLine>
      <OnLine at={FORM.date}>{formatDate(sale.sale_date)}</OnLine>
      <OnLine at={FORM.address}>{sale.customer_address}</OnLine>
      {lines.map((line, row) => <ItemRow key={line.id} line={line} row={row} />)}
      {n === forms.length - 1 && (
        <>
          {discount > 0 && (
            <>
              <InRow row={totalRow - 1} column="description" align="right">Discount</InRow>
              <InRow row={totalRow - 1} column="amount">− {formatMoney(discount)}</InRow>
            </>
          )}
          <InRow row={totalRow} column="description" align="right" bold>Total</InRow>
          <InRow row={totalRow} column="amount" bold>{formatMoney(sale.total)}</InRow>
        </>
      )}
    </section>
  ));
}

export default function PreprintedInvoice({ sale }) {
  return (
    <>
      <style>{CSS}</style>
      <div className="bill-screen"><BillForms sale={sale} /></div>
      {/* The paper copy: the only thing left on the page while printing. */}
      {createPortal(<div className="bill-form-root"><BillForms sale={sale} /></div>, document.body)}
    </>
  );
}
