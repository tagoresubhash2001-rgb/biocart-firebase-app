import { httpsCallable } from 'firebase/functions';
import { functions } from '../config/firebase';

const cache = new Map<string, Promise<Blob>>();

// The Storage bucket does not answer browser downloads from biocart.in (no CORS rule), and the Storage SDK
// keeps retrying such a download for two minutes, so private files come from the server.
async function download(path: string): Promise<Blob> {
  const res = await httpsCallable<{ path: string }, { dataUrl?: string }>(functions, 'getVendorCatalogAsset')({ path });
  if (!res.data?.dataUrl) throw new Error('Image unavailable');
  return (await fetch(res.data.dataUrl)).blob();
}

/** A private Storage file (seller drafts and submissions), downloaded once per visit. */
export function loadPrivateFile(path: string): Promise<Blob> {
  let file = cache.get(path);
  if (!file) {
    file = download(path);
    cache.set(path, file);
    file.catch(() => cache.delete(path));
  }
  return file;
}
