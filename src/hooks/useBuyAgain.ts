import { useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../config/firebase';

const when = (v: any) => (v?.seconds ? v.seconds * 1000 : Date.parse(v || '') || 0);

/** Ids of products this shopper ordered before, latest first. Cancelled orders do not count. */
export const useBuyAgain = (uid?: string): string[] => {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!uid) { setIds([]); return; }
    let on = true;
    getDocs(query(collection(db, 'orders'), where('userId', '==', uid))).then((snap) => {
      if (!on) return;
      const orders = snap.docs.map((d) => d.data()).filter((o) => !/cancel|fail|await|pending.?payment/i.test(String(o.orderStatus || o.status || ''))).sort((a, b) => when(b.createdAt) - when(a.createdAt));
      setIds([...new Set(orders.flatMap((o) => (Array.isArray(o.items) ? o.items : []).map((i: any) => String(i.productId || i.id || ''))))].filter(Boolean).slice(0, 24));
    }).catch((e) => console.warn('Past orders could not be read for Buy again:', e));
    return () => { on = false; };
  }, [uid]);
  return ids;
};
