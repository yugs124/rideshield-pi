import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const BASE = process.env.EXPO_PUBLIC_BACKEND_URL as string;
const TOKEN_KEY = 'rideshield_session_token';

async function getToken(): Promise<string | null> {
  if (Platform.OS === 'web') return typeof localStorage !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;
  return SecureStore.getItemAsync(TOKEN_KEY);
}

export async function setToken(token: string | null) {
  if (Platform.OS === 'web') {
    if (typeof localStorage === 'undefined') return;
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    return;
  }
  if (token) await SecureStore.setItemAsync(TOKEN_KEY, token);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

async function request<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}/api${path}`, { ...opts, headers });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const j = await res.json();
      msg = j.detail || JSON.stringify(j);
    } catch {}
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  // auth
  me: () => request<any>('/auth/me'),
  logout: () => request<any>('/auth/logout', { method: 'POST' }),

  // pairing
  pairInit: () => request<any>('/device/pair-init', { method: 'POST' }),

  // core
  dashboard: () => request<any>('/dashboard'),
  liveLocation: () => request<any>('/live-location'),
  rideHistory: () => request<any>('/ride-history'),
  ride: (id: string) => request<any>(`/ride/${id}`),
  incidentLatest: () => request<any>('/incident/latest'),
  incident: (id: string) => request<any>(`/incident/${id}`),
  incidents: () => request<any>('/incidents'),
  ackIncident: (id: string, dismiss = false) =>
    request<any>(`/incident/${id}/ack`, { method: 'POST', body: JSON.stringify({ dismiss }) }),
  weeklyReport: (refresh = false) => request<any>(`/weekly-report${refresh ? '?refresh=true' : ''}`),

  // device
  deviceStatus: () => request<any>('/device-status'),
  updateThresholds: (t: any) =>
    request<any>('/device/thresholds', { method: 'PUT', body: JSON.stringify(t) }),
  testSms: () => request<any>('/device/test-sms', { method: 'POST' }),
  testCall: () => request<any>('/device/test-call', { method: 'POST' }),
  commandStatus: (id: string) => request<any>(`/device/commands/${id}`),

  // push
  registerPush: (token: string, platform: string) =>
    request<any>('/push/register', { method: 'POST', body: JSON.stringify({ token, platform }) }),

  // geofences
  geofences: () => request<any>('/geofences'),
  createGeofence: (g: any) => request<any>('/geofence', { method: 'POST', body: JSON.stringify(g) }),
  updateGeofence: (id: string, g: any) =>
    request<any>(`/geofence/${id}`, { method: 'PUT', body: JSON.stringify(g) }),
  deleteGeofence: (id: string) => request<any>(`/geofence/${id}`, { method: 'DELETE' }),

  // contacts
  contacts: () => request<any>('/emergency-contacts'),
  createContact: (c: any) =>
    request<any>('/emergency-contacts', { method: 'POST', body: JSON.stringify(c) }),
  updateContact: (id: string, c: any) =>
    request<any>(`/emergency-contacts/${id}`, { method: 'PUT', body: JSON.stringify(c) }),
  deleteContact: (id: string) =>
    request<any>(`/emergency-contacts/${id}`, { method: 'DELETE' }),

  // medical
  medical: () => request<any>('/medical-profile'),
  updateMedical: (m: any) =>
    request<any>('/medical-profile', { method: 'PUT', body: JSON.stringify(m) }),

  // notifications
  notifications: () => request<any>('/notifications'),
  markRead: (id: string) => request<any>(`/notifications/${id}/read`, { method: 'POST' }),
};

export { getToken };
