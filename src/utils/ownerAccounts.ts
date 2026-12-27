// The owner accounts, as SHA-256 fingerprints, so the published website code does not list their email addresses.
// This only decides which screen to try first. The server checks the real address before it gives any admin access.
const OWNER_FINGERPRINTS = [
  '8e3806c3e362cfdf11e52472ac38aa333d6cda6b28048018dd462765d30f0a6e',
  '51bedf1c2104c4588c380f6bbcca8e2b75ea680a97542066317d74ba4c1b7b8e',
];

export async function isOwnerEmail(email?: string | null): Promise<boolean> {
  const address = email?.trim().toLowerCase();
  if (!address || !globalThis.crypto?.subtle) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return OWNER_FINGERPRINTS.includes(hex);
}
