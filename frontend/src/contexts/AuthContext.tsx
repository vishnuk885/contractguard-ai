import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { UserDTO } from '../../../shared/types.ts';
import { applyDocumentLocale } from '../i18n/index.ts';
import { apiRequest, setInMemoryToken } from '../services/api.ts';
import { useTheme } from './ThemeContext.tsx';

interface AuthContextValue {
  user: UserDTO | null;
  loading: boolean;
  refreshUser: () => Promise<void>;
  login: (email: string, password: string, expectedRole?: string) => Promise<UserDTO>;
  register: (
    name: string,
    email: string,
    password: string,
    uiLanguage?: string,
    role?: string,
    accessCode?: string,
    organizationName?: string
  ) => Promise<UserDTO>;
  logout: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<UserDTO | null>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const { setTheme, setDensity, setFontSize, setAccentColor } = useTheme();

  const applyUserPreferences = useCallback(
    (u: UserDTO) => {
      setTheme(u.themePreference || 'light');
      if (u.appearanceDensity) setDensity(u.appearanceDensity);
      if (u.fontSize) setFontSize(u.fontSize);
      if (u.accentColor) setAccentColor(u.accentColor);
      const lang = u.uiLanguage || 'en';
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('cg_ui_language', lang);
      }
      applyDocumentLocale(lang);
    },
    [setTheme, setDensity, setFontSize, setAccentColor]
  );

  const refreshUser = useCallback(async () => {
    try {
      const res = await apiRequest<{ user: UserDTO; token?: string }>('/auth/me');
      if (res.token) setInMemoryToken(res.token);
      setUser(res.user);
      applyUserPreferences(res.user);
    } catch {
      setInMemoryToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [applyUserPreferences]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string, expectedRole?: string) => {
    const res = await apiRequest<{ user: UserDTO; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, ...(expectedRole ? { expectedRole } : {}) }),
    });
    setInMemoryToken(res.token);
    setUser(res.user);
    applyUserPreferences(res.user);
    return res.user;
  };

  const register = async (
    name: string,
    email: string,
    password: string,
    uiLanguage?: string,
    role?: string,
    accessCode?: string,
    organizationName?: string
  ) => {
    const selectedLang =
      uiLanguage ||
      (typeof window !== 'undefined' ? window.localStorage.getItem('cg_ui_language') : null) ||
      'en';
    const res = await apiRequest<{ user: UserDTO; token: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name,
        email,
        password,
        uiLanguage: selectedLang,
        ...(role ? { role } : {}),
        ...(accessCode?.trim() ? { accessCode: accessCode.trim() } : {}),
        ...(organizationName?.trim() ? { organizationName: organizationName.trim() } : {}),
      }),
    });
    setInMemoryToken(res.token);
    setUser(res.user);
    applyUserPreferences(res.user);
    return res.user;
  };

  const logout = async () => {
    await apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
    setInMemoryToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        refreshUser,
        login,
        register,
        logout,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
