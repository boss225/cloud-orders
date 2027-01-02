'use client';

import React, { Suspense, useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useOrder } from '@/context/OrderContext';
import OrderSheetTable from '@/components/OrderSheetTable';
import OrderRowModal from '@/components/OrderRowModal';
import KitchenSummaryModal from '@/components/KitchenSummaryModal';
import MergedBillsHistoryModal from '@/components/MergedBillsHistoryModal';
import { deleteMergedBillFromFirestore, subscribeMergedBills } from '@/lib/firestoreSync';
import { isSampleOrderId } from '@/lib/utils';
import { MergedBillRecord, OrderRow } from '@/types';
import { Plus, Lock, Zap } from 'lucide-react';

function AdminHomeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLoggedIn, isAdmin, isAuthLoading, openLoginModal } = useAuth();
  const { selectedDate, selectedSession, allDailySheets, focusedOrderId, focusOrder, clearFocusedOrder } = useOrder();
  const [isRowModalOpen, setIsRowModalOpen] = useState(false);
  const [isKitchenSummaryOpen, setIsKitchenSummaryOpen] = useState(false);
  const [isMergedBillsOpen, setIsMergedBillsOpen] = useState(false);
  const [mergedBills, setMergedBills] = useState<MergedBillRecord[]>([]);
  const [editingRow, setEditingRow] = useState<OrderRow | null>(null);
  const [pendingScrollOrderId, setPendingScrollOrderId] = useState<string | null>(null);
  const lastHandledQuickParamRef = useRef<string | null>(null);
  const prunedMergedBillIdsRef = useRef<Set<string>>(new Set());

  // Đọc ?quickOrder=<id> khi điều hướng client-side từ BankPaymentToast hoặc Push Notification,
  // sau đó dọn query param để bấm lại lần sau vẫn kích hoạt bình thường
  const quickOrderParam = searchParams.get('quickOrder');
  const dateParam = searchParams.get('date');
  useEffect(() => {
    if (!quickOrderParam) {
      lastHandledQuickParamRef.current = null;
      return;
    }
    if (lastHandledQuickParamRef.current === quickOrderParam) return;
    lastHandledQuickParamRef.current = quickOrderParam;
    const validDate =
      dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : selectedDate;
    focusOrder(validDate, selectedSession, quickOrderParam);
    router.replace('/admin', { scroll: false });
  }, [quickOrderParam, dateParam, focusOrder, selectedDate, selectedSession, router]);

  const isFocusedOrderQuick = useMemo(() => {
    if (!focusedOrderId) return false;
    for (const sheet of allDailySheets) {
      const found = sheet.orders.find((o) => o.id === focusedOrderId);
      if (found) return Boolean(found.isQuickOrder);
    }
    return false;
  }, [focusedOrderId, allDailySheets]);

  useEffect(() => {
    if (isFocusedOrderQuick && isAdmin) {
      setIsMergedBillsOpen(true);
    }
  }, [isFocusedOrderQuick, isAdmin]);

  useEffect(() => {
    if (isAuthLoading || !isLoggedIn || !isAdmin) {
      setMergedBills([]);
      return;
    }
    const unsub = subscribeMergedBills(
      (list) => setMergedBills(list),
      (err) => console.warn('[HomePage] Lỗi tải danh sách bill gộp:', err),
    );
    return () => unsub();
  }, [isAuthLoading, isLoggedIn, isAdmin]);

  // Tự động dọn các bill gộp mà toàn bộ đơn con đã được thanh toán (kể cả khi thanh toán lẻ ở nơi khác)
  useEffect(() => {
    if (!isAdmin || mergedBills.length === 0) return;
    const sheetByDate = new Map(allDailySheets.map((s) => [s.date, s]));

    for (const bill of mergedBills) {
      if (prunedMergedBillIdsRef.current.has(bill.id)) continue;

      let shouldDelete = Boolean(bill.isPaid);
      if (!shouldDelete) {
        const refs = bill.orders || [];
        const hasArchived = refs.some((r) => r.source === 'archived');
        if (refs.length > 0 && !hasArchived) {
          let resolved = 0;
          let paid = 0;
          for (const ref of refs) {
            const order = sheetByDate.get(ref.date)?.orders.find((o) => o.id === ref.orderId);
            if (order) {
              resolved += 1;
              if (order.isPaid) paid += 1;
            }
          }
          if (resolved === refs.length && paid === refs.length) {
            shouldDelete = true;
          }
        }
      }

      if (shouldDelete) {
        prunedMergedBillIdsRef.current.add(bill.id);
        void deleteMergedBillFromFirestore(bill.id).catch((err) => {
          prunedMergedBillIdsRef.current.delete(bill.id);
          console.warn('[MergedBill] Tự động xóa bill gộp đã thanh toán lỗi:', err);
        });
      }
    }
  }, [isAdmin, mergedBills, allDailySheets]);

  // Badge trên nút "Đơn Ngoài" chỉ đếm số đơn ngoài chưa thanh toán (không cộng bill gộp)
  const unpaidQuickOrdersCount = useMemo(() => {
    let count = 0;
    for (const sheet of allDailySheets) {
      for (const order of sheet.orders || []) {
        if (!isSampleOrderId(order.id) && order.isQuickOrder && !order.isPaid) {
          count += 1;
        }
      }
    }
    return count;
  }, [allDailySheets]);

  const handleOrderCreated = useCallback((order: OrderRow) => {
    setPendingScrollOrderId(order.id);
  }, []);

  const handleScrolledToOrder = useCallback(() => {
    setPendingScrollOrderId(null);
    clearFocusedOrder();
  }, [clearFocusedOrder]);

  const handleEditRow = (row: OrderRow) => {
    if (!isAdmin) {
      openLoginModal();
      return;
    }
    setEditingRow(row);
    setIsRowModalOpen(true);
  };

  const handleAddNew = () => {
    if (!isAdmin) {
      openLoginModal();
      return;
    }
    setEditingRow(null);
    setIsRowModalOpen(true);
  };

  const handleOpenMergedBills = () => {
    if (!isAdmin) {
      openLoginModal();
      return;
    }
    setIsMergedBillsOpen(true);
  };

  const isMorning = selectedSession === 'morning';

  return (
    <div className="w-full max-w-7xl mx-auto px-1.5 sm:px-4 flex-1 flex flex-col min-h-0 pt-1.5 sm:pt-2">
      {/* Main Order Sheet Table */}
      <OrderSheetTable
        onEditRow={handleEditRow}
        onAddNew={handleAddNew}
        onOpenKitchenSummary={() => setIsKitchenSummaryOpen(true)}
        scrollToOrderId={pendingScrollOrderId || (isFocusedOrderQuick ? null : focusedOrderId)}
        onScrolledToOrder={handleScrolledToOrder}
      />

      {/* Floating Action Buttons (FAB) at bottom-right */}
      <div className="fixed bottom-3 right-3 sm:bottom-4 sm:right-8 z-40 flex items-center gap-2 sm:gap-2.5">
        {isAdmin && (
          <button
            type="button"
            onClick={handleOpenMergedBills}
            className="relative group flex items-center gap-2 px-3 py-3 sm:px-5 sm:py-4 rounded-full font-black text-fluid-sm sm:text-base transition-all bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 active:scale-95 text-white shadow-2xl shadow-emerald-500/45 hover:shadow-emerald-600/55"
            title="Tạo đơn nhanh (không cần bật menu) & xem lại các bill đơn gộp"
            aria-label="Mở đơn ngoài và bill gộp"
          >
            <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
              <Zap className="w-4 h-4 stroke-[2.5]" />
            </div>
            <span className="hidden sm:inline tracking-wide">Tạo Nhanh</span>
            {unpaidQuickOrdersCount > 0 && (
              <span className="absolute -top-1 -right-1 sm:static sm:ml-0.5 min-w-[20px] h-5 px-1.5 rounded-full bg-amber-400 text-slate-950 text-[11px] font-black flex items-center justify-center tabular-nums shadow-sm ring-2 ring-white sm:ring-0">
                {unpaidQuickOrdersCount}
              </span>
            )}
          </button>
        )}

        <button
          onClick={handleAddNew}
          disabled={!isAdmin}
          className={`group flex items-center gap-2 px-3 py-3 sm:px-6 sm:py-4 rounded-full font-black text-fluid-sm sm:text-base transition-all ${
            !isAdmin
              ? 'bg-slate-300 text-slate-500 cursor-not-allowed opacity-50 shadow-none'
              : isMorning
                ? 'bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 active:scale-95 text-white shadow-2xl shadow-orange-500/50 hover:shadow-orange-600/60'
                : 'bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 active:scale-95 text-white shadow-2xl shadow-indigo-600/50 hover:shadow-indigo-700/60'
          }`}
          title={!isAdmin ? 'Chỉ tài khoản Admin mới có quyền tạo đơn' : `Tạo đơn hàng mới (${isMorning ? 'Sáng' : 'Chiều'})`}
        >
          <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
            {isAdmin ? <Plus className="w-4 h-4 stroke-[3]" /> : <Lock className="w-3.5 h-3.5" />}
          </div>
          <span className="hidden sm:inline tracking-wide">
            {isAdmin ? (isMorning ? 'Tạo Đơn Sáng' : 'Tạo Đơn Chiều') : 'Chỉ Xem'}
          </span>
        </button>
      </div>

      {/* Order Row Modal (Add / Edit) */}
      <OrderRowModal
        isOpen={isRowModalOpen}
        onClose={() => setIsRowModalOpen(false)}
        editingRow={editingRow}
        onOrderCreated={handleOrderCreated}
      />

      {/* Kitchen Summary Modal */}
      <KitchenSummaryModal
        isOpen={isKitchenSummaryOpen}
        onClose={() => setIsKitchenSummaryOpen(false)}
      />

      {/* Merged Bills History Modal */}
      <MergedBillsHistoryModal
        isOpen={isMergedBillsOpen}
        onClose={() => setIsMergedBillsOpen(false)}
        mergedBills={mergedBills}
        focusQuickOrderId={isFocusedOrderQuick ? focusedOrderId : null}
        onFocusedQuickOrderHandled={clearFocusedOrder}
      />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={null}>
      <AdminHomeContent />
    </Suspense>
  );
}
