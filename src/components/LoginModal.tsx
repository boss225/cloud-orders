"use client";

import React, { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { Phone, Lock, ShieldCheck, X, AlertCircle } from "lucide-react";

export default function LoginModal() {
  const { isLoginModalOpen, closeLoginModal, login } = useAuth();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  if (!isLoginModalOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const res = login(phone, password);
    if (!res.success) {
      setError(res.message || "Đăng nhập không thành công");
    } else {
      setPhone("");
      setPassword("");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
      <div
        className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative px-4 pt-4 pb-3 sm:px-6 sm:pt-6 sm:pb-4 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100/50 border-b border-amber-200/60">
          <button
            onClick={closeLoginModal}
            className="absolute top-3 right-3 sm:top-4 sm:right-4 p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-white/80 transition"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center shadow-sm bg-amber-600 text-white">
              <ShieldCheck className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div>
              <h3 className="text-fluid-xl font-bold text-slate-900">Đăng nhập Quản Trị Viên</h3>
              <p className="text-fluid-xs text-slate-600">Chỉ dành cho admin</p>
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-3 sm:space-y-4">
          {error && (
            <div className="flex items-center gap-2 p-2.5 sm:p-3 text-fluid-sm text-red-700 bg-red-50 border border-red-200 rounded-xl animate-shake">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-fluid-sm font-semibold text-slate-700 mb-1 sm:mb-1.5">
              Số điện thoại <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 sm:pl-3.5 flex items-center pointer-events-none text-slate-400">
                <Phone className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Nhập số điện thoại"
                required
                autoFocus
                className="w-full pl-9 sm:pl-11 pr-3.5 sm:pr-4 py-2.5 sm:py-3 rounded-xl border border-slate-300 focus:border-amber-600 focus:ring-2 focus:ring-amber-200 text-fluid-base font-medium transition-all outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-fluid-sm font-semibold text-slate-700 mb-1 sm:mb-1.5">
              Mật khẩu <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 sm:pl-3.5 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu..."
                required
                className="w-full pl-9 sm:pl-11 pr-3.5 sm:pr-4 py-2.5 sm:py-3 rounded-xl border border-slate-300 focus:border-amber-600 focus:ring-2 focus:ring-amber-200 text-fluid-base font-medium transition-all outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-2.5 sm:py-3.5 px-4 rounded-xl text-white font-semibold text-fluid-base shadow-md transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 shadow-amber-500/25"
          >
            <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>Đăng nhập</span>
          </button>
        </form>
      </div>
    </div>
  );
}
