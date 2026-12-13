import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { amountInWords, toPaise, stateName } from '@apm/shared';

const FONT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts');
const FONTS = {
  latin: path.join(FONT_DIR, 'NotoSans-Regular.ttf'), latinB: path.join(FONT_DIR, 'NotoSans-Bold.ttf'),
  deva: path.join(FONT_DIR, 'NotoSansDevanagari-Regular.ttf'), devaB: path.join(FONT_DIR, 'NotoSansDevanagari-Bold.ttf'),
};

const L = {
  en: {
    taxInvoice: 'TAX INVOICE', billOfSupply: 'BILL OF SUPPLY', creditNote: 'CREDIT NOTE', invoiceNo: 'Invoice No', creditNoteNo: 'Credit Note No', date: 'Date',
    billTo: 'Bill To', phone: 'Phone', gstin: 'GSTIN', place: 'Place of Supply', origInvoice: 'Original Invoice', item: 'Item', hsn: 'HSN', qty: 'Qty', rate: 'Rate',
    disc: 'Disc %', taxable: 'Taxable', gstPct: 'GST %', amount: 'Amount', subtotal: 'Subtotal', discount: 'Discount', taxableValue: 'Taxable Value',
    cgst: 'CGST', sgst: 'SGST', igst: 'IGST', roundOff: 'Round Off', grandTotal: 'Grand Total', received: 'Amount Received', balance: 'Balance Due',
    words: 'Amount in Words', terms: 'Terms & Conditions', bank: 'Bank Details', sign: 'Authorised Signatory', taxSummary: 'Tax Summary', total: 'Total',
    reason: 'Reason', refund: 'Refund Paid', page: 'Page', of: 'of', for: 'For', tax: 'Tax', creditAmt: 'Credit Note Value', state: 'State',
  },
  mr: {
    taxInvoice: 'कर बीजक', billOfSupply: 'पुरवठा बिल', creditNote: 'क्रेडिट नोट', invoiceNo: 'बीजक क्र.', creditNoteNo: 'क्रेडिट नोट क्र.', date: 'दिनांक',
    billTo: 'ग्राहक', phone: 'दूरध्वनी', gstin: 'जीएसटीआयएन', place: 'पुरवठ्याचे ठिकाण', origInvoice: 'मूळ बीजक', item: 'तपशील', hsn: 'एचएसएन', qty: 'प्रमाण',
    rate: 'दर', disc: 'सूट %', taxable: 'करपात्र', gstPct: 'जीएसटी %', amount: 'रक्कम', subtotal: 'उप-बेरीज', discount: 'सूट', taxableValue: 'करपात्र मूल्य',
    cgst: 'सीजीएसटी', sgst: 'एसजीएसटी', igst: 'आयजीएसटी', roundOff: 'पूर्णांक समायोजन', grandTotal: 'एकूण रक्कम', received: 'मिळालेली रक्कम', balance: 'येणे बाकी',
    words: 'अक्षरी रक्कम', terms: 'अटी व शर्ती', bank: 'बँक तपशील', sign: 'अधिकृत स्वाक्षरीकर्ता', taxSummary: 'कर सारांश', total: 'एकूण',
    reason: 'कारण', refund: 'परतावा दिला', page: 'पृष्ठ', of: '/', for: 'साठी', tax: 'कर', creditAmt: 'क्रेडिट नोट मूल्य', state: 'राज्य',
  },
};

const DEVA = /[\u0900-\u097F\u200C\u200D]/;
const MARGIN = 34;
const W = 595.28 - MARGIN * 2;
const INK = '#14213d'; const GOLD = '#b8860b'; const GREY = '#667085'; const LINE = '#d0d5dd'; const HEAD_BG = '#14213d';

const nf = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n) => nf.format(Number(n) || 0);
const qtyFmt = (n) => String(Number(Number(n).toFixed(3)));

