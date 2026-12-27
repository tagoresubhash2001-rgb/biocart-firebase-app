/**
 * A seller's weekly billing report. The figures come from the server's settlement and order documents;
 * nothing is estimated here. A week runs Tuesday 00:00 to Monday 23:59 IST, the same as the settlement.
 */
import type { PDFFont, PDFPage } from 'pdf-lib';
import { formatPaise, sellerOrderMoney } from './sellerMoney';

const DAY = 86400_000;
const IST = 330 * 60_000;

export interface ReportWeek { cycleId: string; label: string; startIso: string; endIso: string; current: boolean }

const shortDate = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** The running week first, then the completed ones. cycleId matches settlement.ts: CYCLE-<Monday that ends the week>. */
export function reportWeeks(now: Date, count = 13): ReportWeek[] {
  const ist = new Date(now.getTime() + IST);
  const daysToMonday = (8 - ist.getUTCDay()) % 7;
  const thisMonday = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + daysToMonday);
  return Array.from({ length: count }, (_, i) => {
    const monday = thisMonday - i * 7 * DAY;
    const start = monday - 6 * DAY - IST;
    const end = monday + DAY - 1 - IST;
    return {
      cycleId: `CYCLE-${new Date(monday).toISOString().slice(0, 10)}`, label: `${shortDate(start)} to ${shortDate(end)}`,
      startIso: new Date(start).toISOString(), endIso: new Date(end).toISOString(), current: i === 0,
    };
  });
}

export interface BilledOrder {
  orderId: string; deliveredAt: string | null; products: string; weightGrams: number | null;
  itemsPaise: number; couponPaise: number; commissionPercent: number | null; commissionPaise: number; courierPaise: number;
  /** Courier above the seller's share, taken from a later payout instead of this one. */
  owedPaise: number; netPaise: number;
}
export interface ShippedOrder { orderId: string; shippedAt: string; products: string; weightGrams: number | null; status: string }

export interface WeeklyReport {
  week: ReportWeek; seller: string; status: string; holdReason: string; bank: string; utr: string; paidOn: string;
  shipped: ShippedOrder[];
  billed: BilledOrder[];
  totals: { itemsPaise: number; couponPaise: number; commissionPaise: number; courierPaise: number; owedPaise: number; grossPaise: number; deductedPaise: number; payoutPaise: number };
}

const STATUS_TEXT: Record<string, string> = {
  paid: 'Paid', processing: 'On the way to your bank', on_hold: 'On hold', offset_by_adjustments: 'Used for earlier deductions',
  ready_for_payment: 'To be paid', failed: 'Being checked', needs_review: 'Being checked',
};

const products = (so: any) => (so?.items || []).map((i: any) => `${i.quantity} x ${i.name}${i.variant ? ` (${i.variant})` : ''}`).join(', ');
const weight = (so: any): number | null => Number(so?.courier?.actualBillableGrams ?? so?.courier?.billableWeightGrams) || null;
const shippedAt = (so: any): string => String(so?.shippedAt || (so?.statusHistory || []).find((h: any) => h.status === 'shipped')?.at || '');

