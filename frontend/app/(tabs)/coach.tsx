import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { GlassCard } from '@/src/components/GlassCard';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

function levelColor(l: string) {
  if (l === 'excellent') return theme.color.success;
  if (l === 'good') return '#87C7B8';
  if (l === 'moderate') return theme.color.amber;
  return theme.color.brand;
}

export default function Coach() {
  const insets = useSafeAreaInsets();
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (refresh = false) => {
    try {
      const d = await api.weeklyReport(refresh);
      setReport(d);
    } catch {}
  }, []);

  useEffect(() => {
    (async () => { setLoading(true); await load(); setLoading(false); })();
  }, [load]);

  const onRegenerate = async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  };

  if (loading) {
    return <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>;
  }

  // Real empty state — no fabricated recommendations when there is no data.
  if (report?.empty) {
    return (
      <ScrollView
        testID="coach-empty"
        style={styles.container}
        contentContainerStyle={{ paddingBottom: 140, paddingTop: insets.top + 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRegenerate} tintColor="#fff" />}
      >
        <View style={styles.header}>
          <Text style={styles.kicker}>WEEKLY AI COACH</Text>
          <Text style={styles.title}>Your safety debrief</Text>
        </View>
        <View style={{ paddingHorizontal: theme.spacing.xl }}>
          <GlassCard style={{ alignItems: 'center', paddingVertical: 40 }}>
            <Ionicons name="analytics" size={40} color={theme.color.onSurfaceMuted} />
            <Text style={[styles.section, { marginTop: 12, textAlign: 'center' }]}>
              Not enough riding data yet
            </Text>
            <Text style={{ color: theme.color.onSurfaceMuted, textAlign: 'center', marginTop: 6 }}>
              Once your RideShield Pi records rides this week, Gemini will generate personalized insights.
            </Text>
          </GlassCard>
        </View>
      </ScrollView>
    );
  }

  const m = report?.metrics || {};
  const lc = levelColor(report?.risk_level || 'moderate');

  return (
    <ScrollView
      testID="coach-screen"
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 140, paddingTop: insets.top + 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRegenerate} tintColor="#fff" />}
    >
      <View style={styles.header}>
        <Text style={styles.kicker}>WEEKLY AI COACH</Text>
        <Text style={styles.title}>Your safety debrief</Text>
      </View>

      <View style={{ paddingHorizontal: theme.spacing.xl }}>
        <View style={styles.scoreCard}>
          <LinearGradient
            colors={[`${lc}22`, 'transparent']}
            style={StyleSheet.absoluteFill}
          />
          <Text style={styles.scoreLabel}>SAFETY SCORE</Text>
          <Text style={[styles.scoreBig, { color: lc }]} testID="coach-score">
            {report?.safety_score == null ? '—' : report.safety_score}
          </Text>
          <View style={[styles.levelPill, { backgroundColor: `${lc}22`, borderColor: `${lc}66` }]}>
            <Text style={[styles.levelText, { color: lc }]}>
              {(report?.risk_level || '').toUpperCase()}
            </Text>
          </View>
          <Text style={styles.summary}>{report?.summary}</Text>
        </View>

        <GlassCard style={styles.metricsCard}>
          <Text style={styles.section}>This week</Text>
          <View style={styles.grid}>
            <MetricItem icon="bicycle" label="Trips" value={m.trips} />
            <MetricItem icon="speedometer" label="Distance" value={`${m.total_distance_km} km`} />
            <MetricItem icon="flash" label="Top" value={`${m.top_speed_kph} km/h`} />
            <MetricItem icon="analytics" label="Avg" value={`${m.avg_speed_kph} km/h`} />
            <MetricItem icon="warning" label="Harsh brake" value={m.harsh_braking} />
            <MetricItem icon="trending-up" label="Harsh accel" value={m.harsh_acceleration} />
            <MetricItem icon="speedometer" label="Overspeed" value={m.overspeed_events} tone="brand" />
            <MetricItem icon="alert-circle" label="Incidents" value={m.incidents} tone={m.incidents ? 'brand' : undefined} />
          </View>
        </GlassCard>

        <GlassCard>
          <Text style={styles.section}>Insights</Text>
          <InsightRow icon="location" label="Dangerous route" value={report?.dangerous_route || 'N/A'} />
          <InsightRow icon="alert" label="Frequent mistake" value={report?.frequent_mistake || 'N/A'} />
          <InsightRow
            icon="bulb"
            label="Improvement"
            value={report?.improvement_summary || 'Keep it up!'}
          />
        </GlassCard>

        <GlassCard>
          <Text style={styles.section}>Personalized recommendations</Text>
          {(report?.recommendations || []).map((r: string, i: number) => (
            <View key={i} style={styles.recRow}>
              <View style={styles.recNum}><Text style={styles.recNumText}>{i + 1}</Text></View>
              <Text style={styles.recText}>{r}</Text>
            </View>
          ))}
        </GlassCard>

        <Pressable
          testID="regenerate-coach-btn"
          onPress={onRegenerate}
          style={styles.regenBtn}
          disabled={refreshing}
        >
          {refreshing ? (
            <ActivityIndicator color={theme.color.brand} />
          ) : (
            <>
              <Ionicons name="refresh" size={16} color={theme.color.brand} />
              <Text style={styles.regenText}>Regenerate with Gemini</Text>
            </>
          )}
        </Pressable>
        <Text style={styles.hint}>
          Powered by Google Gemini. Backend-only key — never exposed to app.
        </Text>
      </View>
    </ScrollView>
  );
}

