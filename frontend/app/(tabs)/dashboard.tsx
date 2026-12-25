import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassCard } from '@/src/components/GlassCard';
import { StatusPill } from '@/src/components/StatusPill';
import { useAuth } from '@/src/auth/AuthContext';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

const HERO =
  'https://images.unsplash.com/photo-1473147437169-91ac8cebc017?crop=entropy&cs=srgb&fm=jpg&ixid=M3w4NjY2NzV8MHwxfHNlYXJjaHwzfHxzbGVlayUyMG1vZGVybiUyMG1vdG9yY3ljbGUlMjBkYXJrfGVufDB8fHx8MTc4Mzc3NjYxMXww&ixlib=rb-4.1.0&q=85';

function riskColor(v?: number | null) {
  if (v == null) return theme.color.onSurfaceMuted;
  if (v >= 70) return theme.color.brand;
  if (v >= 40) return theme.color.amber;
  return theme.color.success;
}
function scoreColor(v?: number | null) {
  if (v == null) return theme.color.onSurfaceMuted;
  if (v >= 90) return theme.color.success;
  if (v >= 70) return theme.color.amber;
  return theme.color.brand;
}
const dash = '—';

export default function Dashboard() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user } = useAuth();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.dashboard();
      setData(d);
    } catch (e) {
      console.warn(e);
    }
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      await load();
      setLoading(false);
    })();
  }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (loading) {
    return (
      <View style={styles.center} testID="dashboard-loading">
        <ActivityIndicator color={theme.color.brand} size="large" />
      </View>
    );
  }

  const paired = !!data?.paired;
  const device = data?.device;
  const state = data?.device_state;
  const risk = data?.risk_index;
  const weekly = data?.weekly_score;
  const lastRide = data?.last_ride;
  const latest = data?.latest_incident;
  const speed = data?.current_speed_kph;
  const contacts = data?.quick_contacts || [];

  return (
    <ScrollView
      testID="dashboard-scroll"
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 120 }}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />
      }
    >
      <View style={styles.hero}>
        <Image source={{ uri: HERO }} style={StyleSheet.absoluteFill} contentFit="cover" />
        <LinearGradient
          colors={['rgba(12,12,15,0.15)', 'rgba(12,12,15,0.65)', theme.color.surface]}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <View>
            <Text style={styles.hello} testID="dashboard-hello">
              Hi, {user?.name?.split(' ')[0] || 'Rider'}
            </Text>
            <Text style={styles.subtitle}>Your ride command center</Text>
          </View>
          <Pressable
            onPress={() => router.push('/notifications')}
            testID="notifications-btn"
            style={styles.iconBtn}
          >
            <Ionicons name="notifications" size={20} color="#fff" />
          </Pressable>
        </View>

        <GlassCard style={[styles.heroCard, { marginTop: 160 }]} intensity={60}>
          {paired ? (
            <>
              <View style={styles.deviceRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.deviceName}>{device?.name || 'RideShield Pi'}</Text>
                  <Text style={styles.deviceMeta}>
                    Firmware {device?.firmware || dash}
                  </Text>
                </View>
                <StatusPill
                  testID="device-online-pill"
                  label={state?.online ? 'ONLINE' : 'OFFLINE'}
                  toneKey={state?.online ? 'success' : 'error'}
                  icon={state?.online ? 'radio-button-on' : 'radio-button-off'}
                />
              </View>
              <View style={styles.statusGrid}>
                <StatusItem icon="location" label="GPS"
                  value={(state?.gps_status || 'no fix').toUpperCase()} />
                <StatusItem icon="cellular" label="SIM"
                  value={(state?.sim_status || dash).toUpperCase()} />
                <StatusItem icon="wifi" label="NET"
                  value={(state?.network || dash).toUpperCase()} />
                <StatusItem icon="battery-half" label="BAT"
                  value={state?.battery != null ? `${state.battery}%` : dash} />
              </View>
            </>
          ) : (
            <View style={{ alignItems: 'flex-start' }}>
              <Text style={styles.deviceName}>No device paired</Text>
              <Text style={styles.deviceMeta}>Add your RideShield Pi to start tracking rides.</Text>
              <Pressable
                testID="pair-device-btn"
                onPress={() => router.push('/(tabs)/settings')}
                style={styles.pairBtn}
              >
                <Ionicons name="hardware-chip" size={16} color={theme.color.brand} />
                <Text style={styles.pairText}>Pair a device</Text>
              </Pressable>
            </View>
          )}
        </GlassCard>
      </View>

      <View style={styles.body}>
        <View style={styles.row}>
          <GlassCard style={{ flex: 1 }} intensity={30}>
            <Text style={styles.metricLabel}>RISK INDEX</Text>
            <Text style={[styles.metricBig, { color: riskColor(risk) }]} testID="risk-index-value">
              {risk == null ? dash : Math.round(risk)}
            </Text>
            <View style={styles.gaugeTrack}>
              <View
                style={[
                  styles.gaugeFill,
                  { width: `${Math.min(100, risk ?? 0)}%`, backgroundColor: riskColor(risk) },
                ]}
              />
            </View>
            <Text style={styles.metricHint}>
              {risk == null ? 'Awaiting telemetry' : 'Deterministic score from Pi'}
            </Text>
          </GlassCard>
          <GlassCard style={{ flex: 1 }} intensity={30}>
            <Text style={styles.metricLabel}>SPEED</Text>
            <Text style={styles.metricBig} testID="current-speed-value">
              {speed == null ? dash : Math.round(speed)}
              {speed != null && <Text style={styles.metricUnit}> km/h</Text>}
            </Text>
            <View style={styles.gaugeTrack}>
              <View
                style={[styles.gaugeFill, { width: `${Math.min(100, speed ?? 0)}%`, backgroundColor: '#fff' }]}
              />
            </View>
            <Text style={styles.metricHint}>
              {speed == null ? 'Awaiting telemetry' : 'Live telemetry'}
            </Text>
          </GlassCard>
        </View>

        <GlassCard style={styles.weeklyCard}>
          <View style={styles.rowBetween}>
            <View>
              <Text style={styles.sectionKicker}>WEEKLY SAFETY</Text>
              <Text style={styles.weeklyLevel}>
                {weekly?.score != null ? weekly.risk_level?.toUpperCase() : 'NO DATA'}
              </Text>
            </View>
            <Text style={[styles.weeklyScore, { color: scoreColor(weekly?.score) }]}
                  testID="weekly-score-value">
              {weekly?.score == null ? dash : weekly.score}
            </Text>
          </View>
          <View style={styles.weeklyRow}>
            <MiniStat label="Trips" value={weekly?.trips ?? 0} />
            <MiniStat label="Distance" value={`${weekly?.distance_km ?? 0} km`} />
            <MiniStat label="Coach" value="View →" onPress={() => router.push('/(tabs)/coach')} />
          </View>
        </GlassCard>

        {lastRide ? (
          <Pressable
            testID="last-ride-card"
            onPress={() => router.push({ pathname: '/ride/[id]', params: { id: lastRide.trip_id } })}
          >
            <GlassCard>
              <View style={styles.rowBetween}>
                <View>
                  <Text style={styles.sectionKicker}>LAST RIDE</Text>
                  <Text style={styles.rowTitle}>
                    {lastRide.distance_km} km · {lastRide.duration_min} min
                  </Text>
                  <Text style={styles.rowSub}>
                    Top {Math.round(lastRide.top_speed_kph)} km/h · Avg {Math.round(lastRide.avg_speed_kph)} km/h
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
              </View>
            </GlassCard>
          </Pressable>
        ) : paired ? (
          <GlassCard>
            <Text style={styles.sectionKicker}>LAST RIDE</Text>
            <Text style={styles.rowTitle}>No rides yet</Text>
            <Text style={styles.rowSub}>Start riding — your Pi will publish trips automatically.</Text>
          </GlassCard>
        ) : null}

        {latest ? (
          <Pressable
            testID="latest-incident-card"
            onPress={() => router.push({ pathname: '/incident/[id]', params: { id: latest.incident_id } })}
          >
            <GlassCard style={styles.incidentCard}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <View style={styles.incRow}>
                    <Ionicons name="alert-circle" size={16} color={theme.color.brand} />
                    <Text style={styles.sectionKickerAlert}>LATEST INCIDENT</Text>
                  </View>
                  <Text style={styles.rowTitle}>Severity {latest.severity?.toUpperCase()}</Text>
                  <Text style={styles.rowSub}>
                    Peak G {latest.peak_g_force} · Roll {latest.roll_angle_deg}° · {latest.orientation}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
              </View>
            </GlassCard>
          </Pressable>
        ) : null}

        <Text style={styles.sectionTitle}>Quick contacts</Text>
        <View style={styles.contactsRow}>
          {contacts.length ? (
            contacts.map((c: any) => (
              <GlassCard key={c.contact_id} style={styles.contactCard}>
                <View style={styles.contactAvatar}>
                  <Text style={styles.avatarText}>{c.name?.[0] || '?'}</Text>
                </View>
                <Text style={styles.contactName} numberOfLines={1}>
                  {c.name}
                </Text>
                <Text style={styles.contactRel} numberOfLines={1}>
                  {c.relationship}
                </Text>
              </GlassCard>
            ))
          ) : (
            <Pressable
              testID="add-contact-empty"
              onPress={() => router.push('/contacts')}
              style={styles.emptyContacts}
            >
              <Ionicons name="person-add" size={18} color={theme.color.brand} />
              <Text style={styles.emptyContactsText}>Add emergency contacts</Text>
            </Pressable>
          )}
        </View>
      </View>
    </ScrollView>
  );
}

