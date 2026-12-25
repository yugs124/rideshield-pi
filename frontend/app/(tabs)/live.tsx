import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { GlassCard } from '@/src/components/GlassCard';
import { RideMap } from '@/src/components/RideMap';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

const POLL_MS = 2000;

export default function Live() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const timer = useRef<any>(null);

  const load = useCallback(async () => {
    try {
      const d = await api.liveLocation();
      setData(d);
    } catch {}
  }, []);

  useEffect(() => {
    (async () => { setLoading(true); await load(); setLoading(false); })();
  }, [load]);

  // Poll only while the screen is focused and app is foregrounded.
  useFocusEffect(
    useCallback(() => {
      const startPoll = () => {
        if (timer.current) clearInterval(timer.current);
        timer.current = setInterval(load, POLL_MS);
      };
      const stopPoll = () => {
        if (timer.current) { clearInterval(timer.current); timer.current = null; }
      };
      startPoll();
      const sub = AppState.addEventListener('change', (s) => {
        if (s === 'active') startPoll(); else stopPoll();
      });
      return () => { stopPoll(); sub.remove(); };
    }, [load])
  );

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.color.brand} size="large" />
      </View>
    );
  }

  const paired = data?.paired;
  const live = data?.live;
  const online = !!live?.online;
  const hasGps = live?.latitude != null && live?.longitude != null;
  const speed = live?.speed_kph;

  return (
    <View style={styles.container} testID="live-screen">
      <View style={StyleSheet.absoluteFill}>
        {hasGps ? (
          <RideMap latitude={live.latitude} longitude={live.longitude} speedKph={speed ?? 0} />
        ) : (
          <View style={styles.mapEmpty}>
            <Ionicons name="locate" size={40} color={theme.color.onSurfaceMuted} />
            <Text style={styles.mapEmptyTitle}>
              {paired ? 'Waiting for GPS fix' : 'No device paired'}
            </Text>
            <Text style={styles.mapEmptySub}>
              {paired
                ? 'Your RideShield Pi is not reporting a GPS fix yet. Take the bike outside for a clear sky view.'
                : 'Pair your RideShield Pi in Settings to see live location.'}
            </Text>
            {!paired && (
              <Pressable
                testID="live-goto-pair"
                onPress={() => router.push('/(tabs)/settings')}
                style={styles.pairBtn}
              >
                <Ionicons name="hardware-chip" size={14} color={theme.color.brand} />
                <Text style={styles.pairText}>Pair a device</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <View style={styles.badgeWrap}>
          <View style={[styles.dot, { backgroundColor: online ? theme.color.success : theme.color.onSurfaceMuted }]} />
          <Text style={styles.badgeText}>{online ? 'LIVE' : 'OFFLINE'}</Text>
        </View>
      </View>

      <GlassCard style={[styles.bottomSheet, { paddingBottom: 100 + insets.bottom }]} intensity={70}>
        <Text style={styles.kicker}>CURRENT SPEED</Text>
        <View style={styles.speedRow}>
          <Text style={styles.speedBig} testID="live-speed-value">
            {speed == null ? '—' : Math.round(speed)}
          </Text>
          <Text style={styles.speedUnit}>km/h</Text>
        </View>
        <View style={styles.telemetryRow}>
          <Metric label="Lean" value={live?.lean_angle != null ? `${Math.round(live.lean_angle)}°` : '—'} />
          <Metric label="G-Force" value={live?.g_force != null ? Number(live.g_force).toFixed(2) : '—'} />
          <Metric label="Risk" value={live?.risk_index != null ? String(live.risk_index) : '—'} tone="brand" />
          <Metric label="Heading" value={live?.heading != null ? `${Math.round(live.heading)}°` : '—'} />
        </View>
        <Text style={styles.hint}>
          Live data streams from your RideShield Pi at ~2 Hz. Dashes appear until the Pi publishes.
        </Text>
      </GlassCard>
    </View>
  );
}

function Metric({ label, value, tone }: any) {
  return (
    <View style={styles.metricItem}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, tone === 'brand' && { color: theme.color.brand }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface },
  mapEmpty: {
    flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8,
    backgroundColor: theme.color.surface,
  },
  mapEmptyTitle: { color: '#fff', fontSize: 18, fontWeight: '700', marginTop: 4 },
  mapEmptySub: { color: theme.color.onSurfaceMuted, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  pairBtn: {
    marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(230,57,70,0.10)', borderWidth: 1, borderColor: 'rgba(230,57,70,0.4)',
    borderRadius: theme.radius.md, paddingHorizontal: 14, paddingVertical: 10,
  },
  pairText: { color: theme.color.brand, fontWeight: '600', fontSize: 13 },
  topBar: {
    position: 'absolute', top: 0, left: theme.spacing.xl, right: theme.spacing.xl,
    flexDirection: 'row', justifyContent: 'space-between',
  },
  badgeWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 6, borderRadius: theme.radius.pill,
    backgroundColor: 'rgba(12,12,15,0.7)', borderWidth: 1, borderColor: theme.color.borderStrong,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  badgeText: { color: '#fff', fontSize: 11, letterSpacing: 1.4, fontWeight: '700' },
  bottomSheet: {
    position: 'absolute', left: theme.spacing.md, right: theme.spacing.md, bottom: 12,
    padding: theme.spacing.xl,
  },
  kicker: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1.4 },
  speedRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 4 },
  speedBig: { color: '#fff', fontSize: 72, fontWeight: '800', letterSpacing: -3, lineHeight: 76 },
  speedUnit: { color: theme.color.onSurfaceMuted, fontSize: 16, fontWeight: '600', marginLeft: 8, marginBottom: 12 },
  telemetryRow: {
    flexDirection: 'row', justifyContent: 'space-between', marginTop: theme.spacing.md,
    paddingVertical: 14, borderTopWidth: 1, borderBottomWidth: 1, borderColor: theme.color.divider,
  },
  metricItem: { flex: 1 },
  metricLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1 },
  metricValue: { color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 4 },
  hint: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: theme.spacing.md, textAlign: 'center' },
});
