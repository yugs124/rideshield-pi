import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/src/components/GlassCard';
import { StatusPill } from '@/src/components/StatusPill';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function RideDetail() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try { setData(await api.ride(String(id))); } catch {}
      setLoading(false);
    })();
  }, [id]);

  if (loading) return <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>;
  if (!data?.trip) return <View style={styles.center}><Text style={{ color: '#fff' }}>Ride not found</Text></View>;
  const t = data.trip;

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40, paddingTop: insets.top + 12 }} testID="ride-detail">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.iconBtn} testID="ride-back">
          <Ionicons name="chevron-back" size={18} color="#fff" />
        </Pressable>
        {t.accident ? <StatusPill label="INCIDENT" toneKey="error" icon="alert-circle" />
          : (t.risk_index ?? 0) >= 55 ? <StatusPill label="RISKY" toneKey="warning" />
          : <StatusPill label="SAFE" toneKey="success" />}
      </View>

      <View style={styles.body}>
        <Text style={styles.kicker}>{new Date(t.started_at).toLocaleString()}</Text>
        <Text style={styles.title}>{t.distance_km} km · {t.duration_min} min</Text>

        <GlassCard>
          <View style={styles.grid}>
            <Metric label="Top speed" value={`${Math.round(t.top_speed_kph)} km/h`} />
            <Metric label="Avg speed" value={`${Math.round(t.avg_speed_kph)} km/h`} />
            <Metric label="Risk index" value={t.risk_index} tone="brand" />
            <Metric label="Harsh brake" value={t.harsh_braking} />
            <Metric label="Harsh accel" value={t.harsh_acceleration} />
            <Metric label="Overspeed" value={t.overspeed_events} />
          </View>
        </GlassCard>

        {t.accident ? (
          <Pressable
            testID="jump-to-incident"
            onPress={() => router.push({ pathname: '/incident/[id]', params: { id: 'latest' } })}
          >
            <GlassCard style={{ borderColor: 'rgba(230,57,70,0.4)', borderWidth: 1 }}>
              <View style={styles.rowBetween}>
                <View>
                  <Text style={styles.section}>Crash detected during this ride</Text>
                  <Text style={styles.hint}>Tap to see full incident report</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
              </View>
            </GlassCard>
          </Pressable>
        ) : null}
      </View>
    </ScrollView>
  );
}
function Metric({ label, value, tone }: any) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{String(label).toUpperCase()}</Text>
      <Text style={[styles.metricValue, tone === 'brand' && { color: theme.color.brand }]}>{value}</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: theme.spacing.xl },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.surface2, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.color.borderStrong },
  body: { padding: theme.spacing.xl, gap: theme.spacing.md },
  kicker: { color: theme.color.onSurfaceMuted, fontSize: 12 },
  title: { color: '#fff', fontSize: 28, fontWeight: '800', letterSpacing: -0.5, marginBottom: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  metric: { width: '50%', paddingVertical: 10 },
  metricLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1 },
  metricValue: { color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  section: { color: '#fff', fontSize: 14, fontWeight: '700' },
  hint: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 4 },
});
