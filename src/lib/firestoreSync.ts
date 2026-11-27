import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  getDocs,
  query,
  orderBy,
  where,
  limit,
  writeBatch,
} from 'firebase/firestore';
import { getFirebaseInstance } from './firebase';
import { DailySheet, Dish } from '@/types';
import { BankEvent } from './bankNotification';

const MAX_ACTIVE_SALES_DAYS = 10;
const BANK_EVENTS_COLLECTION = 'bank_events';
export const MAX_BANK_EVENTS = 500;
const BATCH_LIMIT = 450;

// Firestore không chấp nhận giá trị undefined
function clean<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

function normalizeSheet(raw: any, date: string): DailySheet {
  const dishIds: string[] = raw?.dishIds || [];
  return {
    date,
    dishIds,
    morningDishIds: raw?.morningDishIds ?? dishIds,
    afternoonDishIds: raw?.afternoonDishIds ?? dishIds,
    orders: (raw?.orders || []).map((o: any) => ({ ...o, session: o.session || 'morning' })),
    notes: raw?.notes,
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

// ===== Danh mục món ăn =====
export async function pushDishesToFirestore(dishes: Dish[]): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await setDoc(doc(db, 'meta', 'dishes'), clean({ dishes, updatedAt: new Date().toISOString() }));
}

// Lắng nghe realtime danh mục món. Trả về null nếu chưa có dữ liệu trên cloud
export function subscribeDishes(onData: (dishes: Dish[] | null) => void): () => void {
  const { db } = getFirebaseInstance();
  if (!db) return () => {};
  return onSnapshot(
    doc(db, 'meta', 'dishes'),
    (snap) => {
      const data = snap.data();
      onData(snap.exists() && Array.isArray(data?.dishes) ? (data!.dishes as Dish[]) : null);
    },
    (err) => console.warn('[Firebase] Lỗi đọc menu:', err)
  );
}

// ===== Sheet theo ngày =====
export async function pushDailySheetToFirestore(sheet: DailySheet): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const docRef = doc(db, 'daily_sheets', sheet.date);
  const hasMenu =
    (sheet.morningDishIds?.length ?? 0) > 0 || (sheet.afternoonDishIds?.length ?? 0) > 0;

  // Không có đơn và không chọn món nào thì không lưu
  if ((!sheet.orders || sheet.orders.length === 0) && !hasMenu) {
    await deleteDoc(docRef);
    return;
  }

  await setDoc(docRef, clean({ ...sheet, updatedAt: new Date().toISOString() }));

  if (sheet.orders && sheet.orders.length > 0) {
    await cleanupOldSalesDays();
  }
}

// Lắng nghe realtime sheet 1 ngày. Trả về null nếu ngày đó chưa có dữ liệu
export function subscribeDailySheet(
  dateStr: string,
  onData: (sheet: DailySheet | null) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) return () => {};
  return onSnapshot(
    doc(db, 'daily_sheets', dateStr),
    (snap) => onData(snap.exists() ? normalizeSheet(snap.data(), dateStr) : null),
    (err) => console.warn(`[Firebase] Lỗi đọc sheet ${dateStr}:`, err)
  );
}

// Lắng nghe realtime toàn bộ các ngày (dùng để liệt kê các ngày có đơn)
export function subscribeAllSheets(onData: (sheets: DailySheet[]) => void): () => void {
  const { db } = getFirebaseInstance();
  if (!db) return () => {};
  return onSnapshot(
    collection(db, 'daily_sheets'),
    (snap) => onData(snap.docs.map((d) => normalizeSheet(d.data(), d.id))),
    (err) => console.warn('[Firebase] Lỗi đọc danh sách ngày:', err)
  );
}

export async function deleteDailySheetFromFirestore(dateStr: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await deleteDoc(doc(db, 'daily_sheets', dateStr));
}

// Quy tắc giữ tối đa 10 ngày có đơn: xóa ngày cũ nhất nếu vượt quá
async function cleanupOldSalesDays(): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) return;
  try {
    const snapshot = await getDocs(collection(db, 'daily_sheets'));
    const salesDates: string[] = [];
    snapshot.forEach((d) => {
      const orders = d.data().orders;
      if (Array.isArray(orders) && orders.length > 0) salesDates.push(d.id);
    });
    salesDates.sort();
    const excess = salesDates.length - MAX_ACTIVE_SALES_DAYS;
    for (const date of salesDates.slice(0, Math.max(0, excess))) {
      await deleteDoc(doc(db, 'daily_sheets', date));
    }
  } catch (err) {
    console.warn('[Firebase] Lỗi dọn dẹp 10 ngày bán:', err);
  }
}

// ===== Biến động số dư (Bank Webhook Events) =====
export async function saveBankEventToFirestore(event: BankEvent): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await setDoc(doc(db, BANK_EVENTS_COLLECTION, event.id), clean(event));
}

export async function hasRecentBankEventHash(contentHash: string, windowMs: number): Promise<boolean> {
  const { db } = getFirebaseInstance();
  if (!db) return false;
  const cutoffIso = new Date(Date.now() - windowMs).toISOString();
  const snap = await getDocs(
    query(collection(db, BANK_EVENTS_COLLECTION), where('receivedAt', '>=', cutoffIso))
  );
  return snap.docs.some((d) => d.data().contentHash === contentHash);
}

export async function fetchBankEventsFromFirestore(
  since?: string | null,
  maxCount = MAX_BANK_EVENTS
): Promise<BankEvent[]> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  const col = collection(db, BANK_EVENTS_COLLECTION);
  const q = since
    ? query(col, where('receivedAt', '>', since), orderBy('receivedAt', 'desc'), limit(maxCount))
    : query(col, orderBy('receivedAt', 'desc'), limit(maxCount));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ ...(d.data() as BankEvent), id: d.id }));
}

export function subscribeBankEvents(
  onData: (events: BankEvent[]) => void,
  onError?: (err: Error) => void,
  maxCount = MAX_BANK_EVENTS
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  const q = query(
    collection(db, BANK_EVENTS_COLLECTION),
    orderBy('receivedAt', 'desc'),
    limit(maxCount)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ ...(d.data() as BankEvent), id: d.id }));
      onData(list);
    },
    (err) => {
      console.warn('[Firebase] Lỗi đọc biến động số dư:', err);
      onError?.(err);
    }
  );
}

export async function updateBankEventsInFirestore(events: BankEvent[]): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  for (let i = 0; i < events.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const evt of events.slice(i, i + BATCH_LIMIT)) {
      batch.set(doc(db, BANK_EVENTS_COLLECTION, evt.id), clean(evt));
    }
    await batch.commit();
  }
}

export async function deleteBankEventFromFirestore(id: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await deleteDoc(doc(db, BANK_EVENTS_COLLECTION, id));
}

export async function clearBankEventsInFirestore(): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  const snap = await getDocs(collection(db, BANK_EVENTS_COLLECTION));
  for (let i = 0; i < snap.docs.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const d of snap.docs.slice(i, i + BATCH_LIMIT)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
}
