'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { UserProfile } from '@/types';

export type AuthModalMode = 'login' | 'register' | 'forgot';

export interface AuthActionResult {
  success: boolean;
  user?: UserProfile;
  message?: string;
}

export interface ForgotPasswordResult {
  success: boolean;
  message?: string;
  cooldownSeconds?: number;
  retryAfterSeconds?: number;
  devCode?: string;
}

export interface ResetPasswordResult {
  success: boolean;
  phone?: string;
  message?: string;
}

interface AuthContextType {
  user: UserProfile | null;
  isAdmin: boolean;
  isLoggedIn: boolean;
  isAuthLoading: boolean;
  isLoginModalOpen: boolean;
  authModalMode: AuthModalMode;
  openLoginModal: () => void;
  openAuthModal: (mode?: AuthModalMode) => void;
  closeLoginModal: () => void;
  setAuthModalMode: (mode: AuthModalMode) => void;
  login: (phone: string, password: string) => Promise<AuthActionResult>;
  register: (input: {
    phone: string;
    password: string;
    name?: string;
  }) => Promise<AuthActionResult>;
  requestPasswordReset: (input: {
    phone: string;
    email: string;
  }) => Promise<ForgotPasswordResult>;
  resetPassword: (input: {
    phone: string;
    email: string;
    code: string;
    newPassword: string;
  }) => Promise<ResetPasswordResult>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<UserProfile | null>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTH_SYNC_STORAGE_KEY = 'cloud_order_auth_sync';
const LEGACY_KEYS = ['cloud_order_current_user', 'cloud_order_admin_pwd'];

function broadcastAuthChange() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTH_SYNC_STORAGE_KEY, String(Date.now()));
  } catch {
    // Bỏ qua nếu localStorage bị chặn
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  const refreshUser = useCallback(async (): Promise<UserProfile | null> => {
    try {
      const res = await fetch('/api/auth/me', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        setUser(null);
        return null;
      }
      const data = (await res.json()) as { ok?: boolean; user?: UserProfile | null };
      const nextUser = data?.user ?? null;
      setUser(nextUser);
      return nextUser;
    } catch (err) {
      console.error('[AuthContext] Lỗi tải thông tin tài khoản:', err);
      setUser(null);
      return null;
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        for (const key of LEGACY_KEYS) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Bỏ qua
      }
    }

    let active = true;
    (async () => {
      await refreshUser();
      if (active) setIsAuthLoading(false);
    })();

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_SYNC_STORAGE_KEY) return;
      refreshUser();
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      active = false;
      window.removeEventListener('storage', handleStorage);
    };
  }, [refreshUser]);

  const openAuthModal = useCallback((mode: AuthModalMode = 'login') => {
    setAuthModalMode(mode);
    setIsLoginModalOpen(true);
  }, []);

  const openLoginModal = useCallback(() => {
    setAuthModalMode('login');
    setIsLoginModalOpen(true);
  }, []);

  const closeLoginModal = useCallback(() => {
    setIsLoginModalOpen(false);
  }, []);

  const login = useCallback(async (phone: string, password: string): Promise<AuthActionResult> => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ phone, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: UserProfile;
        message?: string;
      };
      if (!res.ok || !data.ok || !data.user) {
        return { success: false, message: data.message || 'Đăng nhập không thành công.' };
      }
      setUser(data.user);
      setIsLoginModalOpen(false);
      broadcastAuthChange();
      return { success: true, user: data.user };
    } catch {
      return { success: false, message: 'Không thể kết nối máy chủ. Vui lòng thử lại.' };
    }
  }, []);

  const register = useCallback(
    async (input: {
      phone: string;
      password: string;
      name?: string;
    }): Promise<AuthActionResult> => {
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(input),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          user?: UserProfile;
          message?: string;
        };
        if (!res.ok || !data.ok || !data.user) {
          return { success: false, message: data.message || 'Đăng ký không thành công.' };
        }
        setUser(data.user);
        setIsLoginModalOpen(false);
        broadcastAuthChange();
        return { success: true, user: data.user };
      } catch {
        return { success: false, message: 'Không thể kết nối máy chủ. Vui lòng thử lại.' };
      }
    },
    [],
  );

  const requestPasswordReset = useCallback(
    async (input: { phone: string; email: string }): Promise<ForgotPasswordResult> => {
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: string;
          cooldownSeconds?: number;
          retryAfterSeconds?: number;
          devCode?: string;
        };
        if (!res.ok || !data.ok) {
          return {
            success: false,
            message: data.message || 'Không thể gửi mã xác thực.',
            retryAfterSeconds: data.retryAfterSeconds,
          };
        }
        return {
          success: true,
          message: data.message,
          cooldownSeconds: data.cooldownSeconds,
          devCode: data.devCode,
        };
      } catch {
        return { success: false, message: 'Không thể kết nối máy chủ. Vui lòng thử lại.' };
      }
    },
    [],
  );

  const resetPassword = useCallback(
    async (input: {
      phone: string;
      email: string;
      code: string;
      newPassword: string;
    }): Promise<ResetPasswordResult> => {
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          phone?: string;
          message?: string;
        };
        if (!res.ok || !data.ok) {
          return { success: false, message: data.message || 'Đặt lại mật khẩu thất bại.' };
        }
        return {
          success: true,
          phone: data.phone,
          message: data.message,
        };
      } catch {
        return { success: false, message: 'Không thể kết nối máy chủ. Vui lòng thử lại.' };
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      });
    } catch {
      // Vẫn xóa state phía client
    }
    setUser(null);
    broadcastAuthChange();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin: user?.role === 'admin',
        isLoggedIn: !!user,
        isAuthLoading,
        isLoginModalOpen,
        authModalMode,
        openLoginModal,
        openAuthModal,
        closeLoginModal,
        setAuthModalMode,
        login,
        register,
        requestPasswordReset,
        resetPassword,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
