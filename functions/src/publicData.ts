/**
 * Reads shop data the way a visitor would: through the public Firestore address, without signing in.
 * The security rules therefore decide what can be read, and drafts or private records can never end up on a
 * search page. No Admin SDK, so the page function starts fast. scripts/prerender.ts uses this file too.
 */
const host = () => (process.env.FIRESTORE_EMULATOR_HOST ? `http://${process.env.FIRESTORE_EMULATOR_HOST}` : 'https://firestore.googleapis.com');
const root = () => `${host()}/v1/projects/${process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'bio-cart'}/databases/(default)/documents`;

function plain(v: any): any {
  if ('integerValue' in v || 'doubleValue' in v) return Number(v.integerValue ?? v.doubleValue);
  if ('mapValue' in v) return fields(v.mapValue.fields);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(plain);
  if ('nullValue' in v) return null;
  return Object.values(v)[0];
}
const fields = (f: any = {}) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, plain(v)]));
const record = (d: any) => ({ ...fields(d.fields), id: decodeURIComponent(String(d.name).split('/').pop() || '') }) as any;

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  // The rules answer 403 for a product that is not on sale.
  if (res.status === 404 || (res.status === 403 && !init)) return null;
  if (!res.ok) throw new Error(`Firestore answered ${res.status}`);
  return res.json() as Promise<any>;
}

export async function publicDoc(collection: string, id: string): Promise<any | null> {
  const d = await call(`${root()}/${collection}/${encodeURIComponent(id)}`);
  if (!d && host().includes('googleapis')) await assertReadable();
  return d ? record(d) : null;
}

/** With billing off, Firestore also answers 403. That must not make every product look deleted. */
async function assertReadable() {
  await publicList('categories', {}, 1);
}

export async function publicList(collection: string, where: Record<string, string | boolean> = {}, limit = 2000): Promise<any[]> {
  const filters = Object.entries(where).map(([k, v]) => ({ fieldFilter: { field: { fieldPath: k }, op: 'EQUAL', value: typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v } } }));
  const rows = await call(`${root()}:runQuery`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], limit, ...(filters.length ? { where: { compositeFilter: { op: 'AND', filters } } } : {}) } }),
  });
  return (rows as any[]).filter((r) => r.document).map((r) => record(r.document));
}
