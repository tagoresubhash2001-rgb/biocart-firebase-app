import { getBlob, ref } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { functions, storage } from '../config/firebase';

const DIRECT_WAIT_MS = 4000;
// The Storage SDK keeps retrying a blocked download for two minutes. After one slow or failed try,
// the rest of this visit asks the server for private files straight away.
let directDownloadWorks = true;
const cache = new Map<string, Promise<Blob>>();

async function download(path: string): Promise<Blob> {
  if (directDownloadWorks) {
    let timer = 0;
    try {
      return await Promise.race([
        getBlob(ref(storage, path)),
        new Promise<never>((_, reject) => { timer = window.setTimeout(() => reject(new Error('slow')), DIRECT_WAIT_MS); }),
      ]);
    } catch {
      directDownloadWorks = false;
    } finally {
      window.clearTimeout(timer);
    }
  }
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
