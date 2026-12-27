/**
 * What is printed on a parcel. Owner rule (27 Dec 2026): a parcel never shows the seller's name, address, phone,
 * email or GSTIN. The sender is always BioCart, with BioCart's address, customer care number and support email,
 * and undelivered parcels come back to BioCart.
 *
 * EKART's own 4×6 label is used when it was read and contains nothing about the seller. Otherwise BioCart prints
 * the same information itself, with the barcodes EKART gave for the parcel.
 */
import * as crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import bwipjs from 'bwip-js/node';
import { db, cleanPhone, rupees } from './core';

export const BIOCART_SUPPORT_PHONE = '9494080479';

export interface ShippingIdentity { name: string; line1: string; line2: string; city: string; state: string; pin: string; phone: string; email: string }

const BIOCART_IDENTITY: ShippingIdentity = {
  name: 'BioCart', line1: 'D.No. 21-4-28, Amarasudha Nilayam', line2: 'Shiv Jyoti Nagar, near Govinda',
  city: 'Tirupati', state: 'Andhra Pradesh', pin: '517507', phone: BIOCART_SUPPORT_PHONE, email: 'biocart.2025@gmail.com',
};

/** BioCart's sender details; the customer care phone and email follow Admin → Settings. */
export async function loadShippingIdentity(): Promise<ShippingIdentity> {
  const s = (await db().collection('settings').doc('general').get()).data() || {};
  const email = String(s.contactEmail || '').trim();
  return {
    ...BIOCART_IDENTITY,
    phone: cleanPhone(s.contactPhone) || BIOCART_IDENTITY.phone,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : BIOCART_IDENTITY.email,
  };
}

export const identityAddress = (b: ShippingIdentity) => `${b.line1}, ${b.line2}, ${b.city}, ${b.state} - ${b.pin}`;

/** Order reference printed on the parcel: unique per seller parcel, without the seller's id (which can be a store name). */
export function parcelReference(orderId: string, vendorId: string): string {
  return `${orderId}-${crypto.createHash('sha256').update(vendorId).digest('hex').slice(0, 6).toUpperCase()}`;
}