export function buildWeeklyReport(week: ReportWeek, seller: string, orders: any[], settlement: any | null): WeeklyReport {
  const byId = new Map(orders.map((o) => [String(o.orderNumber), o]));
  const inWeek = (iso: string) => iso >= week.startIso && iso <= week.endIso;

  const fromOrder = (so: any): BilledOrder => {
    const m = sellerOrderMoney(so);
    return {
      orderId: String(so.orderNumber), deliveredAt: so.deliveredAt || null, products: products(so), weightGrams: weight(so),
      itemsPaise: m.itemsPaise, couponPaise: m.sellerCouponPaise, commissionPercent: so.commissionPercent ?? null, commissionPaise: m.commissionPaise,
      courierPaise: m.courierPaise, owedPaise: m.owedPaise, netPaise: m.payoutPaise,
    };
  };

  // A settled week uses the figures frozen on the settlement. The running week lists delivered orders that wait for Tuesday.
  const billed: BilledOrder[] = settlement
    ? (settlement.orders || []).map((r: any) => {
      const so = byId.get(String(r.orderId));
      const net = Number(r.netPaise) || 0;
      if (r.itemsPaise == null) {
        // Settlements made before the breakdown was stored: read the order, keep the settled amounts.
        const base = so ? fromOrder(so) : { orderId: String(r.orderId), deliveredAt: null, products: '', weightGrams: null, itemsPaise: Number(r.vendorPayablePaise) || 0, couponPaise: 0, commissionPercent: null, commissionPaise: 0, courierPaise: 0, owedPaise: 0, netPaise: 0 };
        const courier = Number(r.courierChargePaise) || 0;
        return { ...base, courierPaise: courier, owedPaise: Math.max(0, courier - (Number(r.vendorPayablePaise) || 0)), netPaise: net };
      }
      return {
        orderId: String(r.orderId), deliveredAt: r.deliveredAt || so?.deliveredAt || null, products: products(so), weightGrams: r.weightGrams ?? null,
        itemsPaise: r.itemsPaise, couponPaise: r.sellerCouponPaise || 0, commissionPercent: r.commissionPercent ?? null, commissionPaise: r.commissionPaise || 0,
        courierPaise: r.courierChargePaise || 0, owedPaise: r.courierOwedPaise || 0, netPaise: net,
      };
    })
    : week.current ? orders.filter((o) => o.earnings?.state === 'eligible').map(fromOrder) : [];

  const shipped: ShippedOrder[] = orders
    .map((so) => ({ orderId: String(so.orderNumber), shippedAt: shippedAt(so), products: products(so), weightGrams: weight(so), status: String(so.status || '').replace(/_/g, ' ') }))
    .filter((s) => s.shippedAt && inWeek(s.shippedAt))
    .sort((a, b) => a.shippedAt.localeCompare(b.shippedAt));

  const sum = (k: 'itemsPaise' | 'couponPaise' | 'commissionPaise' | 'courierPaise' | 'owedPaise' | 'netPaise') => billed.reduce((t, o) => t + o[k], 0);
  const gross = settlement ? Number(settlement.grossPaise) || 0 : sum('netPaise');
  return {
    week, seller, shipped, billed,
    status: settlement ? STATUS_TEXT[settlement.status] || 'To be paid' : billed.length ? 'Will be calculated on Tuesday 5 PM' : 'Nothing to pay for this week',
    holdReason: settlement?.status === 'on_hold' ? String(settlement.holdReason || '') : '',
    bank: String(settlement?.bankDetails?.accountNumberMasked || '').replace(/[^\d]/g, ''), utr: settlement?.utr || '', paidOn: settlement?.paidOn || '',
    totals: {
      itemsPaise: sum('itemsPaise'), couponPaise: sum('couponPaise'), commissionPaise: sum('commissionPaise'), courierPaise: sum('courierPaise'), owedPaise: sum('owedPaise'),
      grossPaise: gross, deductedPaise: settlement ? Number(settlement.adjustmentsPaise) || 0 : 0, payoutPaise: settlement ? Number(settlement.amountPaise) || 0 : gross,
    },
  };
}

/** Label and signed amount, top to bottom, ending in what the seller gets. They always add up. */
export function reportSummary(r: WeeklyReport): Array<[string, number]> {
  const t = r.totals;
  const lines: Array<[string, number]> = [['Items sold', t.itemsPaise]];
  if (t.couponPaise) lines.push(['Your coupons', -t.couponPaise]);
  lines.push(['BioCart commission', -t.commissionPaise], ['EKART courier (GST included)', -t.courierPaise]);
  if (t.owedPaise) lines.push(['Courier moved to a later payout', t.owedPaise]);
  if (t.deductedPaise) lines.push(['Earlier refunds and courier charges', -t.deductedPaise]);
  return lines;
}