// Split text into runs so Devanagari and Latin each use a font that has their glyphs.
// Neutral characters (spaces, digits, punctuation) take the script of the next real letter, else the previous one.
const NEUTRAL = /[\s\d.,:;()/%\-_₹+&#'"*@!?]/;
function runs(s) {
  const chars = [...String(s ?? '')];
  const kinds = chars.map((ch) => (DEVA.test(ch) ? 'deva' : NEUTRAL.test(ch) ? null : 'latin'));
  let next = null;
  for (let i = chars.length - 1; i >= 0; i--) { if (kinds[i]) next = kinds[i]; else kinds[i] = next; }
  let prev = 'latin';
  for (let i = 0; i < chars.length; i++) { if (!kinds[i]) kinds[i] = prev; else prev = kinds[i]; }
  const out = [];
  chars.forEach((ch, i) => {
    if (out.length && out[out.length - 1].kind === kinds[i]) out[out.length - 1].text += ch; else out.push({ kind: kinds[i], text: ch });
  });
  return out;
}
const fontFor = (kind, bold) => (kind === 'deva' ? (bold ? 'devaB' : 'deva') : (bold ? 'latinB' : 'latin'));

function widthOf(doc, s, size, bold) {
  let w = 0;
  for (const r of runs(s)) { doc.font(fontFor(r.kind, bold)).fontSize(size); w += doc.widthOfString(r.text); }
  return w;
}
function wrap(doc, s, size, bold, maxW) {
  const lines = [];
  for (const para of String(s ?? '').split('\n')) {
    let cur = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = cur ? `${cur} ${word}` : word;
      if (widthOf(doc, next, size, bold) <= maxW || !cur) cur = next; else { lines.push(cur); cur = word; }
    }
    lines.push(cur);
  }
  return lines.length ? lines : [''];
}
/** Draw text at (x,y); align within width. Returns height used. */
function draw(doc, s, x, y, { size = 9, bold = false, color = INK, width, align = 'left' } = {}) {
  const lines = width ? wrap(doc, s, size, bold, width) : String(s ?? '').split('\n');
  const lh = size * 1.45;
  lines.forEach((line, i) => {
    const w = widthOf(doc, line, size, bold);
    let cx = x;
    if (width && align === 'right') cx = x + width - w; else if (width && align === 'center') cx = x + (width - w) / 2;
    doc.fillColor(color);
    for (const r of runs(line)) {
      doc.font(fontFor(r.kind, bold)).fontSize(size);
      doc.text(r.text, cx, y + i * lh, { lineBreak: false });
      cx += doc.widthOfString(r.text);
    }
  });
  return lines.length * lh;
}

function newDoc() {
  const doc = new PDFDocument({ size: 'A4', margin: MARGIN, bufferPages: true, info: { Producer: 'AutoParts Manager' } });
  for (const [k, f] of Object.entries(FONTS)) doc.registerFont(k, f);
  return doc;
}
const collect = (doc) => new Promise((resolve, reject) => {
  const bufs = []; doc.on('data', (d) => bufs.push(d)); doc.on('end', () => resolve(Buffer.concat(bufs))); doc.on('error', reject); doc.end();
});

function header(doc, t, lang, shop, { title, number, numberLabel, date }) {
  const name = (lang === 'mr' && shop.shop_name_mr) || shop.shop_name;
  const addr = (lang === 'mr' && shop.address_mr) || shop.address;
  let y = MARGIN;
  doc.rect(MARGIN, y, W, 4).fill(GOLD);
  y += 12;
  const left = W * 0.6;
  y += draw(doc, name, MARGIN, y, { size: 16, bold: true, width: left });
  if (addr) y += draw(doc, addr, MARGIN, y, { size: 8.5, color: GREY, width: left });
  const contact = [shop.phone && `${t.phone}: ${shop.phone}`, shop.email].filter(Boolean).join('   ');
  if (contact) y += draw(doc, contact, MARGIN, y, { size: 8.5, color: GREY, width: left });
  if (shop.gstin) y += draw(doc, `${t.gstin}: ${shop.gstin}`, MARGIN, y, { size: 9, bold: true, width: left });
  y += draw(doc, `${t.state}: ${stateName(shop.state_code, lang)} (${shop.state_code})`, MARGIN, y, { size: 8.5, color: GREY, width: left });
  const rx = MARGIN + left + 10; const rw = W - left - 10;
  let ry = MARGIN + 12;
  ry += draw(doc, title, rx, ry, { size: 13, bold: true, color: GOLD, width: rw, align: 'right' });
  ry += 4;
  ry += draw(doc, `${numberLabel}: ${number}`, rx, ry, { size: 10, bold: true, width: rw, align: 'right' });
  ry += draw(doc, `${t.date}: ${date}`, rx, ry, { size: 9.5, width: rw, align: 'right' });
  y = Math.max(y, ry) + 8;
  doc.moveTo(MARGIN, y).lineTo(MARGIN + W, y).strokeColor(LINE).lineWidth(0.8).stroke();
  return y + 8;
}

