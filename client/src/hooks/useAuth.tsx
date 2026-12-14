import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UserRole } from '@smartprint/shared';
import { apiFetch, clearGuestSessionToken, getAccessToken, setLocalAccessToken } from '@/lib/api';
import { supabase } from '@/lib/supabase';

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  shopId: string | null;
  canPrintApproved: boolean;
}

interface AuthContextValue {
  user: CurrentUser | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  register: (
    name: string,
    email: string,
    password: string,
    whatsappNumber?: string,
    whatsappOptIn?: boolean
  ) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  signIn: async () => {},
  register: async () => {},
  signOut: async () => {},
  refresh: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchMe = useCallback(async () => {
    const res = await apiFetch<{ user: CurrentUser }>('/auth/me');
    setUser(res.user);
    return res.user;
  }, []);

  const refresh = useCallback(async () => {
    try {
      const token = await getAccessToken();
      if (!token) {
        setUser(null);
        return;
      }
      await fetchMe();
    } catch {
      setLocalAccessToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [fetchMe]);

  useEffect(() => {
    refresh();
    if (!supabase) return;
    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      refresh();
    });
    return () => sub.subscription.unsubscribe();
  }, [refresh]);

  const signIn = async (email: string, password: string) => {
    clearGuestSessionToken();
    localStorage.removeItem('expressprint_active_printer_id');
    queryClient.clear();
    if (supabase) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      try {
        await fetchMe();
        queryClient.clear();
      } catch (err) {
        await supabase.auth.signOut().catch(() => {});
        setUser(null);
        const msg = (err as Error)?.message || '';
        if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
          throw new Error(
            'Cannot reach the backend API server. Run both API and web (npm run dev) and verify CORS_ORIGIN.'
          );
        }
        throw err;
      }
      return;
    }

    const res = await apiFetch<{ accessToken: string; user: CurrentUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setLocalAccessToken(res.accessToken);
    setUser(res.user);
    queryClient.clear();
  };

  const signOut = async () => {
    setLocalAccessToken(null);
    clearGuestSessionToken();
    localStorage.removeItem('expressprint_active_printer_id');
    if (supabase) await supabase.auth.signOut();
    setUser(null);
    queryClient.clear();
  };

  const register = async (
    name: string,
    email: string,
    password: string,
    whatsappNumber?: string,
    whatsappOptIn?: boolean
  ) => {
    clearGuestSessionToken();
    localStorage.removeItem('expressprint_active_printer_id');
    queryClient.clear();
    const res = await apiFetch<{ accessToken: string; user: CurrentUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name,
        email,
        password,
        ...(whatsappNumber ? { whatsappNumber } : {}),
        ...(whatsappOptIn !== undefined ? { whatsappOptIn } : {}),
      }),
    });
    if (supabase) {
      await supabase.auth.signInWithPassword({ email, password }).catch(() => {});
    }
    setLocalAccessToken(res.accessToken);
    setUser(res.user);
    queryClient.clear();
  };

  return (
    <AuthContext.Provider value={{ user, loading, signIn, register, signOut, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
