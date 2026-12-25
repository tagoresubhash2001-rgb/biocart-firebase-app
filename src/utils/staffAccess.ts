import type { AdminSection } from '../components/admin/AdminLayout';

/**
 * What a staff role can open in the Admin Console. The server decides (functions/src/staffPermissions.ts,
 * firestore.rules, storage.rules); this file only shapes the screens. Keep the module list the same in all.
 */
export type StaffLevel = 'off' | 'view' | 'edit' | 'full';
export type StaffNeed = Exclude<StaffLevel, 'off'>;

export type StaffModule =
  | 'orders' | 'shipments' | 'products' | 'inventory' | 'approvals' | 'categories' | 'coupons' | 'promotions'
  | 'content' | 'blogs' | 'reviews' | 'vendors' | 'customers' | 'messages' | 'finance';

export type StaffPermissions = Partial<Record<StaffModule, StaffLevel>>;

export interface StaffRole {
  id: string;
  name: string;
  description?: string;
  permissions: StaffPermissions;
  active: boolean;
  updatedAt?: string;
}

export interface StaffAttendanceRecord {
  id: string;
  uid: string;
  name: string;
  roleId: string;
  roleName: string;
  date: string; // YYYY-MM-DD, Indian date
  sessions: { in: string; out?: string }[];
  minutes: number;
}

interface ModuleInfo {
  id: StaffModule;
  label: string;
  /** What each level means here, in plain words. A missing level is not offered. */
  view: string;
  edit?: string;
  full?: string;
}

export const STAFF_MODULES: ModuleInfo[] = [
  { id: 'orders', label: 'Orders', view: 'See orders and customer delivery details', edit: 'Accept, process and pack orders', full: 'Cancel and refund orders, confirm delivery' },
  { id: 'shipments', label: 'Shipments (EKART)', view: 'Track shipments and print labels', edit: 'Book EKART from the Orders page', full: 'Cancel shipments' },
  { id: 'products', label: 'Products', view: 'See all products', edit: 'Add, edit, approve and hide products', full: 'Delete products' },
  { id: 'inventory', label: 'Inventory', view: 'See stock numbers', edit: 'Change stock and mark sold out' },
  { id: 'approvals', label: 'Vendor catalog approvals', view: 'See vendor submissions', edit: 'Approve, reject and publish submissions' },
  { id: 'categories', label: 'Categories', view: 'See categories', edit: 'Add and edit categories', full: 'Delete categories' },
  { id: 'coupons', label: 'Coupons', view: 'See coupons', edit: 'Create, edit, start and stop coupons', full: 'Delete coupons' },
  { id: 'promotions', label: 'Promotions & ribbons', view: 'See promotions', edit: 'Create and edit promotions', full: 'Delete promotions' },
  { id: 'content', label: 'Pages & FAQs', view: 'See website pages', edit: 'Edit and publish pages and FAQs', full: 'Delete pages and FAQs' },
  { id: 'blogs', label: 'Blog', view: 'See articles', edit: 'Write and publish articles', full: 'Delete articles' },
  { id: 'reviews', label: 'Reviews', view: 'See reviews', edit: 'Edit, hide and publish reviews', full: 'Delete reviews' },
  { id: 'vendors', label: 'Vendors', view: 'See vendor stores', edit: 'Add, approve, edit and suspend vendors' },
  { id: 'customers', label: 'Customers', view: 'See customer names and contact details' },
  { id: 'messages', label: 'Contact messages', view: 'Read messages', edit: 'Mark messages as done', full: 'Delete messages' },
  { id: 'finance', label: 'Money & payouts', view: 'See sales, commission and vendor payouts', edit: 'Record payouts and COD received' },
];

export const LEVEL_LABELS: Record<StaffLevel, string> = { off: 'Off', view: 'View only', edit: 'View + Edit', full: 'Edit + Delete' };

const RANK: Record<StaffLevel, number> = { off: 0, view: 1, edit: 2, full: 3 };

export const levelAllows = (have: StaffLevel | undefined, need: StaffNeed): boolean => RANK[have || 'off'] >= RANK[need];

export const levelsFor = (m: ModuleInfo): StaffNeed[] => (['view', 'edit', 'full'] as const).filter((l) => Boolean(m[l]));

/** Sections a role can switch on. Every other section except the dashboard is for the owner and admins only. */
export const SECTION_MODULE: Partial<Record<AdminSection, StaffModule>> = {
  orders: 'orders',
  shipments: 'shipments',
  products: 'products',
  inventory: 'inventory',
  'vendor-catalog-approvals': 'approvals',
  categories: 'categories',
  coupons: 'coupons',
  promotions: 'promotions',
  'promotional-ribbons': 'promotions',
  pages: 'content',
  faqs: 'content',
  blogs: 'blogs',
  reviews: 'reviews',
  vendors: 'vendors',
  customers: 'customers',
  'contact-messages': 'messages',
  financials: 'finance',
  payouts: 'finance',
};

/** Ready-made starting points; the owner can change every switch before saving. */
export const ROLE_PRESETS: { name: string; description: string; permissions: StaffPermissions }[] = [
  { name: 'Vendor Support', description: 'Helps vendors join and get their products approved', permissions: { vendors: 'edit', approvals: 'edit', products: 'view', inventory: 'view', orders: 'view', shipments: 'view' } },
  { name: 'Order Manager', description: 'Runs daily orders and deliveries', permissions: { orders: 'full', shipments: 'full', inventory: 'view', customers: 'view', products: 'view' } },
  { name: 'Catalogue Manager', description: 'Looks after products, stock and categories', permissions: { products: 'edit', inventory: 'edit', categories: 'edit', approvals: 'edit', reviews: 'view' } },
  { name: 'Customer Support', description: 'Answers customers and follows up orders', permissions: { orders: 'view', shipments: 'view', customers: 'view', messages: 'edit', reviews: 'edit' } },
  { name: 'Marketing', description: 'Offers, website pages and blog', permissions: { coupons: 'edit', promotions: 'edit', content: 'edit', blogs: 'edit', reviews: 'view', products: 'view' } },
  { name: 'Accounts', description: 'Payouts and money reports', permissions: { finance: 'edit', orders: 'view', vendors: 'view' } },
];

/** Today in India, matching how the server names attendance records. */
export const istToday = (): string => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export const formatMinutes = (minutes: number): string => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;

export const formatTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
