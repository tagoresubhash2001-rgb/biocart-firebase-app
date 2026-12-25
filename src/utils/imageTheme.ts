/**
 * BioCart product photo theme: every product gets exactly 4 square pictures that share one backdrop
 * (sand wall, soft arch, Cyprus shelf), so products from different sellers look like one catalogue.
 *
 *   1 front    – the pack standing on the shelf, no text (the shop card already shows name and price)
 *   2 back     – the back of the pack / its label
 *   3 closeup  – what is inside; made from the front photo when the seller has no close-up
 *   4 details  – the product in use; without such a photo, a card with the product's own details
 *
 * Everything runs in the browser on a canvas. Only the backdrop is changed: the product itself is never
 * recoloured or redrawn. Price and pack quantity are deliberately not written on the pictures, because a
 * seller can change those at any time and the picture would then be wrong.
 */
export const THEME_ID = 'biocart-theme1';
export const PHOTO_SLOTS = ['front', 'back', 'closeup', 'details'] as const;
export type PhotoSlot = (typeof PHOTO_SLOTS)[number];

export interface ThemeFacts {
  name: string;
  category?: string;
  vendorName?: string;
  description?: string;
}

interface Box { x: number; y: number; w: number; h: number }

export interface ThemePhoto {
  canvas: HTMLCanvasElement;
  /** Set when the photo has a plain light background that can be replaced by the BioCart backdrop. */
  cutout: { box: Box; mask: Uint8Array; maskW: number; maskH: number; bg: [number, number, number] } | null;
}

export const isThemedImage = (url: string | undefined | null) => String(url || '').includes(THEME_ID);
export const themedFileName = (slot: PhotoSlot, ext: string, generated = false) =>
  `${THEME_ID}-${slot}${generated ? '-auto' : ''}.${ext}`;
/** True for a close-up or details picture that BioCart made itself, so it can be made again. */
export const isGeneratedImage = (url: string | undefined | null) =>
  new RegExp(`${THEME_ID}-(closeup|details)-auto`).test(String(url || ''));

const SIZE = 1200;
const SHELF_Y = 1050;
const COLORS = { sand: '#F0EDE5', arch: '#DCE7E3', cyprus: '#004643', text: '#1C2B2A', muted: '#5B6B69', gold: '#B8924A' };
const SANS = 'Poppins, "Noto Sans Telugu", system-ui, sans-serif';
const SERIF = '"Playfair Display", "Noto Serif Telugu", Georgia, serif';
const SLOT_TITLE: Record<PhotoSlot, string> = { front: '', back: 'Back & label', closeup: 'Close-up', details: 'In use' };

const makeCanvas = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};
const context = (c: HTMLCanvasElement) => {
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('This browser cannot prepare photos. Please try Chrome.');
  g.imageSmoothingQuality = 'high';
  return g;
};

/** Reads a photo (phone rotation applied) and finds out whether its background is plain. */
export async function loadThemePhoto(blob: Blob): Promise<ThemePhoto> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('This photo could not be opened. Please use a JPG, PNG or WebP photo.');
  }
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = makeCanvas(bitmap.width * scale, bitmap.height * scale);
  const g = context(canvas);
  g.fillStyle = '#fff'; // transparent PNGs behave like a photo on white
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { canvas, cutout: findPlainBackground(canvas) };
}

