/**
 * Order slips as one PDF, for one order or many, on any paper size.
 * Owner rule (2 Jan 2027): a slip never shows the seller's mobile number; help and returns go to BioCart.
 */
import type { PDFEmbeddedPage, PDFFont, PDFPage } from 'pdf-lib';
import { BUSINESS_CONFIG } from '../config/businessConfig';

export const PAPER_SIZES = {
  A2: { label: 'A2', w: 1190.55, h: 1683.78 },
  A4: { label: 'A4', w: 595.28, h: 841.89 },
  A5: { label: 'A5', w: 419.53, h: 595.28 },
  A6: { label: 'A6', w: 297.64, h: 419.53 },
  LEGAL: { label: 'Legal', w: 612, h: 1008 },
  LABEL: { label: '4×6 inch', w: 288, h: 432 },
} as const;
export type PaperSize = keyof typeof PAPER_SIZES;
export type PrintContent = 'slip' | 'label' | 'both';
export interface PrintSetup { paper: PaperSize; slip: PaperSize; content: PrintContent; start: number }
export const DEFAULT_SETUP: PrintSetup = { paper: 'A4', slip: 'A6', content: 'slip', start: 0 };

export interface SheetGrid { w: number; h: number; cols: number; rows: number }

/** How many slips of one size fit on a sheet; the sheet is turned sideways when more fit that way. */
export function sheetGrid(paper: PaperSize, slip: PaperSize): SheetGrid | null {
  const p = PAPER_SIZES[paper], s = PAPER_SIZES[slip];
  const fit = (w: number, h: number): SheetGrid => ({ w, h, cols: Math.floor((w + 2) / s.w), rows: Math.floor((h + 2) / s.h) });
  const tall = fit(p.w, p.h), wide = fit(p.h, p.w);
  const best = wide.cols * wide.rows > tall.cols * tall.rows ? wide : tall;
  return best.cols * best.rows > 0 ? best : null;
}

const setupKey = (vendorId: string) => `biocart_print_setup_${vendorId}`;
export function loadPrintSetup(vendorId: string): PrintSetup {
  try {
    const s = { ...DEFAULT_SETUP, ...JSON.parse(localStorage.getItem(setupKey(vendorId)) || '{}') } as PrintSetup;
    const grid = s.paper in PAPER_SIZES && s.slip in PAPER_SIZES ? sheetGrid(s.paper, s.slip) : null;
    if (!grid || !['slip', 'label', 'both'].includes(s.content)) return DEFAULT_SETUP;
    return { ...s, start: Math.min(Math.max(0, Math.floor(Number(s.start) || 0)), grid.cols * grid.rows - 1) };
  } catch { return DEFAULT_SETUP; }
}
export function savePrintSetup(vendorId: string, s: PrintSetup) {
  try { localStorage.setItem(setupKey(vendorId), JSON.stringify(s)); } catch { /* private window: the setup is not kept */ }
}

export interface SlipData {
  orderNumber: string; date: string; awb: string | null; cod: number;
  to: { name: string; phone: string; address: string; cityLine: string };
  items: Array<{ name: string; quantity: number; price: number; total: number }>;
  subtotal: number; discount: number; delivery: number; total: number;
}

const toDate = (v: any) => (v?.seconds ? new Date(v.seconds * 1000) : v ? new Date(v) : new Date());
/** A mobile number typed into a product name would otherwise reach the customer. */
export const withoutPhone = (s: string) => String(s || '').replace(/(?:\+?91[\s-]?|\b0)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '').replace(/\s{2,}/g, ' ').trim();