function StatusItem({ icon, label, value }: any) {
  return (
    <View style={styles.statusItem}>
      <Ionicons name={icon} size={14} color={theme.color.onSurfaceDim} />
      <Text style={styles.statusLabel}>{label}</Text>
      <Text style={styles.statusValue}>{value}</Text>
    </View>
  );
}

function MiniStat({ label, value, onPress }: any) {
  const inner = (
    <View style={styles.miniStat}>
      <Text style={styles.miniStatLabel}>{label}</Text>
      <Text style={styles.miniStatValue}>{value}</Text>
    </View>
  );
  if (onPress) return <Pressable onPress={onPress} style={{ flex: 1 }}>{inner}</Pressable>;
  return inner;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface },
  hero: { height: 340, position: 'relative' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: theme.spacing.xl,
    right: theme.spacing.xl,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  hello: { color: '#fff', fontSize: 24, fontWeight: '700', letterSpacing: -0.4 },
  subtitle: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 2 },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: theme.color.borderStrong,
  },
  heroCard: { marginHorizontal: theme.spacing.xl },
  deviceRow: { flexDirection: 'row', alignItems: 'center' },
  deviceName: { color: '#fff', fontSize: 18, fontWeight: '700' },
  deviceMeta: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  pairBtn: {
    marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(230,57,70,0.10)',
    borderColor: 'rgba(230,57,70,0.4)', borderWidth: 1,
    borderRadius: theme.radius.md, paddingHorizontal: 14, paddingVertical: 10,
  },
  pairText: { color: theme.color.brand, fontWeight: '600', fontSize: 13 },
  statusGrid: {
    flexDirection: 'row', justifyContent: 'space-between', marginTop: theme.spacing.lg,
  },
  statusItem: { flex: 1, alignItems: 'flex-start', gap: 2 },
  statusLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1, marginTop: 4 },
  statusValue: { color: '#fff', fontSize: 13, fontWeight: '600' },

  body: { paddingHorizontal: theme.spacing.xl, marginTop: theme.spacing.lg, gap: theme.spacing.md },
  row: { flexDirection: 'row', gap: theme.spacing.md },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  metricLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1.4 },
  metricBig: { color: '#fff', fontSize: 42, fontWeight: '800', letterSpacing: -1, marginTop: 4 },
  metricUnit: { color: theme.color.onSurfaceMuted, fontSize: 14, fontWeight: '600' },
  metricHint: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: 6 },
  gaugeTrack: {
    height: 4, borderRadius: 2, backgroundColor: theme.color.surface3, marginTop: 12, overflow: 'hidden',
  },
  gaugeFill: { height: '100%' },
  weeklyCard: { paddingBottom: 4 },
  sectionKicker: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1.4 },
  sectionKickerAlert: { color: theme.color.brand, fontSize: 10, letterSpacing: 1.4, marginLeft: 4 },
  weeklyLevel: { color: '#fff', fontSize: 20, fontWeight: '700', marginTop: 4 },
  weeklyScore: { fontSize: 44, fontWeight: '800', letterSpacing: -1 },
  weeklyRow: { flexDirection: 'row', marginTop: theme.spacing.md, borderTopWidth: 1, borderTopColor: theme.color.divider, paddingTop: 12 },
  miniStat: { flex: 1 },
  miniStatLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1 },
  miniStatValue: { color: '#fff', fontSize: 15, fontWeight: '700', marginTop: 4 },
  rowTitle: { color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 4 },
  rowSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 4 },
  incidentCard: { borderColor: 'rgba(230,57,70,0.4)', borderWidth: 1 },
  incRow: { flexDirection: 'row', alignItems: 'center' },
  sectionTitle: { color: '#fff', fontSize: 15, fontWeight: '700', marginTop: theme.spacing.sm },
  contactsRow: { flexDirection: 'row', gap: theme.spacing.md },
  contactCard: { flex: 1, alignItems: 'center', paddingVertical: 14 },
  contactAvatar: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: theme.color.brandSoft, borderWidth: 1, borderColor: theme.color.brandGlow,
    alignItems: 'center', justifyContent: 'center', marginBottom: 8,
  },
  avatarText: { color: theme.color.brand, fontWeight: '800', fontSize: 16 },
  contactName: { color: '#fff', fontSize: 12, fontWeight: '600' },
  contactRel: { color: theme.color.onSurfaceMuted, fontSize: 10, marginTop: 2 },
  emptyContacts: {
    flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center',
    padding: 18, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.color.border, borderRadius: theme.radius.lg,
  },
  emptyContactsText: { color: theme.color.brand, fontWeight: '600' },
});
