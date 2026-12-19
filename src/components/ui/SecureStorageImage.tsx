import React, { useEffect, useState } from 'react';
import { getBlob, ref } from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { functions, storage } from '../../config/firebase';

/** Displays a private Storage object after Firebase Storage rules or backend callable authorize it. */
export const SecureStorageImage: React.FC<React.ImgHTMLAttributes<HTMLImageElement> & { storagePath?: string }> = ({
  storagePath,
  ...props
}) => {
  const [src, setSrc] = useState('');

  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    setSrc('');

    if (!storagePath) {
      return () => {
        alive = false;
      };
    }

    if (storagePath.startsWith('http://') || storagePath.startsWith('https://') || storagePath.startsWith('/')) {
      setSrc(storagePath);
      return () => {
        alive = false;
      };
    }

    getBlob(ref(storage, storagePath))
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(async () => {
        if (!alive) return;
        try {
          const fn = httpsCallable<{ path: string }, { success: boolean; dataUrl?: string }>(
            functions,
            'getVendorCatalogAsset'
          );
          const res = await fn({ path: storagePath });
          if (alive && res.data?.dataUrl) {
            setSrc(res.data.dataUrl);
          }
        } catch {
          if (alive) setSrc('');
        }
      });

    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [storagePath]);

  return <img {...props} src={src || undefined} />;
};
