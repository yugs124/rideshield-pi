import { Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { api } from '@/src/api/client';

/**
 * Registers this device with the backend for real push notifications.
 * Requires a native build (EAS) for Android. iOS works via Expo Go for basic testing.
 * The token is an ExponentPushToken[...] which the backend sends via Expo push service.
 */
export async function registerForPushAsync(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  if (!Device.isDevice) return null;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });

  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') return null;

  try {
    const tokenResp = await Notifications.getExpoPushTokenAsync();
    const token = tokenResp.data;
    if (token) {
      try { await api.registerPush(token, Platform.OS); } catch {}
      return token;
    }
  } catch (e) {
    console.warn('[push] getExpoPushTokenAsync failed', e);
  }
  return null;
}
