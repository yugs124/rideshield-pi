import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/src/components/GlassCard';
import { StatusPill } from '@/src/components/StatusPill';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

function fmtDate(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  } catch { return '—'; }
}

const FILTERS = ['All', 'Safe', 'Risky', 'Incidents'] as const;

export default function Rides() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [trips, setTrips] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<typeof FILTERS[number]>('All');

  const load = useCallback(async () => {
    try {
      const d = await api.rideHistory();
      setTrips(d.trips || []);
    } catch {}
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true); await load(); setLoading(false);
    })();
  }, [load]);

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const filtered = trips.filter((t) => {
    if (filter === 'All') return true;
    if (filter === 'Safe') return (t.risk_index ?? 0) < 40 && !t.accident;
    if (filter === 'Risky') return (t.risk_index ?? 0) >= 40 && !t.accident;
    if (filter === 'Incidents') return t.accident;
    return true;
  });

  if (loading) {
    return <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>;
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top + 12 }]} testID="rides-screen">
      <View style={styles.header}>
        <Text style={styles.title}>Ride history</Text>
        <Text style={styles.subtitle}>{trips.length} rides tracked</Text>
      </View>

      <View style={styles.filterRow}>
        <FlatList
          data={FILTERS}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyExtractor={(x) => x}
          contentContainerStyle={{ paddingHorizontal: theme.spacing.xl, gap: 8 }}
          renderItem={({ item }) => {
            const active = item === filter;
            return (
              <Pressable
                testID={`filter-${item.toLowerCase()}`}
                onPress={() => setFilter(item)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{item}</Text>
              </Pressable>
            );
          }}
        />
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(t) => t.trip_id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
        contentContainerStyle={{ padding: theme.spacing.xl, paddingBottom: 120, gap: theme.spacing.md }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="bicycle" size={40} color={theme.color.onSurfaceMuted} />
            <Text style={styles.emptyTitle}>No rides yet</Text>
            <Text style={styles.emptySub}>Seed demo data from the Dashboard to explore.</Text>
          </View>
        }
        renderItem={({ item }) => {
          const risky = (item.risk_index ?? 0) >= 55 || item.accident;
          return (
            <Pressable
              testID={`ride-${item.trip_id}`}
              onPress={() => router.push({ pathname: '/ride/[id]', params: { id: item.trip_id } })}
            >
              <GlassCard style={[styles.card, risky && styles.cardRisky]}>
                <View style={styles.rowBetween}>
                  <View>
                    <Text style={styles.date}>{fmtDate(item.started_at)}</Text>
                    <Text style={styles.metrics}>
                      {item.distance_km} km · {item.duration_min} min
                    </Text>
                  </View>
                  {item.accident ? (
                    <StatusPill label="INCIDENT" toneKey="error" icon="alert-circle" />
                  ) : risky ? (
                    <StatusPill label="RISKY" toneKey="warning" />
                  ) : (
                    <StatusPill label="SAFE" toneKey="success" />
                  )}
                </View>
                <View style={styles.statRow}>
                  <Stat label="Top" value={`${Math.round(item.top_speed_kph)} km/h`} />
                  <Stat label="Avg" value={`${Math.round(item.avg_speed_kph)} km/h`} />
                  <Stat label="Brake" value={`${item.harsh_braking}`} />
                  <Stat label="Accel" value={`${item.harsh_acceleration}`} />
                  <Stat label="Risk" value={`${item.risk_index}`} />
                </View>
              </GlassCard>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

function Stat({ label, value }: any) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface },
  header: { paddingHorizontal: theme.spacing.xl, marginBottom: theme.spacing.md },
  title: { color: '#fff', fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
  subtitle: { color: theme.color.onSurfaceMuted, marginTop: 4 },
  filterRow: { height: 56, justifyContent: 'center', marginBottom: theme.spacing.xs },
  chip: {
    height: 36, paddingHorizontal: 16, borderRadius: theme.radius.pill,
    backgroundColor: theme.color.surface2, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: theme.color.border, flexShrink: 0,
  },
  chipActive: { borderColor: theme.color.brand, backgroundColor: theme.color.brandSoft },
  chipText: { color: theme.color.onSurfaceMuted, fontSize: 13, fontWeight: '600' },
  chipTextActive: { color: theme.color.brand },
  card: { paddingVertical: theme.spacing.lg },
  cardRisky: { borderColor: 'rgba(230,57,70,0.35)', borderWidth: 1 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  date: { color: theme.color.onSurfaceMuted, fontSize: 12, letterSpacing: 0.4 },
  metrics: { color: '#fff', fontSize: 18, fontWeight: '700', marginTop: 4 },
  statRow: {
    flexDirection: 'row', marginTop: theme.spacing.md, paddingTop: theme.spacing.md,
    borderTopWidth: 1, borderTopColor: theme.color.divider,
  },
  statLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 0.6 },
  statValue: { color: '#fff', fontWeight: '700', marginTop: 4, fontSize: 13 },
  empty: { alignItems: 'center', paddingVertical: 60, gap: 8 },
  emptyTitle: { color: '#fff', fontSize: 18, fontWeight: '700', marginTop: 8 },
  emptySub: { color: theme.color.onSurfaceMuted, fontSize: 13 },
});
