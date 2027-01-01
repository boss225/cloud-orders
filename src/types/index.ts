export type UserRole = 'admin' | 'user';
export type MenuSession = 'morning' | 'afternoon';
export type PaymentMethod = 'cash' | 'bank_transfer';

export interface UserProfile {
  phone: string;
  email?: string;
  role: UserRole;
  name?: string;
  loginAt: string;
}

export interface Dish {
  id: string;
  name: string;             // Tên đầy đủ (ví dụ: Bánh Mì Bò, Bánh Hoa Cúc, Bánh Tart Trứng)
  shortName: string;        // Tên viết tắt hiển thị trên cột (ví dụ: Bò, Quế, Cúc, Dẻo, Pate, Tart, Sò, C5, Bắp)
  price: number;            // Đơn giá VND
  description?: string;
  category?: string;
  isAvailable?: boolean;    // Có đang kinh doanh
  orderIndex?: number;      // Thứ tự sắp xếp cột
}

export interface OrderRow {
  id: string;
  stt: number;
  session?: MenuSession;    // 'morning' (ca sáng) hoặc 'afternoon' (ca chiều), mặc định 'morning'
  customerName: string;     // Tên khách hàng (ví dụ: Oanh, Hoài An, Hương Ly, Nga, Cô Nhân...)
  roomOrAddress: string;    // Phòng / Tầng / Địa chỉ (ví dụ: 9.10.15, 1.19.2, lla 8, CTQ, 12.5...)
  phone?: string;
  items: Record<string, number>; // dishId -> số lượng
  unitPrices?: Record<string, number>; // Snapshot đơn giá tại thời điểm tạo/sửa đơn (chống lệch khi đổi giá món)
  cellNotes?: Record<string, string>; // Ghi chú riêng từng ô
  cellHighlights?: Record<string, boolean>; // Đánh dấu bút dạ cam (như hình gốc)
  cellChecked?: Record<string, boolean>; // Dấu tích v (như hình gốc)
  extraNote?: string;       // Ghi chú ngoài lề (ví dụ: + Pizza, 6 cái dẻo...)
  status: 'pending' | 'preparing' | 'ready' | 'delivered' | 'paid';
  isPaid?: boolean;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  paymentEventId?: string;
  discountAmount?: number;
  shippingAmount?: number;
  isDelivered?: boolean;
  hasCheckmark?: boolean;
  isQuickOrder?: boolean;   // Đơn ngoài / đơn nhanh (không phụ thuộc menu bật trong ngày)
  totalPrice?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface DailySheet {
  date: string;             // YYYY-MM-DD
  dishIds: string[];        // Danh sách ID món chung / fallback
  morningDishIds?: string[];   // Danh sách ID món cho Ca Sáng
  afternoonDishIds?: string[]; // Danh sách ID món cho Ca Chiều
  orders: OrderRow[];
  notes?: string;
  revision?: number;        // Phiên bản tăng dần trong Firestore transaction chống ghi đè / snapshot cũ đến trễ
  updatedAt: string;
}

export interface StoredPushSubscription {
  id: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  expirationTime?: number | null;
  userPhone?: string;
  userAgent?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  eventId?: string | null;
  amount?: number | null;
  orderCode?: string | null;
  bank?: string | null;
  customerLabel?: string | null;
}

// ===== Thu chi, Sổ cái & Công nợ lưu trữ =====
export interface ExpenseCategoryItem {
  id: string;
  name: string;
  color: string;
  orderIndex: number;
  createdAt: string;
  updatedAt?: string;
}

export interface ExpenseRecord {
  id: string;
  date: string;                 // YYYY-MM-DD
  month: string;                // YYYY-MM
  categoryId: string;
  categoryName: string;         // Snapshot tên danh mục
  categoryColor?: string;       // Snapshot màu danh mục
  title: string;                // Nội dung chi
  amount: number;               // VND (> 0)
  supplier?: string;            // Nhà cung cấp
  paymentMethod: PaymentMethod; // 'cash' | 'bank_transfer'
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DailyDishStat {
  dishId: string;
  name: string;
  shortName: string;
  qty: number;
  revenue: number;
  orderCount: number;
}

export interface DailyExpenseCategoryStat {
  categoryId: string;
  name: string;
  color?: string;
  amount: number;
  count: number;
}

export interface DailyLedger {
  date: string;                 // YYYY-MM-DD (Document ID)
  month: string;                // YYYY-MM
  orderCount: number;
  morningOrderCount: number;
  afternoonOrderCount: number;
  subtotalRevenue: number;
  totalShipping: number;
  totalDiscount: number;
  totalRevenue: number;         // = paidTotalAmount + unpaidAmount
  paidOrderCount: number;
  unpaidOrderCount: number;
  paidCashAmount: number;
  paidBankAmount: number;
  paidTotalAmount: number;      // = paidCashAmount + paidBankAmount
  unpaidAmount: number;         // = totalRevenue - paidTotalAmount
  expenseCount: number;
  totalExpense: number;
  expenseByCategory: Record<string, DailyExpenseCategoryStat>;
  dishStats: Record<string, DailyDishStat>;
  isArchived: boolean;          // true khi daily_sheets gốc đã bị dọn sau 60 ngày
  archivedAt?: string;
  updatedAt: string;
}

export interface MonthlyLedger {
  month: string;                // YYYY-MM (Document ID)
  year: number;
  activeDaysCount: number;
  orderCount: number;
  totalRevenue: number;
  paidCashAmount: number;
  paidBankAmount: number;
  paidTotalAmount: number;
  unpaidAmount: number;
  totalExpense: number;
  expenseByCategory: Record<string, DailyExpenseCategoryStat>;
  netProfit: number;            // totalRevenue - totalExpense
  cashflowNet: number;          // paidTotalAmount - totalExpense
  dishStats: Record<string, DailyDishStat>;
  isClosed?: boolean;
  closedAt?: string;
  reconciledNote?: string;
  updatedAt: string;
}

export interface ArchivedDebtItemSnapshot {
  dishId: string;
  name: string;
  shortName: string;
  qty: number;
  unitPrice: number;
  subtotal: number;
}

export interface ArchivedDebt {
  id: string;                   // orderId gốc (Document ID)
  date: string;                 // Ngày bán YYYY-MM-DD
  month: string;                // YYYY-MM
  session: MenuSession;
  stt: number;
  customerName: string;
  roomOrAddress: string;
  phone?: string;
  extraNote?: string;
  itemsSnapshot: ArchivedDebtItemSnapshot[];
  subtotal: number;
  discountAmount: number;
  shippingAmount: number;
  totalAmount: number;
  isPaid: boolean;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  archivedAt: string;
  createdAt: string;
  updatedAt: string;
}

// ===== Hóa đơn gộp nhiều đơn / nhiều ngày / nhiều ca =====
export interface MergedBillOrderRef {
  orderId: string;
  source: 'sheet' | 'archived';
  date: string;                 // YYYY-MM-DD
  session: MenuSession;
  stt: number;
  amount: number;               // Snapshot tổng tiền đơn lúc tạo bill gộp
}

export interface MergedBillRecord {
  id: string;                   // = paymentCode (Document ID trên collection merged_bills)
  paymentCode: string;          // KOVQRCOG...
  customerName: string;
  roomOrAddress: string;
  phone?: string;
  orders: MergedBillOrderRef[];
  orderCount: number;
  totalAmount: number;
  dateFrom: string;             // Ngày sớm nhất YYYY-MM-DD
  dateTo: string;               // Ngày muộn nhất YYYY-MM-DD
  isPaid: boolean;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  paymentEventId?: string;
  createdAt: string;
  updatedAt: string;
}
