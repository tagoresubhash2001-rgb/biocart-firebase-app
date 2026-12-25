/**
 * What a BioCart staff role can be given. The owner switches each feature on or off per role and
 * picks how far it goes. Pure data + helpers (no Firebase imports) so it is easy to test.
 *
 * Keep in step with: src/utils/staffAccess.ts (screens), firestore.rules and storage.rules (staffCan).
 *
 * Not in this list on purpose, so no staff role can ever reach them: store settings and API keys,
 * money rules, commission and bank details, vendor login emails, app releases, audit logs,
 * admin users, and staff/roles themselves.
 */
export type StaffLevel = 'off' | 'view' | 'edit' | 'full';

/** 'full' = edit plus the hard-to-undo actions (delete, cancel, refund). */
const RANK: Record<StaffLevel, number> = { off: 0, view: 1, edit: 2, full: 3 };

export const STAFF_MODULES = {
  orders: ['view', 'edit', 'full'],
  shipments: ['view', 'edit', 'full'],
  products: ['view', 'edit', 'full'],
  inventory: ['view', 'edit'],
  approvals: ['view', 'edit'],
  categories: ['view', 'edit', 'full'],
  coupons: ['view', 'edit', 'full'],
  promotions: ['view', 'edit', 'full'],
  content: ['view', 'edit', 'full'],
  blogs: ['view', 'edit', 'full'],
  reviews: ['view', 'edit', 'full'],
  vendors: ['view', 'edit'],
  customers: ['view'],
  messages: ['view', 'edit', 'full'],
  finance: ['view', 'edit'],
} as const satisfies Record<string, readonly StaffLevel[]>;

export type StaffModule = keyof typeof STAFF_MODULES;
export type StaffPermissions = Partial<Record<StaffModule, StaffLevel>>;

export function levelAllows(have: unknown, need: Exclude<StaffLevel, 'off'>): boolean {
  return (RANK[have as StaffLevel] ?? 0) >= RANK[need];
}

/** Keeps only known features at levels they support; everything else becomes off (left out). */
export function cleanPermissions(raw: unknown): StaffPermissions {
  const out: StaffPermissions = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of Object.keys(STAFF_MODULES) as StaffModule[]) {
    const level = (raw as Record<string, unknown>)[key];
    if ((STAFF_MODULES[key] as readonly unknown[]).includes(level)) out[key] = level as StaffLevel;
  }
  return out;
}
