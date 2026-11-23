'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, UserRole } from '@/types';
import { ADMIN_PHONES, DEFAULT_ADMIN_PASSWORD } from '@/lib/mockData';

interface AuthContextType {
  user: UserProfile | null;
  isAdmin: boolean;
  isLoggedIn: boolean;
  isLoginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  login: (phone: string, password?: string, name?: string) => { success: boolean; message?: string };
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const USER_STORAGE_KEY = 'cloud_order_current_user';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(USER_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed?.role === 'admin') setUser(parsed);
        else localStorage.removeItem(USER_STORAGE_KEY);
      }
    } catch (e) {
      console.error('Error loading stored user', e);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Chỉ admin mới được đăng nhập (số điện thoại + mật khẩu)
  const login = (phone: string, password?: string, name?: string) => {
    const cleanPhone = phone.trim().replace(/\s+/g, '');

    if (!ADMIN_PHONES.includes(cleanPhone)) {
      return { success: false, message: 'Chỉ tài khoản admin mới được đăng nhập' };
    }
    if (!password) {
      return { success: false, message: 'Vui lòng nhập mật khẩu' };
    }

    const storedAdminPass = typeof window !== 'undefined'
      ? localStorage.getItem('cloud_order_admin_pwd') || DEFAULT_ADMIN_PASSWORD
      : DEFAULT_ADMIN_PASSWORD;

    if (password !== storedAdminPass) {
      return { success: false, message: 'Mật khẩu không chính xác!' };
    }

    const adminUser: UserProfile = {
      phone: cleanPhone,
      role: 'admin',
      name: name?.trim() || (cleanPhone === '0344846865' ? 'Quản trị viên 1' : 'Quản trị viên 2'),
      loginAt: new Date().toISOString(),
    };

    setUser(adminUser);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(adminUser));
    setIsLoginModalOpen(false);
    return { success: true };
  };

  const logout = () => {
    setUser(null);
    localStorage.removeItem(USER_STORAGE_KEY);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin: user?.role === 'admin',
        isLoggedIn: !!user,
        isLoginModalOpen,
        openLoginModal: () => setIsLoginModalOpen(true),
        closeLoginModal: () => setIsLoginModalOpen(false),
        login,
        logout,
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