function findPlainBackground(photo: HTMLCanvasElement): ThemePhoto['cutout'] {
  const s = Math.min(1, 400 / Math.max(photo.width, photo.height));
  const small = makeCanvas(photo.width * s, photo.height * s);
  const { width: w, height: h } = small;
  const g = context(small);
  g.drawImage(photo, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;

  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);
  const median = (channel: number) => border.map((i) => px[i * 4 + channel]).sort((a, b) => a - b)[border.length >> 1];
  const bg: [number, number, number] = [median(0), median(1), median(2)];
  if (Math.min(...bg) < 195) return null; // only light backgrounds can be swapped cleanly

  // Background colour, or the background in soft shadow: same tint, somewhat darker.
  const isBackdrop = (i: number) => {
    const r = px[i * 4] / bg[0], gr = px[i * 4 + 1] / bg[1], b = px[i * 4 + 2] / bg[2];
    return Math.min(r, gr, b) > 0.6 && Math.max(r, gr, b) - Math.min(r, gr, b) < 0.07;
  };
  const plainBorder = border.filter(isBackdrop).length / border.length;
  if (plainBorder < 0.97) return null; // busy background, or the product runs out of the picture

  // An edge pixel differs from a neighbour, or is no backdrop at all. Edges are thickened by SEAL pixels so
  // that a faint gap in the outline of a white pack does not let the background flow into the pack.
  const SEAL = 2;
  const wall = new Uint8Array(w * h);
  const differs = (i: number, n: number) => Math.max(
    Math.abs(px[n * 4] - px[i * 4]), Math.abs(px[n * 4 + 1] - px[i * 4 + 1]), Math.abs(px[n * 4 + 2] - px[i * 4 + 2])) > 5;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (isBackdrop(i) && !(x < w - 1 && differs(i, i + 1)) && !(y < h - 1 && differs(i, i + w))) continue;
      for (let dy = Math.max(0, y - SEAL); dy <= Math.min(h - 1, y + SEAL); dy++) {
        wall.fill(1, dy * w + Math.max(0, x - SEAL), dy * w + Math.min(w - 1, x + SEAL) + 1);
      }
    }
  }

  // Grow the background inwards from the border up to the thickened edges, then take the thickness back.
  const mask = new Uint8Array(w * h).fill(255);
  let queue: number[] = [];
  const spread = (from: number[], allowed: (n: number) => boolean) => {
    const reached: number[] = [];
    for (const i of from) {
      const x = i % w;
      for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (n < 0 || n >= w * h || !mask[n] || !allowed(n)) continue;
        mask[n] = 0;
        reached.push(n);
      }
    }
    return reached;
  };
  for (const i of border) if (mask[i] && !wall[i]) { mask[i] = 0; queue.push(i); }
  while (queue.length) queue = spread(queue, (n) => !wall[n]);
  queue = [];
  for (let i = 0; i < mask.length; i++) if (!mask[i]) queue.push(i);
  for (let k = 0; k < SEAL * 2 && queue.length; k++) queue = spread(queue, isBackdrop);

  // Product box: rows and columns with a real run of product pixels (single specks are ignored).
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  let area = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { rows[(i / w) | 0]++; cols[i % w]++; area++; }
  const share = area / mask.length;
  if (share < 0.02 || share > 0.92) return null;
  const range = (counts: Uint32Array, min: number): [number, number] => {
    let a = 0, b = counts.length - 1;
    while (a < b && counts[a] < min) a++;
    while (b > a && counts[b] < min) b--;
    return [a, b + 1];
  };
  const [y0, y1] = range(rows, 4), [x0, x1] = range(cols, 4);
  if (x1 - x0 < 12 || y1 - y0 < 12) return null;
  return { box: { x: x0 / s, y: y0 / s, w: (x1 - x0) / s, h: (y1 - y0) / s }, mask, maskW: w, maskH: h, bg };
}

function drawBackdrop(g: CanvasRenderingContext2D, archX = SIZE / 2, archW = 900, archTop = 100) {
  g.fillStyle = COLORS.sand;
  g.fillRect(0, 0, SIZE, SIZE);
  g.fillStyle = COLORS.arch;
  g.beginPath();
  g.moveTo(archX - archW / 2, SHELF_Y);
  g.lineTo(archX - archW / 2, archTop + archW / 2);
  g.arc(archX, archTop + archW / 2, archW / 2, Math.PI, 0);
  g.lineTo(archX + archW / 2, SHELF_Y);
  g.fill();
  g.fillStyle = COLORS.cyprus;
  g.fillRect(0, SHELF_Y, SIZE, SIZE - SHELF_Y);
}

/**
 * Stands the product on the shelf. The old background is not cut away but divided out: white becomes the
 * backdrop and the product's own soft shadow stays. A white pack the mask misjudges is only tinted a little.
 */
