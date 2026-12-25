"use client";

import React, { useEffect, useState } from "react";
import { useAuth, AuthModalMode } from "@/context/AuthContext";
import {
  Phone,
  Lock,
  Mail,
  User,
  KeyRound,
  LogIn,
  UserPlus,
  X,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  ArrowLeft,
  Loader2,
  Send,
} from "lucide-react";

export default function LoginModal() {
  const {
    isLoginModalOpen,
    authModalMode,
    setAuthModalMode,
    closeLoginModal,
    login,
    register,
    requestPasswordReset,
    resetPassword,
  } = useAuth();

  // Login state
  const [loginPhone, setLoginPhone] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Register state
  const [regPhone, setRegPhone] = useState("");
  const [regName, setRegName] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirmPassword, setRegConfirmPassword] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);

  // Forgot password state
  const [forgotStep, setForgotStep] = useState<"email" | "reset">("email");
  const [forgotPhone, setForgotPhone] = useState("");
  const [forgotEmail, setForgotEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [devCodeHint, setDevCodeHint] = useState<string | null>(null);

  // Common feedback state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!isLoginModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLoginModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLoginModalOpen, closeLoginModal]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const switchMode = (mode: AuthModalMode) => {
    setError("");
    setNotice("");
    setDevCodeHint(null);
    if (mode === "forgot") {
      setForgotStep("email");
      if (loginPhone.trim() && !forgotPhone.trim()) {
        setForgotPhone(loginPhone.trim());
      }
    }
    setAuthModalMode(mode);
  };

  if (!isLoginModalOpen) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");
    setIsSubmitting(true);
    try {
      const res = await login(loginPhone, loginPassword);
      if (!res.success) {
        setError(res.message || "Đăng nhập không thành công.");
      } else {
        setLoginPhone("");
        setLoginPassword("");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");

    if (regPassword.length < 6) {
      setError("Mật khẩu phải có ít nhất 6 ký tự.");
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await register({
        phone: regPhone,
        password: regPassword,
        name: regName,
      });
      if (!res.success) {
        setError(res.message || "Đăng ký không thành công.");
      } else {
        setRegPhone("");
        setRegName("");
        setRegPassword("");
        setRegConfirmPassword("");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendResetCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError("");
    setNotice("");
    setDevCodeHint(null);
    setIsSubmitting(true);
    try {
      const res = await requestPasswordReset({
        phone: forgotPhone,
        email: forgotEmail,
      });
      if (!res.success) {
        setError(res.message || "Không thể gửi mã xác thực.");
        if (res.retryAfterSeconds) {
          setResendCooldown(res.retryAfterSeconds);
        }
      } else {
        setForgotStep("reset");
        setNotice(res.message || "Đã gửi mã xác thực đến email của bạn.");
        setResendCooldown(res.cooldownSeconds || 60);
        if (res.devCode) {
          setDevCodeHint(res.devCode);
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setNotice("");

    if (newPassword.length < 6) {
      setError("Mật khẩu mới phải có ít nhất 6 ký tự.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await resetPassword({
        phone: forgotPhone,
        email: forgotEmail,
        code: resetCode,
        newPassword,
      });
      if (!res.success) {
        setError(res.message || "Đặt lại mật khẩu thất bại.");
      } else {
        if (res.phone) {
          setLoginPhone(res.phone);
        }
        setLoginPassword("");
        setResetCode("");
        setNewPassword("");
        setConfirmNewPassword("");
        setDevCodeHint(null);
        setForgotStep("email");
        setAuthModalMode("login");
        setNotice(res.message || "Đặt lại mật khẩu thành công. Vui lòng đăng nhập.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const headerConfig =
    authModalMode === "register"
      ? {
          icon: <UserPlus className="w-5 h-5 sm:w-6 sm:h-6" />,
          title: "Đăng ký tài khoản",
          subtitle: "Tạo tài khoản bằng số điện thoại & mật khẩu",
        }
      : authModalMode === "forgot"
        ? {
            icon: <KeyRound className="w-5 h-5 sm:w-6 sm:h-6" />,
            title: "Quên mật khẩu",
            subtitle:
              forgotStep === "email"
                ? "Nhập số điện thoại tài khoản và email nhận mã"
                : "Nhập mã 6 số từ email và đặt mật khẩu mới",
          }
        : {
            icon: <LogIn className="w-5 h-5 sm:w-6 sm:h-6" />,
            title: "Đăng nhập",
            subtitle: "Đăng nhập bằng số điện thoại và mật khẩu",
          };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn overflow-y-auto"
      onClick={closeLoginModal}
    >
      <div
        className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="relative px-4 pt-4 pb-3 sm:px-6 sm:pt-6 sm:pb-4 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-100/50 border-b border-amber-200/60">
          <button
            type="button"
            onClick={closeLoginModal}
            aria-label="Đóng"
            className="absolute top-3 right-3 sm:top-4 sm:right-4 p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-white/80 transition"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <div className="flex items-center gap-2.5 sm:gap-3 pr-7">
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center shadow-sm bg-orange-600 text-white shrink-0">
              {headerConfig.icon}
            </div>
            <div className="min-w-0">
              <h3 className="text-fluid-xl font-bold text-slate-900 leading-tight">
                {headerConfig.title}
              </h3>
              <p className="text-fluid-xs text-slate-600 mt-0.5">{headerConfig.subtitle}</p>
            </div>
          </div>

          {/* Tabs Đăng nhập / Đăng ký */}
          {authModalMode !== "forgot" && (
            <div className="grid grid-cols-2 gap-1.5 mt-4 p-1 bg-white/80 rounded-xl border border-amber-200/60">
              <button
                type="button"
                onClick={() => switchMode("login")}
                className={`py-1.5 px-3 rounded-lg text-fluid-xs font-bold transition ${
                  authModalMode === "login"
                    ? "bg-orange-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Đăng nhập
              </button>
              <button
                type="button"
                onClick={() => switchMode("register")}
                className={`py-1.5 px-3 rounded-lg text-fluid-xs font-bold transition ${
                  authModalMode === "register"
                    ? "bg-orange-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Đăng ký
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 space-y-3 sm:space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-2.5 sm:p-3 text-fluid-sm text-red-700 bg-red-50 border border-red-200 rounded-xl">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2 p-2.5 sm:p-3 text-fluid-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          {devCodeHint && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-fluid-xs text-amber-900">
              <p className="font-bold">Mã xác thực (chế độ Dev - chưa cấu hình SMTP/Resend):</p>
              <p className="font-mono text-lg font-extrabold tracking-[0.25em] text-orange-600 mt-1">
                {devCodeHint}
              </p>
            </div>
          )}

          {/* MODE: LOGIN */}
          {authModalMode === "login" && (
            <form onSubmit={handleLoginSubmit} className="space-y-3 sm:space-y-4">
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
                    value={loginPhone}
                    onChange={(e) => setLoginPhone(e.target.value)}
                    placeholder="VD: 0916320245"
                    required
                    autoFocus
                    autoComplete="tel"
                    className="w-full pl-9 sm:pl-11 pr-3.5 sm:pr-4 py-2.5 sm:py-3 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1 sm:mb-1.5">
                  <label className="block text-fluid-sm font-semibold text-slate-700">
                    Mật khẩu <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode("forgot")}
                    className="text-fluid-xs font-semibold text-orange-600 hover:text-orange-700 hover:underline"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 sm:pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <input
                    type={showLoginPassword ? "text" : "password"}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Nhập mật khẩu..."
                    required
                    autoComplete="current-password"
                    className="w-full pl-9 sm:pl-11 pr-10 py-2.5 sm:py-3 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((v) => !v)}
                    aria-label={showLoginPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600"
                  >
                    {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 sm:py-3.5 px-4 rounded-xl text-white font-semibold text-fluid-base shadow-md transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 disabled:opacity-60 shadow-orange-500/25"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
                <span>{isSubmitting ? "Đang đăng nhập..." : "Đăng nhập"}</span>
              </button>

              <p className="text-center text-fluid-xs text-slate-500 pt-1">
                Chưa có tài khoản?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("register")}
                  className="font-bold text-orange-600 hover:text-orange-700 hover:underline"
                >
                  Đăng ký ngay
                </button>
              </p>
            </form>
          )}

          {/* MODE: REGISTER */}
          {authModalMode === "register" && (
            <form onSubmit={handleRegisterSubmit} className="space-y-3">
              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1">
                  Số điện thoại <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Phone className="w-4 h-4" />
                  </div>
                  <input
                    type="tel"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder="VD: 0912345678"
                    required
                    autoFocus
                    autoComplete="tel"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1">
                  Tên hiển thị <span className="text-slate-400 font-normal">(tuỳ chọn)</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <User className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Nhập tên của bạn"
                    autoComplete="name"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1">
                  Mật khẩu <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showRegPassword ? "text" : "password"}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegPassword((v) => !v)}
                    aria-label={showRegPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600"
                  >
                    {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1">
                  Xác nhận mật khẩu <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showRegPassword ? "text" : "password"}
                    value={regConfirmPassword}
                    onChange={(e) => setRegConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 sm:py-3 px-4 rounded-xl text-white font-semibold text-fluid-base shadow-md transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 disabled:opacity-60 shadow-orange-500/25"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
                <span>{isSubmitting ? "Đang tạo tài khoản..." : "Đăng ký"}</span>
              </button>

              <p className="text-center text-fluid-xs text-slate-500 pt-1">
                Đã có tài khoản?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className="font-bold text-orange-600 hover:text-orange-700 hover:underline"
                >
                  Đăng nhập
                </button>
              </p>
            </form>
          )}

          {/* MODE: FORGOT PASSWORD */}
          {authModalMode === "forgot" && forgotStep === "email" && (
            <form onSubmit={handleSendResetCode} className="space-y-3 sm:space-y-4">
              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1 sm:mb-1.5">
                  Số điện thoại tài khoản <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 sm:pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Phone className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <input
                    type="tel"
                    value={forgotPhone}
                    onChange={(e) => setForgotPhone(e.target.value)}
                    placeholder="Nhập số điện thoại đã đăng ký"
                    required
                    autoFocus
                    autoComplete="tel"
                    className="w-full pl-9 sm:pl-11 pr-3.5 sm:pr-4 py-2.5 sm:py-3 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1 sm:mb-1.5">
                  Email nhận mã xác thực <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 sm:pl-3.5 flex items-center pointer-events-none text-slate-400">
                    <Mail className="w-4 h-4 sm:w-5 sm:h-5" />
                  </div>
                  <input
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="Nhập email để nhận mã 6 số"
                    required
                    autoComplete="email"
                    className="w-full pl-9 sm:pl-11 pr-3.5 sm:pr-4 py-2.5 sm:py-3 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting || resendCooldown > 0}
                className="w-full py-2.5 sm:py-3.5 px-4 rounded-xl text-white font-semibold text-fluid-base shadow-md transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 disabled:opacity-60 shadow-orange-500/25"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                ) : (
                  <Send className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
                <span>
                  {isSubmitting
                    ? "Đang gửi mã..."
                    : resendCooldown > 0
                      ? `Đợi ${resendCooldown}s để gửi lại`
                      : "Gửi mã xác thực"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => switchMode("login")}
                className="w-full py-2 text-fluid-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Quay lại đăng nhập</span>
              </button>
            </form>
          )}

          {authModalMode === "forgot" && forgotStep === "reset" && (
            <form onSubmit={handleResetPasswordSubmit} className="space-y-3">
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-fluid-xs">
                <div className="min-w-0 text-slate-600">
                  <div className="truncate">
                    SĐT: <strong className="text-slate-900">{forgotPhone}</strong>
                  </div>
                  <div className="truncate">
                    Email: <strong className="text-slate-900">{forgotEmail}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setForgotStep("email");
                    setError("");
                    setNotice("");
                  }}
                  className="text-orange-600 hover:underline font-semibold shrink-0"
                >
                  Thay đổi
                </button>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-fluid-sm font-semibold text-slate-700">
                    Mã xác thực (6 chữ số) <span className="text-red-500">*</span>
                  </label>
                  <button
                    type="button"
                    disabled={isSubmitting || resendCooldown > 0}
                    onClick={() => handleSendResetCode()}
                    className="text-fluid-xs font-semibold text-orange-600 hover:text-orange-700 disabled:text-slate-400"
                  >
                    {resendCooldown > 0 ? `Gửi lại (${resendCooldown}s)` : "Gửi lại mã"}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  required
                  autoFocus
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-center font-mono text-lg font-bold tracking-[0.35em] transition-all outline-none"
                />
              </div>

              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1">
                  Mật khẩu mới <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showNewPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Tối thiểu 6 ký tự"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-fluid-sm font-semibold text-slate-700 mb-1">
                  Xác nhận mật khẩu mới <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    type={showNewPassword ? "text" : "password"}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu mới"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium transition-all outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-2.5 sm:py-3 px-4 rounded-xl text-white font-semibold text-fluid-base shadow-md transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 disabled:opacity-60 shadow-orange-500/25"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                ) : (
                  <KeyRound className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
                <span>{isSubmitting ? "Đang cập nhật..." : "Đặt lại mật khẩu"}</span>
              </button>

              <button
                type="button"
                onClick={() => switchMode("login")}
                className="w-full py-2 text-fluid-xs font-semibold text-slate-500 hover:text-slate-800 flex items-center justify-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Quay lại đăng nhập</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
