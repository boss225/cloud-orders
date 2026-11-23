import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  getDocs,
} from 'firebase/firestore';
import { getFirebaseInstance } from './firebase';
import { DailySheet, Dish } from '@/types';

const MAX_ACTIVE_SALES_DAYS = 10;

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
