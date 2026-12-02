import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { UserDTO } from '../../../shared/types.ts';
import { apiRequest, setInMemoryToken } from '../services/api.ts';
import { useTheme } from './ThemeContext.tsx';

interface AuthContextValue {
  user: UserDTO | null;
  loading: boolean;
  refreshUser: () => Promise<void>;
  login: (email: string, password: string) => Promise<UserDTO>;
  register: (name: string, email: string, password: string) => Promise<UserDTO>;
  logout: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<UserDTO | null>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const { setTheme } = useTheme();

  const refreshUser = useCallback(async () => {
    try {
      const res = await apiRequest<{ user: UserDTO; token?: string }>('/auth/me');
      if (res.token) setInMemoryToken(res.token);
      setUser(res.user);
      setTheme(res.user.themePreference || 'light');
    } catch {
      setInMemoryToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [setTheme]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{ user: UserDTO; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setInMemoryToken(res.token);
    setUser(res.user);
    setTheme(res.user.themePreference || 'light');
    return res.user;
  };

  const register = async (name: string, email: string, password: string) => {
    const res = await apiRequest<{ user: UserDTO; token: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    setInMemoryToken(res.token);
    setUser(res.user);
    setTheme(res.user.themePreference || 'light');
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
