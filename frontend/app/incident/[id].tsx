import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { GlassCard } from '@/src/components/GlassCard';
import { StatusPill } from '@/src/components/StatusPill';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function IncidentScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [inc, setInc] = useState<any>(null);
  const [contacts, setContacts] = useState<any[]>([]);
  const [medical, setMedical] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [i, c, m] = await Promise.all([
          id === 'latest' ? api.incidentLatest() : api.incident(String(id)),
          api.contacts(),
          api.medical(),
        ]);
        setInc(i);
        setContacts(c.contacts || []);
        setMedical(m);
      } catch {}
      setLoading(false);
    })();
  }, [id]);

  if (loading) return <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>;
  if (!inc) return (
    <View style={styles.center}>
      <Ionicons name="alert-circle" size={40} color={theme.color.onSurfaceMuted} />
      <Text style={styles.emptyText}>Incident not found</Text>
    </View>
  );

  const sev = String(inc.severity || '').toLowerCase();
  const sevColor = sev === 'critical' ? theme.color.brand : sev === 'high' ? theme.color.amber : theme.color.info;

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }} testID="incident-screen">
      <View style={[styles.hero, { paddingTop: insets.top + 8 }]}>
        <LinearGradient
          colors={[`${sevColor}55`, 'rgba(12,12,15,0.85)', theme.color.surface]}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.headerRow}>
          <Pressable testID="incident-back" onPress={() => router.back()} style={styles.iconBtn}>
            <Ionicons name="chevron-back" size={18} color="#fff" />
          </Pressable>
          <StatusPill
            label={`SEVERITY · ${sev.toUpperCase()}`}
            toneKey={sev === 'critical' ? 'error' : sev === 'high' ? 'warning' : 'info'}
            icon="alert"
          />
        </View>
        <Text style={styles.kicker}>INCIDENT ID</Text>
        <Text style={styles.incId} testID="incident-id">{inc.incident_id}</Text>
        <Text style={styles.timestamp}>{new Date(inc.timestamp).toLocaleString()}</Text>
        <Pressable
          testID="incident-maps-link"
          style={styles.mapsRow}
          onPress={() => Linking.openURL(inc.maps_link)}
        >
          <Ionicons name="navigate" size={14} color={theme.color.brand} />
          <Text style={styles.mapsText}>
            {inc.latitude?.toFixed(4)}, {inc.longitude?.toFixed(4)} — Open in Maps
          </Text>
        </Pressable>
      </View>

      <View style={styles.body}>
        <View style={styles.grid}>
          <Metric label="Peak G" value={inc.peak_g_force} />
          <Metric label="Roll angle" value={`${inc.roll_angle_deg}°`} />
          <Metric label="Pre-impact" value={`${Math.round(inc.pre_impact_speed_kph)} km/h`} />
          <Metric label="Impact energy" value={`${(inc.impact_energy_j / 1000).toFixed(1)} kJ`} />
          <Metric label="Down duration" value={`${inc.down_duration_s}s`} />
          <Metric label="Orientation" value={inc.orientation} />
          <Metric label="Risk index" value={inc.risk_index} tone="brand" />
          <Metric label="Brake / Accel" value={`${inc.harsh_braking_flag ? '⚠' : '·'} / ${inc.harsh_acceleration_flag ? '⚠' : '·'}`} />
        </View>

        <GlassCard>
          <Text style={styles.section}>Automated response</Text>
          <StatusRow label="SMS" state={inc.status?.sms} />
          <StatusRow label="Emergency call" state={inc.status?.call} />
          <StatusRow label="Push notification" state={inc.status?.push} />
          <StatusRow label="GPS lock" state={inc.status?.gps} />
          <StatusRow label="Network" state={inc.status?.network} />
        </GlassCard>

        <GlassCard>
          <Text style={styles.section}>Incident timeline</Text>
          {(inc.timeline || []).map((e: any, i: number) => (
            <View key={i} style={styles.timelineRow}>
              <View style={styles.timelineDot} />
              <View style={{ flex: 1 }}>
                <Text style={styles.tlEvent}>{e.event}</Text>
                <Text style={styles.tlDetail}>{e.detail}</Text>
                <Text style={styles.tlTime}>{new Date(e.t).toLocaleTimeString()}</Text>
              </View>
            </View>
          ))}
        </GlassCard>

        <GlassCard>
          <Text style={styles.section}>Medical profile</Text>
          <KV k="Blood group" v={medical?.blood_group || '—'} />
          <KV k="Allergies" v={medical?.allergies || '—'} />
          <KV k="Conditions" v={medical?.conditions || '—'} />
          <KV k="Organ donor" v={medical?.organ_donor ? 'Yes' : 'No'} />
          {medical?.notes ? <KV k="Notes" v={medical.notes} /> : null}
        </GlassCard>

        <GlassCard>
          <Text style={styles.section}>Emergency contacts</Text>
          {contacts.length === 0 ? (
            <Text style={styles.hint}>No contacts configured.</Text>
          ) : (
            contacts.map((c) => (
              <Pressable
                key={c.contact_id}
                onPress={() => Linking.openURL(`tel:${c.phone}`)}
                style={styles.contactRow}
              >
                <View style={styles.contactAvatar}>
                  <Text style={styles.contactAv}>{c.name?.[0]}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.contactName}>{c.name}</Text>
                  <Text style={styles.contactSub}>{c.relationship} · {c.phone}</Text>
                </View>
                <Ionicons name="call" size={18} color={theme.color.brand} />
              </Pressable>
            ))
          )}
        </GlassCard>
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
function StatusRow({ label, state }: any) {
  const s = String(state || 'pending').toLowerCase();
  const tone = ['sent', 'placed', 'locked', '4g', '5g', 'ok'].includes(s) ? 'success'
    : ['failed'].includes(s) ? 'error' : 'info';
  return (
    <View style={styles.statusRow}>
      <Text style={styles.statusRowLabel}>{label}</Text>
      <StatusPill label={String(state || '—').toUpperCase()} toneKey={tone as any} />
    </View>
  );
}
function KV({ k, v }: any) {
  return (
    <View style={styles.kvRow}>
      <Text style={styles.kvK}>{k}</Text>
      <Text style={styles.kvV}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface, gap: 8 },
  emptyText: { color: theme.color.onSurfaceMuted },
  hero: { paddingHorizontal: theme.spacing.xl, paddingBottom: theme.spacing.xl },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.color.borderStrong },
  kicker: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1.4, fontWeight: '700', marginTop: 8 },
  incId: { color: '#fff', fontSize: 22, fontWeight: '800', marginTop: 4 },
  timestamp: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 6 },
  mapsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: theme.spacing.md },
  mapsText: { color: theme.color.brand, fontSize: 13, fontWeight: '600' },
  body: { paddingHorizontal: theme.spacing.xl, gap: theme.spacing.md },
  grid: {
    flexDirection: 'row', flexWrap: 'wrap', backgroundColor: theme.color.surface2,
    borderRadius: theme.radius.lg, padding: theme.spacing.md, borderWidth: 1, borderColor: theme.color.borderStrong,
  },
  metric: { width: '50%', padding: theme.spacing.sm, gap: 4 },
  metricLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1 },
  metricValue: { color: '#fff', fontSize: 20, fontWeight: '800', letterSpacing: -0.4 },
  section: { color: '#fff', fontSize: 14, fontWeight: '700', letterSpacing: 0.3, marginBottom: theme.spacing.md },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderTopWidth: 1, borderTopColor: theme.color.divider },
  statusRowLabel: { color: '#fff', fontSize: 14 },
  timelineRow: { flexDirection: 'row', gap: 12, paddingVertical: 8 },
  timelineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.color.brand, marginTop: 6 },
  tlEvent: { color: '#fff', fontSize: 14, fontWeight: '600' },
  tlDetail: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  tlTime: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: 4 },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.color.divider },
  kvK: { color: theme.color.onSurfaceMuted, fontSize: 13 },
  kvV: { color: '#fff', fontSize: 13, fontWeight: '600', maxWidth: '60%', textAlign: 'right' },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.color.divider },
  contactAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.color.brandSoft, alignItems: 'center', justifyContent: 'center' },
  contactAv: { color: theme.color.brand, fontWeight: '800' },
  contactName: { color: '#fff', fontSize: 14, fontWeight: '700' },
  contactSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  hint: { color: theme.color.onSurfaceMuted, fontSize: 13 },
});