const squash = (v: any) => String(v ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Everything that identifies the seller, in the form used for searching a label. */
function sellerTerms(vendor: any): string[] {
  const a = vendor?.addresses || {};
  const addresses = [a.pickupAddress, a.registeredAddress].filter(Boolean);
  const phone = (v: any) => cleanPhone(v) || '';
  return Array.from(new Set([
    vendor?.storeName, vendor?.businessName, vendor?.ownerName, vendor?.email, vendor?.contact?.email,
    vendor?.legal?.gstin, vendor?.legal?.udyam, vendor?.ekartPickupAlias,
    phone(vendor?.phone), phone(vendor?.contact?.phone), vendor?.pickupAddressLine1,
    ...addresses.flatMap((x: any) => [x.addressLine1, x.line1, x.address, x.street, x.addressLine2, x.line2, x.contactName, phone(x.contactPhone), phone(x.phone)]),
  ].map(squash).filter((t) => t.length >= 4)));
}

export interface LabelParcel { orderId: string; vendorId: string; awb: string; shipment: any; subOrder: any; vendor: any; identity: ShippingIdentity }

/** Seller details found in a label's text. Text that belongs there anyway (customer, BioCart, product names) is ignored. */
export function sellerDetailsIn(text: string, p: Pick<LabelParcel, 'subOrder' | 'vendor' | 'identity'>): string[] {
  const f = p.subOrder?.fulfilment || {};
  const b = p.identity;
  const allowed = [f.address, f.name, f.city, f.state, f.phone, ...(p.subOrder?.items || []).map((i: any) => i.name),
    b.line1, b.line2, b.city, b.state, b.phone, b.email, b.name].map(squash).filter((t) => t.length >= 4).sort((x, y) => y.length - x.length);
  let body = squash(text);
  for (const t of allowed) body = body.split(t).join('|');
  return sellerTerms(p.vendor).filter((t) => body.includes(t));
}

async function pdfText(pdf: Buffer): Promise<string> {
  const { extractText } = await import('unpdf');
  return (await extractText(new Uint8Array(pdf), { mergePages: true })).text;
}

const barcode = (text: string) => bwipjs.toBuffer({ bcid: 'code128', text, scale: 4, height: 12, includetext: false });

/** BioCart's own 4×6 inch label. */
export async function renderBioCartLabel(p: LabelParcel): Promise<Buffer> {
  const f = p.subOrder.fulfilment || {};
  const items: any[] = p.subOrder.items || [];
  const codes = p.shipment.barcodes || {};
  const wbn = String(codes.wbn || p.shipment.vendorWaybill || p.awb);
  const reference = String(codes.order || p.shipment.parcelReference || p.orderId);
  const cod = f.paymentMode === 'COD';
  const wbnImage = await barcode(wbn);
  const lowerCode = cod && codes.cod ? String(codes.cod) : reference;
  const lowerImage = await barcode(lowerCode);
  const b = p.identity;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [288, 432], margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const L = 14, W = 260;
    const rule = (y: number) => doc.moveTo(L, y).lineTo(L + W, y).lineWidth(0.8).stroke();
    // One line of text in a fixed place; long text is cut, so nothing can run into the next block.
    const line = (t: string, y: number, size: number, bold = false, opt: PDFKit.Mixins.TextOptions = {}) =>
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).text(t, L, y, { width: W, height: size * 1.1, ellipsis: true, ...opt });

    line('BioCart', 12, 17, true);
    line('Courier: EKART', 32, 8);
    line(cod ? `COD  Rs. ${rupees(f.codAmountPaise || 0).toFixed(2)}` : 'PREPAID', 12, 15, true, { align: 'right' });
    line(cod ? 'Collect cash on delivery' : 'Do not collect cash', 32, 8, false, { align: 'right' });
    rule(46);
    doc.image(wbnImage, L + 10, 52, { width: W - 20, height: 50 });
    line(wbn, 105, 11, true, { align: 'center' });
    rule(122);

    line('DELIVER TO', 127, 7.5, true);
    line(String(f.name || ''), 137, 12, true);
    line(String(f.address || ''), 152, 9.5, false, { height: 36 });
    line(`${f.city || ''}, ${f.state || ''} - ${f.zip || ''}`, 190, 11, true);
    line(`Phone: ${f.phone || ''}`, 204, 10);
    rule(219);

    line('FROM / IF UNDELIVERED, RETURN TO', 224, 7.5, true);
    line(b.name, 234, 12, true);
    line(`${b.line1}, ${b.line2}`, 248, 8.5, false, { height: 20 });
    line(`${b.city}, ${b.state} - ${b.pin}`, 269, 9.5, true);
    line(`Customer care: +91 ${b.phone}`, 281, 9);
    line(`Email: ${b.email}`, 292, 9);
    rule(306);

    const s = p.shipment;
    const size = s.lengthCm && s.widthCm && s.heightCm ? `   Size: ${s.lengthCm}x${s.widthCm}x${s.heightCm} cm` : '';
    line(`Weight: ${((Number(s.weightGrams) || 0) / 1000).toFixed(2)} kg${size}   Tracking: ${p.awb}`, 311, 7.5);
    const shown = items.length > 4 ? items.slice(0, 3) : items;
    shown.forEach((it, i) => line(`${it.quantity} x ${it.name}`, 323 + i * 10, 8));
    if (items.length > shown.length) line(`+ ${items.length - shown.length} more items`, 353, 8);
    rule(366);
    doc.image(lowerImage, L + 40, 371, { width: W - 80, height: 30 });
    line(lowerCode, 404, 8.5, false, { align: 'center' });
    doc.end();
  });
}

/** Helvetica in a PDF has no Telugu, Hindi or other Indian letters. */
const printable = (p: LabelParcel) => {
  const f = p.subOrder.fulfilment || {};
  return [f.name, f.address, f.city, f.state].every((v) => /^[\x20-\x7E\u00A0-\u00FF\s‘’“”–—]*$/.test(String(v ?? '')));
};

export interface SafeLabel { pdf: Buffer; source: 'ekart' | 'biocart'; reason: string }

/** EKART's label if it was read and shows nothing about the seller; otherwise BioCart's own label. */
export async function sellerFreeLabel(ekartPdf: Buffer, p: LabelParcel): Promise<SafeLabel> {
  if (p.vendorId === 'biocart') return { pdf: ekartPdf, source: 'ekart', reason: 'BioCart is the seller' };
  let reason: string;
  try {
    const text = await pdfText(ekartPdf);
    // Without the tracking number or PIN in the text, the label is a picture and cannot be checked.
    const body = squash(text);
    const readable = [p.awb, p.shipment.vendorWaybill, p.subOrder.fulfilment?.zip].map(squash).some((t) => t.length >= 6 && body.includes(t));
    const found = readable ? sellerDetailsIn(text, p) : [];
    if (readable && !found.length) return { pdf: ekartPdf, source: 'ekart', reason: 'checked: no seller details' };
    reason = readable ? `EKART's label shows ${found.length} seller detail(s)` : "EKART's label text could not be read";
  } catch (e: any) {
    reason = `EKART's label could not be checked: ${String(e?.message || e).slice(0, 120)}`;
  }
  if (!printable(p)) throw new Error('The delivery address has letters that the BioCart label cannot print. Ask BioCart support for this label.');
  return { pdf: await renderBioCartLabel(p), source: 'biocart', reason };
}