function partyBox(doc, t, lang, y, { name, phone, gstin, address, place, extra }) {
  let h = 0;
  const colW = W / 2 - 8;
  h += draw(doc, t.billTo, MARGIN, y, { size: 8, bold: true, color: GREY });
  h += draw(doc, name, MARGIN, y + h, { size: 10.5, bold: true, width: colW });
  if (address) h += draw(doc, address, MARGIN, y + h, { size: 8.5, color: GREY, width: colW });
  const meta = [phone && `${t.phone}: ${phone}`, gstin && `${t.gstin}: ${gstin}`].filter(Boolean).join('   ');
  if (meta) h += draw(doc, meta, MARGIN, y + h, { size: 8.5, width: colW });
  let rh = 0;
  const rx = MARGIN + W / 2 + 8;
  if (place) rh += draw(doc, `${t.place}: ${stateName(place, lang)} (${place})`, rx, y, { size: 9, width: colW, align: 'right' });
  if (extra) rh += draw(doc, extra, rx, y + rh, { size: 9, width: colW, align: 'right' });
  return y + Math.max(h, rh) + 10;
}

function table(doc, t, y, cols, rows, { onPage }) {
  const drawHead = (yy) => {
    doc.rect(MARGIN, yy, W, 20).fill(HEAD_BG);
    let x = MARGIN;
    for (const c of cols) { draw(doc, c.label, x + 3, yy + 5, { size: 8, bold: true, color: '#ffffff', width: c.w - 6, align: c.align }); x += c.w; }
    return yy + 20;
  };
  y = drawHead(y);
  rows.forEach((row, ri) => {
    const heights = cols.map((c) => wrap(doc, row[c.key], 8.5, false, c.w - 6).length * 8.5 * 1.45);
    const rh = Math.max(...heights) + 7;
    if (y + rh > 841.89 - MARGIN - 40) { doc.addPage(); y = drawHead(onPage ? onPage() : MARGIN); }
    if (ri % 2) doc.rect(MARGIN, y, W, rh).fill('#f5f6f8');
    let x = MARGIN;
    for (const c of cols) { draw(doc, row[c.key], x + 3, y + 3.5, { size: 8.5, width: c.w - 6, align: c.align }); x += c.w; }
    y += rh;
  });
  doc.moveTo(MARGIN, y).lineTo(MARGIN + W, y).strokeColor(LINE).lineWidth(0.8).stroke();
  return y + 8;
}

function ensure(doc, y, need) {
  if (y + need > 841.89 - MARGIN - 40) { doc.addPage(); return MARGIN; }
  return y;
}

function totalsBlock(doc, y, pairs) {
  const x = MARGIN + W - 240; const w = 240;
  y = ensure(doc, y, pairs.length * 15 + 10);
  for (const p of pairs) {
    if (p.rule) { doc.moveTo(x, y + 1).lineTo(x + w, y + 1).strokeColor(INK).lineWidth(0.8).stroke(); y += 4; }
    draw(doc, p.label, x, y, { size: p.big ? 11 : 9, bold: !!p.bold || !!p.big, color: p.color ?? INK, width: w - 90 });
    draw(doc, p.value, x + w - 90, y, { size: p.big ? 11 : 9, bold: !!p.bold || !!p.big, color: p.color ?? INK, width: 90, align: 'right' });
    y += p.big ? 18 : 14.5;
  }
  return y + 4;
}