export function slipFromOrder(o: any, awb?: string | null): SlipData {
  const f = o.fulfilment || {};
  const subtotal = Number(o.subtotal) || 0;
  const paidPaise = Number(o.customerPaidPaise ?? subtotal * 100);
  const cod = Number(f.codAmountPaise) || 0;
  const delivery = cod > 0 ? (cod - paidPaise) / 100 : 0;
  return {
    orderNumber: String(o.orderNumber), awb: awb || null, cod: cod / 100,
    date: toDate(o.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    to: {
      name: String(f.name || 'Customer'), phone: String(f.phone || ''), address: String(f.address || ''),
      cityLine: `${[f.city, f.state].filter(Boolean).join(', ')}${f.zip ? ` - ${f.zip}` : ''}`,
    },
    items: (o.items || []).map((i: any) => ({ name: withoutPhone(`${i.name}${i.variant ? ` (${i.variant})` : ''}`), quantity: Number(i.quantity) || 0, price: Number(i.price) || 0, total: Number(i.total ?? i.price * i.quantity) || 0 })),
    subtotal, discount: Math.max(0, subtotal - paidPaise / 100), delivery, total: paidPaise / 100 + delivery,
  };
}

export interface PrintJob { slip?: SlipData; label?: Uint8Array }

const GREEN = [0, 0.27, 0.26], INK = [0.07, 0.09, 0.12], SOFT = [0.36, 0.39, 0.43];
const PLAIN = /^[\x20-\x7E]*$/;

export async function orderPrintPdf(jobs: PrintJob[], setup: PrintSetup, care: { phone: string; email: string }): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const grid = sheetGrid(setup.paper, setup.slip);
  if (!grid) throw new Error('This slip size is bigger than the paper.');
  const pdf = await PDFDocument.create();
  pdf.setTitle('BioCart orders');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const cw = grid.w / grid.cols, ch = grid.h / grid.rows, perSheet = grid.cols * grid.rows;
  const col = (c: number[]) => rgb(c[0], c[1], c[2]);

  let page: PDFPage | null = null, used = Math.min(Math.max(0, setup.start), perSheet - 1);
  /** Top left corner of the next free place. */
  const nextCell = () => {
    if (!page || used >= perSheet) {
      if (page) used = 0;
      page = pdf.addPage([grid.w, grid.h]);
      const cut = { thickness: 0.5, color: rgb(0.72, 0.74, 0.77), dashArray: [4, 4] };
      for (let c = 1; c < grid.cols; c++) page.drawLine({ start: { x: c * cw, y: 0 }, end: { x: c * cw, y: grid.h }, ...cut });
      for (let r = 1; r < grid.rows; r++) page.drawLine({ start: { x: 0, y: r * ch }, end: { x: grid.w, y: r * ch }, ...cut });
    }
    const at = { x: (used % grid.cols) * cw, top: grid.h - Math.floor(used / grid.cols) * ch };
    used++;
    return at;
  };

  // PDF's built-in letters have no Telugu or Hindi. Such a line is drawn by the phone or computer at print quality.
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  const css = (size: number, f: PDFFont) => `${f === bold ? 700 : 400} ${size}px "Noto Sans Telugu", "Noto Sans Devanagari", "Noto Sans", "Nirmala UI", Arial, sans-serif`;
  const clean = (s: string) => String(s ?? '').replace(/₹/g, 'Rs ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—−]/g, '-').replace(/×/g, 'x').replace(/\s+/g, ' ').trim();
  const measure = (t: string, f: PDFFont, size: number) => {
    if (PLAIN.test(t) || !canvas) return f.widthOfTextAtSize(t.replace(/[^\x20-\x7E]/g, '?'), size);
    canvas.font = css(size, f);
    return canvas.measureText(t).width;
  };
  const wrap = (s: string, f: PDFFont, size: number, max: number): string[] => {
    const out: string[] = []; let line = '';
    for (const word of clean(s).split(' ')) {
      let w = word;
      if (measure(line ? `${line} ${w}` : w, f, size) <= max) { line = line ? `${line} ${w}` : w; continue; }
      if (line) out.push(line);
      while (measure(w, f, size) > max && w.length > 1) {
        let n = w.length - 1;
        while (n > 1 && measure(w.slice(0, n), f, size) > max) n--;
        out.push(w.slice(0, n)); w = w.slice(n);
      }
      line = w;
    }
    if (line) out.push(line);
    return out;
  };
  const draw = async (s: string, x: number, y: number, size: number, f = font, color = INK, right = false) => {
    const t = clean(s); if (!t) return;
    const w = measure(t, f, size), left = right ? x - w : x;
    if (PLAIN.test(t) || !canvas) { page!.drawText(t.replace(/[^\x20-\x7E]/g, '?'), { x: left, y, size, font: f, color: col(color) }); return; }
    const k = 6, c = document.createElement('canvas');
    c.width = Math.ceil((w + 2) * k); c.height = Math.ceil(size * 1.7 * k);
    const g = c.getContext('2d')!;
    g.scale(k, k); g.font = css(size, f); g.textBaseline = 'alphabetic';
    g.fillStyle = `rgb(${color.map((v) => Math.round(v * 255)).join(',')})`;
    g.fillText(t, 0, size * 1.2);
    page!.drawImage(await pdf.embedPng(c.toDataURL('image/png')), { x: left, y: y - size * 0.5, width: c.width / k, height: c.height / k });
  };

  const s = Math.max(0.95, Math.min(cw / 297, ch / 419) ** 0.75);
  const pad = 15 * s, inner = cw - 2 * pad;
  const money = (n: number) => `Rs ${n.toFixed(2)}`;
  const back = BUSINESS_CONFIG.returnAddress;

  const drawSlip = async (d: SlipData) => {
    let L = 0, R = 0, y = 0, bottom = 0, part = 0;
    const rule = (gap = 11) => { page!.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.7 * s, color: rgb(0.7, 0.72, 0.75) }); y -= gap * s; };
    const block = async (text: string, size: number, f = font, color = INK) => { for (const t of wrap(text, f, size * s, inner)) { await draw(t, L, y, size * s, f, color); y -= size * 1.22 * s; } };
    const open = async () => {
      const at = nextCell(); part++;
      L = at.x + pad; R = L + inner; y = at.top - pad - 12 * s; bottom = at.top - ch + pad;
      await draw('BioCart', L, y, 16 * s, bold, GREEN);
      await draw(d.orderNumber, R, y + 2 * s, 10.5 * s, bold, INK, true); y -= 11 * s;
      await draw('Order slip', L, y, 7.5 * s, font, SOFT);
      await draw(part > 1 ? `Continued, page ${part}` : d.date, R, y, 7.5 * s, font, SOFT, true); y -= 7 * s;
      rule();
    };
    const priceR = () => R - 56 * s, qtyR = () => priceR() - 54 * s;
    const head = async () => {
      await draw('ITEM', L, y, 7 * s, bold, SOFT); await draw('QTY', qtyR(), y, 7 * s, bold, SOFT, true);
      await draw('PRICE', priceR(), y, 7 * s, bold, SOFT, true); await draw('TOTAL', R, y, 7 * s, bold, SOFT, true); y -= 11 * s;
    };

    await open();
    await draw(d.cod > 0 ? `COD: collect ${money(d.cod)}` : 'PREPAID', L, y - 2 * s, 11.5 * s, bold);
    if (d.awb) await draw(`EKART ${d.awb}`, R, y - 2 * s, 8 * s, font, INK, true);
    y -= 11 * s; rule();
    await draw('DELIVER TO', L, y, 7 * s, bold, SOFT); y -= 13 * s;
    await block(d.to.name, 11.5, bold);
    await block(d.to.address, 9);
    await block(d.to.cityLine, 10, bold);
    if (d.to.phone) await block(`Phone: ${d.to.phone}`, 9.5);
    y += 3 * s; rule();

    await head();
    const nameW = qtyR() - 22 * s - L;
    for (const it of d.items) {
      const lines = wrap(it.name, font, 8.8 * s, nameW).slice(0, 4);
      if (y - (lines.length - 1) * 10.5 * s < bottom) { await open(); await head(); }
      await draw(`${it.quantity}`, qtyR(), y, 9.5 * s, bold, INK, true);
      await draw(it.price.toFixed(2), priceR(), y, 8.8 * s, font, INK, true);
      await draw(it.total.toFixed(2), R, y, 8.8 * s, bold, INK, true);
      for (const t of lines) { await draw(t, L, y, 8.8 * s); y -= 10.5 * s; }
      y -= 2.5 * s;
    }

    const sums: Array<[string, string, boolean]> = [];
    if (d.discount > 0.004 || d.delivery > 0.004) sums.push(['Items', money(d.subtotal), false]);
    if (d.discount > 0.004) sums.push(['Discount', `- ${money(d.discount)}`, false]);
    if (d.delivery > 0.004) sums.push(['Delivery', money(d.delivery), false]);
    sums.push(['Total', money(d.total), true]);
    const from = `${back.street}, ${back.city}, ${back.state} - ${back.pincode}`;
    const footer = (14 + sums.length * 11.5 + 6 + 11 + 11 + 12 + wrap(from, font, 8 * s, inner).length * 9.8 + 2 * 10.4 + 2) * s;
    if (y - footer < bottom - 8 * s) await open(); else { y += 4 * s; rule(); }
    for (const [name, value, strong] of sums) {
      await draw(name, L, y, (strong ? 10.5 : 8.8) * s, strong ? bold : font); await draw(value, R, y, (strong ? 10.5 : 8.8) * s, strong ? bold : font, INK, true); y -= 11.5 * s;
    }
    y += 3 * s; rule();
    await draw('FROM / RETURN TO / HELP', L, y, 7 * s, bold, SOFT); y -= 11.5 * s;
    await block('BioCart', 9.5, bold);
    await block(from, 8);
    await block(`Customer care: ${care.phone}`, 8.5, bold);
    await block(`Email: ${care.email} | Web: biocart.in`, 8.5);
  };

  for (const job of jobs) {
    if (job.slip) await drawSlip(job.slip);
    if (job.label) {
      const src = await PDFDocument.load(job.label);
      const pages: PDFEmbeddedPage[] = await pdf.embedPdf(src, src.getPageIndices());
      for (const p of pages) {
        const at = nextCell(), k = Math.min((cw - 8) / p.width, (ch - 8) / p.height);
        page!.drawPage(p, { x: at.x + (cw - p.width * k) / 2, y: at.top - ch + (ch - p.height * k) / 2, xScale: k, yScale: k });
      }
    }
  }
  return pdf.save();
}

/** Sheets needed when every order takes one place; a very long order can take more. */
export const sheetCount = (places: number, setup: PrintSetup) => {
  const g = sheetGrid(setup.paper, setup.slip);
  return g && places ? Math.ceil((places + setup.start) / (g.cols * g.rows)) : 0;
};