const kg = (g: number | null) => (g ? `${(g / 1000).toFixed(2)} kg` : '');
const day = (iso: string | null) => (iso ? shortDate(Date.parse(iso)) : '');
const percent = (p: number | null) => (p == null ? '' : `${p}%`);
export const reportFileName = (r: WeeklyReport, ext: 'pdf' | 'csv') => `BioCart-weekly-bill-${r.week.cycleId.replace('CYCLE-', '')}.${ext}`;

export function weeklyReportCsv(r: WeeklyReport): string {
  const rupees = (p: number) => (p / 100).toFixed(2);
  // A leading =, +, - or @ in text would run as a formula in Excel.
  const cell = (v: string | number) => { const s = typeof v === 'number' ? String(v) : /^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v; return `"${s.replace(/"/g, '""')}"`; };
  const rows: Array<Array<string | number>> = [
    ['BioCart weekly billing report'], ['Seller', r.seller], ['Week', r.week.label], ['Status', r.status + (r.holdReason ? `: ${r.holdReason}` : '')], ['Bank UTR', r.utr], ['Paid on', r.paidOn], [],
    ['Summary', 'Rs'], ...reportSummary(r).map(([l, v]) => [l, rupees(v)]), ['You get', rupees(r.totals.payoutPaise)], [],
    [`Orders in this payout (${r.billed.length})`],
    ['Order', 'Delivered', 'Products', 'Weight', 'Items Rs', 'Your coupon Rs', 'Commission %', 'Commission Rs', 'Courier Rs', 'Courier moved to later Rs', 'You get Rs'],
    ...r.billed.map((o) => [o.orderId, day(o.deliveredAt), o.products, kg(o.weightGrams), rupees(o.itemsPaise), rupees(-o.couponPaise), percent(o.commissionPercent), rupees(-o.commissionPaise), rupees(-o.courierPaise), rupees(o.owedPaise), rupees(o.netPaise)]), [],
    [`Orders shipped this week (${r.shipped.length})`], ['Order', 'Shipped', 'Products', 'Weight', 'Status'],
    ...r.shipped.map((o) => [o.orderId, day(o.shippedAt), o.products, kg(o.weightGrams), o.status]),
  ];
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

export async function weeklyReportPdf(r: WeeklyReport): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [W, H, M] = [841.89, 595.28, 36];
  const ink = rgb(0.1, 0.12, 0.15); const soft = rgb(0.4, 0.43, 0.47); const green = rgb(0, 0.27, 0.26); const line = rgb(0.85, 0.86, 0.88);
  // The built-in PDF fonts have no rupee sign or Telugu letters.
  const clean = (s: string) => s.replace(/₹/g, 'Rs ').replace(/−/g, '-').replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, ' ').trim();
  const money = (p: number) => `${p < 0 ? '- ' : ''}${clean(formatPaise(Math.abs(p)))}`;
  const fit = (s: string, f: PDFFont, size: number, max: number) => { let t = clean(s); if (f.widthOfTextAtSize(t, size) <= max) return t; while (t && f.widthOfTextAtSize(`${t}...`, size) > max) t = t.slice(0, -1); return `${t}...`; };

  let page: PDFPage = pdf.addPage([W, H]); let y = H - M;
  const text = (s: string, x: number, size: number, f = font, color = ink, right = false, max = W) => { const t = fit(s, f, size, max); page.drawText(t, { x: right ? x - f.widthOfTextAtSize(t, size) : x, y, size, font: f, color }); };
  const room = (need: number) => { if (y - need < M) { page = pdf.addPage([W, H]); y = H - M; return true; } return false; };

  const table = (title: string, cols: Array<{ h: string; w: number; right?: boolean }>, rows: string[][], empty: string, foot?: string[]) => {
    const head = () => { let x = M; cols.forEach((c) => { text(c.h, c.right ? x + c.w - 4 : x, 8, bold, soft, c.right, c.w - 4); x += c.w; }); y -= 5; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.7, color: line }); y -= 12; };
    room(70); text(title, M, 12, bold, green); y -= 18;
    if (!rows.length) { text(empty, M, 9, font, soft); y -= 24; return; }
    head();
    const draw = (row: string[], f: PDFFont) => { if (room(16)) head(); let x = M; row.forEach((v, i) => { const c = cols[i]; text(v, c.right ? x + c.w - 4 : x, 8.5, f, ink, c.right, c.w - 6); x += c.w; }); y -= 15; };
    rows.forEach((row) => draw(row, font));
    if (foot) { page.drawLine({ start: { x: M, y: y + 11 }, end: { x: W - M, y: y + 11 }, thickness: 0.7, color: line }); y -= 2; draw(foot, bold); }
    y -= 14;
  };

  y -= 8; text('BioCart weekly billing report', M, 18, bold, green); y -= 20;
  text(r.seller, M, 11, bold, ink, false, 400); text(r.week.label, W - M, 11, bold, ink, true); y -= 15;
  text(`Status: ${r.status}${r.holdReason ? ` (${r.holdReason})` : ''}`, M, 9.5, font, soft, false, 460);
  if (r.utr) text(`Bank UTR ${r.utr}, paid on ${r.paidOn}${r.bank ? `, account ending ${r.bank}` : ''}`, W - M, 9.5, font, soft, true, 330);
  y -= 26;

  reportSummary(r).forEach(([label, v]) => { text(label, M, 10.5); text(money(v), M + 330, 10.5, font, ink, true); y -= 16; });
  page.drawLine({ start: { x: M, y: y + 10 }, end: { x: M + 330, y: y + 10 }, thickness: 0.7, color: line }); y -= 5;
  text('You get', M, 13, bold, green); text(money(r.totals.payoutPaise), M + 330, 13, bold, green, true); y -= 32;

  const t = r.totals;
  table(`Orders in this payout (${r.billed.length})`,
    [{ h: 'Order', w: 112 }, { h: 'Delivered', w: 70 }, { h: 'Products', w: 170 }, { h: 'Weight', w: 52, right: true }, { h: 'Items', w: 74, right: true }, { h: 'Your coupon', w: 68, right: true }, { h: 'Commission', w: 92, right: true }, { h: 'Courier', w: 62, right: true }, { h: 'You get', w: 70, right: true }],
    r.billed.map((o) => [o.orderId, day(o.deliveredAt), o.products, kg(o.weightGrams), money(o.itemsPaise), o.couponPaise ? money(-o.couponPaise) : '-', `${o.commissionPercent == null ? '' : `(${o.commissionPercent}%) `}${money(-o.commissionPaise)}`, money(-o.courierPaise), money(o.netPaise)]),
    'No delivered orders in this payout.',
    ['Total', '', '', '', money(t.itemsPaise), t.couponPaise ? money(-t.couponPaise) : '-', money(-t.commissionPaise), money(-t.courierPaise), money(t.grossPaise)]);
  table(`Orders shipped this week (${r.shipped.length})`,
    [{ h: 'Order', w: 130 }, { h: 'Shipped', w: 80 }, { h: 'Products', w: 380 }, { h: 'Weight', w: 70, right: true }, { h: '', w: 14 }, { h: 'Status', w: 90 }],
    r.shipped.map((o) => [o.orderId, day(o.shippedAt), o.products, kg(o.weightGrams), '', o.status]), 'No orders were shipped this week.');
  room(24); text('An order is paid after it is delivered, so orders shipped this week can come in a later payout. Courier is charged on the billable weight. This is a payout statement, not a tax invoice.', M, 8, font, soft, false, W - 2 * M);
  return pdf.save();
}
