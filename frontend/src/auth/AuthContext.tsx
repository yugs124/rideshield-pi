import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { api, setToken } from '../api/client';

type User = { user_id: string; email: string; name: string; picture?: string } | null;

type AuthCtx = {
  user: User;
  loading: boolean;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);
const DEVICE_KEY = 'rideshield_device_key';
const BASE = process.env.EXPO_PUBLIC_BACKEND_URL as string;

function randomKey() {
  return (
    Date.now().toString(36) +
    Math.random().toString(36).slice(2) +
    Math.random().toString(36).slice(2)
  );
}

async function getDeviceKey(): Promise<string> {
  if (Platform.OS === 'web') {
    if (typeof localStorage === 'undefined') return randomKey();
    let k = localStorage.getItem(DEVICE_KEY);
    if (!k) { k = randomKey(); localStorage.setItem(DEVICE_KEY, k); }
    return k;
  }
  let k = await SecureStore.getItemAsync(DEVICE_KEY);
  if (!k) { k = randomKey(); await SecureStore.setItemAsync(DEVICE_KEY, k); }
  return k;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User>(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me);
    } catch {
      setUser(null);
      await setToken(null);
    }
  }, []);

  const ensureAnonymous = useCallback(async () => {
    const device_key = await getDeviceKey();
    const res = await fetch(`${BASE}/api/auth/anonymous`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_key }),
    });
    if (!res.ok) throw new Error(`anon auth failed ${res.status}`);
    const data = await res.json();
    await setToken(data.session_token);
    setUser({
      user_id: data.user_id, email: data.email, name: data.name, picture: data.picture,
    });
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      await loadMe();
      // if no valid session, silently provision an anonymous one
      try {
        const me = await api.me();
        setUser(me);
      } catch {
        try { await ensureAnonymous(); } catch (e) { console.warn(e); }
      }
      setLoading(false);
    })();
  }, [ensureAnonymous, loadMe]);

  const signOut = useCallback(async () => {
    try { await api.logout(); } catch {}
    await setToken(null);
    setUser(null);
    // immediately re-provision anonymous so app stays usable
    try { await ensureAnonymous(); } catch {}
  }, [ensureAnonymous]);

  return (
    <Ctx.Provider value={{ user, loading, signOut, refresh: loadMe }}>
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider missing');
  return v;
}