function drawCutout(g: CanvasRenderingContext2D, photo: ThemePhoto, area: Box) {
  const { box, mask, maskW, maskH, bg } = photo.cutout!;
  const scale = Math.min(area.w / box.w, area.h / box.h, 1.8);
  const left = area.x + (area.w - box.w * scale) / 2 - box.x * scale;
  const top = area.y + area.h - (box.y + box.h) * scale;
  const x0 = Math.max(0, Math.floor(left)), y0 = Math.max(0, Math.floor(top));
  const x1 = Math.min(SIZE, Math.ceil(left + photo.canvas.width * scale));
  const y1 = Math.min(SIZE, Math.ceil(top + photo.canvas.height * scale));
  const w = x1 - x0, h = y1 - y0;

  const layer = context(makeCanvas(w, h));
  layer.drawImage(photo.canvas, left - x0, top - y0, photo.canvas.width * scale, photo.canvas.height * scale);
  const src = layer.getImageData(0, 0, w, h).data;

  // The mask, one small pixel thinner so no white rim of the old background is kept.
  const maskCanvas = makeCanvas(maskW, maskH);
  const mg = context(maskCanvas);
  const md = mg.createImageData(maskW, maskH);
  for (let i = 0; i < mask.length; i++) {
    const x = i % maskW;
    const inside = mask[i] && (x === 0 || mask[i - 1]) && (x === maskW - 1 || mask[i + 1]) &&
      (i < maskW || mask[i - maskW]) && (i >= mask.length - maskW || mask[i + maskW]);
    md.data[i * 4 + 3] = inside ? 255 : 0;
  }
  mg.putImageData(md, 0, 0);
  const soft = context(makeCanvas(w, h));
  soft.drawImage(maskCanvas, left - x0, top - y0, photo.canvas.width * scale, photo.canvas.height * scale);
  const alpha = soft.getImageData(0, 0, w, h).data;

  const out = g.getImageData(x0, y0, w, h);
  const fade = 0.12 * Math.min(photo.canvas.width, photo.canvas.height) * scale;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = alpha[i + 3] / 255;
      // Towards the edge of the old photo its uneven lighting fades out, so no rectangle shows.
      const edge = Math.min(x + x0 - left, y + y0 - top, left + photo.canvas.width * scale - x - x0, top + photo.canvas.height * scale - y - y0);
      const keep = Math.max(0, Math.min(1, edge / fade));
      for (let c = 0; c < 3; c++) {
        const ratio = Math.min(1, src[i + c] / (bg[c] * 0.96));
        const wall = out.data[i + c] * (1 - (1 - ratio) * keep);
        out.data[i + c] = wall * (1 - a) + src[i + c] * a;
      }
    }
  }
  g.putImageData(out, x0, y0);
}

/** A photo with a busy background goes, uncut, into the same window on the shelf for every product. */
function drawFramed(g: CanvasRenderingContext2D, photo: HTMLCanvasElement, win: Box, crop?: Box) {
  const src = crop || { x: 0, y: 0, w: photo.width, h: photo.height };
  g.save();
  g.beginPath();
  g.roundRect(win.x, win.y, win.w, win.h, [48, 48, 0, 0]);
  g.clip();
  const place = (fit: (a: number, b: number) => number) => {
    const s = fit(win.w / src.w, win.h / src.h);
    const w = src.w * s, h = src.h * s;
    g.drawImage(photo, src.x, src.y, src.w, src.h, win.x + (win.w - w) / 2, win.y + (win.h - h) / 2, w, h);
  };
  if (!crop) {
    // Soft enlarged copy behind, so tall or wide photos fill the window without losing any part of the pack.
    const tiny = makeCanvas(24, 24);
    context(tiny).drawImage(photo, 0, 0, 24, 24);
    g.drawImage(tiny, 1, 1, 22, 22, win.x, win.y, win.w, win.h);
    place(Math.min);
  } else {
    place(Math.max);
  }
  g.restore();
}

function wrap(g: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  const cut = lines.slice(0, maxLines);
  if (lines.length > maxLines) cut[maxLines - 1] += '…';
  return cut.map((l) => {
    if (g.measureText(l).width <= width) return l;
    let t = l.replace(/…$/, '');
    while (t && g.measureText(`${t}…`).width > width) t = Array.from(t).slice(0, -1).join('');
    return `${t.trimEnd()}…`;
  });
}