function taxSummary(doc, t, y, lines) {
  const map = new Map();
  for (const l of lines) {
    const k = `${l.hsn_code || '-'}|${l.gst_rate}`;
    const e = map.get(k) ?? { hsn: l.hsn_code || '-', rate: l.gst_rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    e.taxable += toPaise(l.taxable_value); e.cgst += toPaise(l.cgst); e.sgst += toPaise(l.sgst); e.igst += toPaise(l.igst);
    map.set(k, e);
  }
  const rows = [...map.values()].map((e) => ({ hsn: e.hsn, taxable: money(e.taxable / 100), rate: `${e.rate}%`, cgst: money(e.cgst / 100), sgst: money(e.sgst / 100), igst: money(e.igst / 100), tax: money((e.cgst + e.sgst + e.igst) / 100) }));
  const cols = [
    { key: 'hsn', label: t.hsn, w: 90 }, { key: 'taxable', label: t.taxable, w: 87, align: 'right' }, { key: 'rate', label: t.gstPct, w: 50, align: 'right' },
    { key: 'cgst', label: t.cgst, w: 75, align: 'right' }, { key: 'sgst', label: t.sgst, w: 75, align: 'right' }, { key: 'igst', label: t.igst, w: 75, align: 'right' }, { key: 'tax', label: t.tax, w: 75, align: 'right' },
  ];
  y = ensure(doc, y, 20 + rows.length * 18 + 24);
  y += draw(doc, t.taxSummary, MARGIN, y, { size: 8.5, bold: true, color: GREY }) + 2;
  return table(doc, t, y, cols, rows, {});
}

function footer(doc, t, lang, shop, y, { words, notes, terms }) {
  y = ensure(doc, y, 110);
  y += draw(doc, `${t.words}:`, MARGIN, y, { size: 8, bold: true, color: GREY });
  y += draw(doc, words, MARGIN, y, { size: 9.5, bold: true, width: W }) + 4;
  if (notes) y += draw(doc, notes, MARGIN, y, { size: 8.5, color: GREY, width: W }) + 2;
  const colW = W * 0.58;
  let ly = y;
  if (shop.bank_details) { ly += draw(doc, t.bank, MARGIN, ly, { size: 8, bold: true, color: GREY }); ly += draw(doc, shop.bank_details, MARGIN, ly, { size: 8.5, width: colW }) + 3; }
  if (terms) { ly += draw(doc, t.terms, MARGIN, ly, { size: 8, bold: true, color: GREY }); ly += draw(doc, terms, MARGIN, ly, { size: 8, color: GREY, width: colW }); }
  const name = (lang === 'mr' && shop.shop_name_mr) || shop.shop_name;
  const sx = MARGIN + W - 190;
  draw(doc, `${t.for} ${name}`, sx, y, { size: 9, bold: true, width: 190, align: 'right' });
  const sy = Math.max(y + 48, ly);
  doc.moveTo(sx, sy - 6).lineTo(sx + 190, sy - 6).strokeColor(LINE).stroke();
  draw(doc, t.sign, sx, sy, { size: 8.5, color: GREY, width: 190, align: 'right' });
}

function pageNumbers(doc, t) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    draw(doc, `${t.page} ${i + 1} ${t.of} ${range.count}`, MARGIN, 841.89 - MARGIN - 6, { size: 8, color: GREY, width: W, align: 'center' });
  }
}

const itemCols = (t, gst) => (gst
  ? [{ key: 'n', label: '#', w: 20 }, { key: 'name', label: t.item, w: 188 }, { key: 'hsn', label: t.hsn, w: 46 }, { key: 'qty', label: t.qty, w: 42, align: 'right' },
    { key: 'rate', label: t.rate, w: 50, align: 'right' }, { key: 'disc', label: t.disc, w: 32, align: 'right' }, { key: 'taxable', label: t.taxable, w: 56, align: 'right' },
    { key: 'gst', label: t.gstPct, w: 32, align: 'right' }, { key: 'amount', label: t.amount, w: 61, align: 'right' }]
  : [{ key: 'n', label: '#', w: 24 }, { key: 'name', label: t.item, w: 233 }, { key: 'qty', label: t.qty, w: 60, align: 'right' }, { key: 'rate', label: t.rate, w: 70, align: 'right' },
    { key: 'disc', label: t.disc, w: 45, align: 'right' }, { key: 'amount', label: t.amount, w: 95, align: 'right' }]);