function MetricItem({ icon, label, value, tone }: any) {
  return (
    <View style={styles.metric}>
      <Ionicons name={icon} size={16} color={tone === 'brand' ? theme.color.brand : theme.color.onSurfaceMuted} />
      <Text style={styles.metricValue}>{value ?? '—'}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function InsightRow({ icon, label, value }: any) {
  return (
    <View style={styles.insightRow}>
      <View style={styles.insightIcon}><Ionicons name={icon} size={14} color="#fff" /></View>
      <View style={{ flex: 1 }}>
        <Text style={styles.insightLabel}>{label}</Text>
        <Text style={styles.insightValue}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface },
  header: { paddingHorizontal: theme.spacing.xl, marginBottom: theme.spacing.md },
  kicker: { color: theme.color.brand, fontSize: 10, letterSpacing: 2, fontWeight: '700' },
  title: { color: '#fff', fontSize: 30, fontWeight: '800', letterSpacing: -0.6, marginTop: 4 },
  scoreCard: {
    borderRadius: theme.radius.lg, padding: theme.spacing.xl,
    borderWidth: 1, borderColor: theme.color.borderStrong,
    backgroundColor: theme.color.surface2, alignItems: 'center', overflow: 'hidden',
    marginBottom: theme.spacing.md,
  },
  scoreLabel: { color: theme.color.onSurfaceMuted, fontSize: 11, letterSpacing: 1.4, fontWeight: '600' },
  scoreBig: { fontSize: 96, fontWeight: '900', letterSpacing: -4, marginTop: 4 },
  levelPill: {
    paddingHorizontal: 14, paddingVertical: 6, borderRadius: theme.radius.pill, borderWidth: 1,
  },
  levelText: { fontSize: 12, letterSpacing: 1.4, fontWeight: '700' },
  summary: { color: theme.color.onSurfaceDim, fontSize: 14, lineHeight: 22, marginTop: theme.spacing.md, textAlign: 'center' },
  metricsCard: { marginBottom: theme.spacing.md },
  section: { color: '#fff', fontSize: 14, fontWeight: '700', letterSpacing: 0.3, marginBottom: theme.spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  metric: { width: '25%', paddingVertical: 10, alignItems: 'flex-start', gap: 4 },
  metricValue: { color: '#fff', fontSize: 18, fontWeight: '800' },
  metricLabel: { color: theme.color.onSurfaceMuted, fontSize: 11 },
  insightRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.color.divider },
  insightIcon: {
    width: 32, height: 32, borderRadius: 16, backgroundColor: theme.color.surface3,
    alignItems: 'center', justifyContent: 'center',
  },
  insightLabel: { color: theme.color.onSurfaceMuted, fontSize: 11, letterSpacing: 0.5 },
  insightValue: { color: '#fff', fontSize: 14, fontWeight: '600', marginTop: 2 },
  recRow: { flexDirection: 'row', gap: 12, paddingVertical: 10, alignItems: 'flex-start' },
  recNum: {
    width: 24, height: 24, borderRadius: 12, backgroundColor: theme.color.brandSoft,
    alignItems: 'center', justifyContent: 'center', marginTop: 2,
  },
  recNumText: { color: theme.color.brand, fontWeight: '800', fontSize: 12 },
  recText: { flex: 1, color: theme.color.onSurfaceDim, lineHeight: 20 },
  regenBtn: {
    marginTop: theme.spacing.md, height: 48, borderRadius: theme.radius.md,
    backgroundColor: theme.color.brandSoft, borderColor: theme.color.brandGlow, borderWidth: 1,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  regenText: { color: theme.color.brand, fontWeight: '700' },
  hint: { color: theme.color.onSurfaceMuted, fontSize: 11, textAlign: 'center', marginTop: 10 },
});
