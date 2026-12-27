import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { loadPrivateFile } from '../../utils/privateFile';

/** Shows a private Storage picture: a moving grey box while it loads, and a "no picture" sign if it cannot be shown. */
export const SecureStorageImage: React.FC<React.ImgHTMLAttributes<HTMLImageElement> & { storagePath?: string }> = ({
  storagePath,
  className = '',
  alt = '',
  ...props
}) => {
  const isAddress = /^(https?:\/\/|\/)/.test(storagePath || '');
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    setSrc('');
    setFailed(!storagePath);
    if (storagePath && !isAddress) {
      loadPrivateFile(storagePath)
        .then((blob) => {
          if (!alive) return;
          objectUrl = URL.createObjectURL(blob);
          setSrc(objectUrl);
        })
        .catch(() => { if (alive) setFailed(true); });
    }
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [storagePath, isAddress]);

  const shown = isAddress ? storagePath : src;
  if (shown && !failed) return <img {...props} alt={alt} className={className} src={shown} onError={() => setFailed(true)} />;
  return (
    <span role="img" aria-label={failed ? `${alt || 'Picture'} not available` : 'Picture loading'}
      className={`${className} inline-flex items-center justify-center min-h-10 ${failed ? '' : 'animate-pulse !bg-slate-200'}`}>
      {failed && <ImageOff className="w-1/2 max-w-8 h-auto text-slate-400" />}
    </span>
  );
};