export async function saleInvoicePdf(sale, shop, lang = 'en') {
  const t = L[lang]; const gst = sale.doc_type === 'gst';
  const doc = newDoc();
  const head = () => header(doc, t, lang, shop, { title: gst ? t.taxInvoice : t.billOfSupply, number: sale.invoice_no, numberLabel: t.invoiceNo, date: sale.invoice_date });
  let y = head();
  y = partyBox(doc, t, lang, y, { name: sale.customer_name, phone: sale.customer_phone, gstin: sale.customer_gstin, address: sale.customer_address, place: gst ? sale.place_of_supply : null });
  const rows = sale.items.map((i, k) => ({
    n: String(k + 1), name: `${i.product_name}\n${i.product_code}`, hsn: i.hsn_code, qty: `${qtyFmt(i.qty)} ${i.unit}`, rate: money(i.unit_price), disc: i.discount_pct ? `${i.discount_pct}%` : '-',
    taxable: money(i.taxable_value), gst: `${i.gst_rate}%`, amount: money(i.line_total),
  }));
  y = table(doc, t, y, itemCols(t, gst), rows, { onPage: head });
  const intra = Number(sale.igst_total) === 0;
  const pairs = [
    { label: t.subtotal, value: money(sale.subtotal) },
    ...(Number(sale.discount_total) ? [{ label: t.discount, value: `- ${money(sale.discount_total)}` }] : []),
    { label: t.taxableValue, value: money(sale.taxable_total) },
    ...(gst ? (intra ? [{ label: t.cgst, value: money(sale.cgst_total) }, { label: t.sgst, value: money(sale.sgst_total) }] : [{ label: t.igst, value: money(sale.igst_total) }]) : []),
    ...(Number(sale.round_off) ? [{ label: t.roundOff, value: money(sale.round_off) }] : []),
    { label: t.grandTotal, value: `₹ ${money(sale.grand_total)}`, big: true, rule: true },
  ];
  const net = Number(sale.grand_total) - Number(sale.return_total);
  if (Number(sale.return_total)) pairs.push({ label: t.creditAmt, value: `- ${money(sale.return_total)}`, color: GREY });
  pairs.push({ label: t.received, value: money(Number(sale.amount_received) - Number(sale.refunded_total)) });
  if (Number(sale.balance_due) > 0) pairs.push({ label: t.balance, value: `₹ ${money(sale.balance_due)}`, bold: true, color: '#b42318' });
  y = totalsBlock(doc, y, pairs);
  if (gst) y = taxSummary(doc, t, y, sale.items);
  footer(doc, t, lang, shop, y, { words: amountInWords(toPaise(net > 0 ? sale.grand_total : sale.grand_total), lang), notes: sale.notes, terms: (lang === 'mr' && shop.invoice_terms_mr) || shop.invoice_terms });
  pageNumbers(doc, t);
  return collect(doc);
}

export async function saleReturnPdf(ret, sale, shop, lang = 'en') {
  const t = L[lang]; const gst = sale.doc_type === 'gst';
  const doc = newDoc();
  const head = () => header(doc, t, lang, shop, { title: t.creditNote, number: ret.return_no, numberLabel: t.creditNoteNo, date: ret.return_date });
  let y = head();
  y = partyBox(doc, t, lang, y, { name: sale.customer_name, phone: sale.customer_phone, gstin: sale.customer_gstin, address: sale.customer_address, place: gst ? sale.place_of_supply : null, extra: `${t.origInvoice}: ${sale.invoice_no}` });
  const rows = ret.items.map((i, k) => ({ n: String(k + 1), name: `${i.product_name}\n${i.product_code}`, hsn: i.hsn_code, qty: `${qtyFmt(i.qty)} ${i.unit}`, rate: '', disc: '', taxable: money(i.taxable_value), gst: `${i.gst_rate}%`, amount: money(i.line_total) }));
  const cols = gst ? itemCols(t, true) : itemCols(t, false);
  y = table(doc, t, y, cols, rows, { onPage: head });
  const intra = Number(ret.igst_total) === 0;
  const pairs = [
    { label: t.taxableValue, value: money(ret.taxable_total) },
    ...(gst ? (intra ? [{ label: t.cgst, value: money(ret.cgst_total) }, { label: t.sgst, value: money(ret.sgst_total) }] : [{ label: t.igst, value: money(ret.igst_total) }]) : []),
    ...(Number(ret.round_off) ? [{ label: t.roundOff, value: money(ret.round_off) }] : []),
    { label: t.creditAmt, value: `₹ ${money(ret.return_total)}`, big: true, rule: true },
  ];
  if (Number(ret.refund_amount)) pairs.push({ label: t.refund, value: money(ret.refund_amount) });
  y = totalsBlock(doc, y, pairs);
  if (gst) y = taxSummary(doc, t, y, ret.items);
  footer(doc, t, lang, shop, y, { words: amountInWords(toPaise(ret.return_total), lang), notes: ret.reason ? `${t.reason}: ${ret.reason}` : '', terms: '' });
  pageNumbers(doc, t);
  return collect(doc);
}