/** The shelf names the view, not the product: a renamed product would otherwise show its old name here. */
function drawShelfText(g: CanvasRenderingContext2D, title: string) {
  g.textBaseline = 'alphabetic';
  g.fillStyle = COLORS.sand;
  g.font = `600 42px ${SANS}`;
  g.fillText(title, 72, SHELF_Y + 90);
  g.fillStyle = '#D9BC85';
  g.font = `700 42px ${SERIF}`;
  g.textAlign = 'right';
  g.fillText('BioCart', SIZE - 72, SHELF_Y + 90);
  g.textAlign = 'left';
}

function drawDetailsCard(g: CanvasRenderingContext2D, front: ThemePhoto, facts: ThemeFacts) {
  drawBackdrop(g, 850, 560, 250);
  if (front.cutout) drawCutout(g, front, { x: 610, y: 340, w: 480, h: SHELF_Y - 340 });
  else drawFramed(g, front.canvas, { x: 600, y: 330, w: 500, h: SHELF_Y - 330 });

  const x = 72, width = 470;
  let y = 170;
  g.textBaseline = 'alphabetic';
  g.fillStyle = COLORS.cyprus;
  g.font = `700 58px ${SERIF}`;
  for (const l of wrap(g, facts.name, width, 4)) { g.fillText(l, x, y); y += 70; }
  g.fillStyle = COLORS.gold;
  g.fillRect(x, y - 24, 72, 5);
  y += 40;
  const block = (label: string, value: string | undefined, lines: number) => {
    if (!value?.trim()) return;
    g.fillStyle = COLORS.muted;
    g.font = `500 24px ${SANS}`;
    g.fillText(label, x, y);
    y += 40;
    g.fillStyle = COLORS.text;
    g.font = `500 30px ${SANS}`;
    for (const l of wrap(g, value, width, lines)) { g.fillText(l, x, y); y += 42; }
    y += 26;
  };
  block('Category', facts.category, 2);
  block('Sold by', facts.vendorName, 2);
  block('About', facts.description, Math.max(1, Math.min(6, Math.floor((SHELF_Y - 70 - y) / 42))));
  drawShelfText(g, 'Product details');
}

export interface RenderOptions {
  /** Show the photo as taken, in the window, even when its background is plain. */
  keepBackground?: boolean;
}

/** Draws one of the 4 pictures. `photo` may be missing for closeup/details: they are made from `front`. */
export async function renderThemedImage(
  slot: PhotoSlot, photo: ThemePhoto | null, front: ThemePhoto, facts: ThemeFacts, options: RenderOptions = {},
): Promise<HTMLCanvasElement> {
  await Promise.all([`600 40px ${SANS}`, `500 30px ${SANS}`, `700 58px ${SERIF}`].map((f) => document.fonts.load(f).catch(() => [])));
  const canvas = makeCanvas(SIZE, SIZE);
  const g = context(canvas);
  const win: Box = { x: 90, y: 90, w: SIZE - 180, h: SHELF_Y - 90 };

  if (slot === 'details' && !photo) { drawDetailsCard(g, front, facts); return canvas; }
  drawBackdrop(g);
  if (slot === 'closeup' && !photo) {
    // The middle of the pack at twice the size.
    const b = front.cutout?.box || { x: 0, y: 0, w: front.canvas.width, h: front.canvas.height };
    const w = Math.min(b.w * 0.62, b.h * 0.62 * (win.w / win.h)), h = w * (win.h / win.w);
    drawFramed(g, front.canvas, win, { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h });
  } else {
    const p = photo || front;
    if (p.cutout && !options.keepBackground) drawCutout(g, p, { x: 170, y: 190, w: 860, h: SHELF_Y - 190 });
    else drawFramed(g, p.canvas, win);
  }
  if (slot !== 'front') drawShelfText(g, SLOT_TITLE[slot]);
  return canvas;
}

export async function themedImageFile(canvas: HTMLCanvasElement, slot: PhotoSlot, generated: boolean): Promise<File> {
  const toBlob = (type: string) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.86));
  // Browsers that cannot write WebP return a (large) PNG instead; those use JPEG.
  let blob = await toBlob('image/webp');
  if (blob?.type !== 'image/webp') blob = await toBlob('image/jpeg');
  if (!blob) throw new Error('The photo could not be prepared. Please try again.');
  return new File([blob], themedFileName(slot, blob.type === 'image/webp' ? 'webp' : 'jpg', generated), { type: blob.type });
}
