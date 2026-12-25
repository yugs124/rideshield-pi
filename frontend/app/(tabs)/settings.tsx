import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/src/components/GlassCard';
import { StatusPill } from '@/src/components/StatusPill';
import { useAuth } from '@/src/auth/AuthContext';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

const dash = '—';

export default function Settings() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { user, signOut } = useAuth();
  const [paired, setPaired] = useState(false);
  const [device, setDevice] = useState<any>(null);
  const [state, setState] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [impact, setImpact] = useState('');
  const [roll, setRoll] = useState('');
  const [downS, setDownS] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingCmd, setPendingCmd] = useState<any | null>(null);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [pairModal, setPairModal] = useState(false);
  const [confirmModal, setConfirmModal] = useState<null | 'sms' | 'call'>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.deviceStatus();
      setPaired(!!r.paired);
      setDevice(r.device);
      setState(r.state);
      if (r.device?.thresholds) {
        setImpact(String(r.device.thresholds.impact_g ?? ''));
        setRoll(String(r.device.thresholds.roll_angle_deg ?? ''));
        setDownS(String(r.device.thresholds.down_seconds ?? ''));
      }
    } catch {}
  }, []);

  useEffect(() => {
    (async () => { setLoading(true); await load(); setLoading(false); })();
  }, [load]);

  const flashToast = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 3500);
  };

  const openPair = async () => {
    setPairCode(null);
    setPairModal(true);
    try {
      const r = await api.pairInit();
      setPairCode(r.code);
    } catch (e: any) {
      flashToast('Could not create pairing code');
      setPairModal(false);
    }
  };

  const pollCommand = async (id: string, timeoutMs = 15000): Promise<any> => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const c = await api.commandStatus(id);
      if (c.status === 'acked' || c.status === 'failed') return c;
      await new Promise((r) => setTimeout(r, 1500));
    }
    return { status: 'timeout' };
  };

  const saveThresholds = async () => {
    setSaving(true);
    try {
      const r = await api.updateThresholds({
        impact_g: parseFloat(impact) || 6.5,
        roll_angle_deg: parseFloat(roll) || 60,
        down_seconds: parseFloat(downS) || 8,
      });
      setPendingCmd(r);
      flashToast('Waiting for Pi to confirm…');
      const result = await pollCommand(r.command_id);
      if (result.status === 'acked') flashToast('Pi confirmed new thresholds ✓');
      else if (result.status === 'failed') flashToast('Pi rejected thresholds ✗');
      else flashToast('Pi is offline. Will apply when it reconnects.');
      await load();
    } finally {
      setSaving(false);
      setPendingCmd(null);
    }
  };

  const runTest = async (kind: 'sms' | 'call') => {
    setConfirmModal(null);
    try {
      const r = await (kind === 'sms' ? api.testSms() : api.testCall());
      flashToast(`Test ${kind.toUpperCase()} queued, waiting on Pi…`);
      const result = await pollCommand(r.command_id, 25000);
      if (result.status === 'acked') flashToast(`Pi confirmed test ${kind.toUpperCase()} ✓`);
      else if (result.status === 'failed') flashToast(`Test ${kind.toUpperCase()} failed on Pi`);
      else flashToast(`Test ${kind.toUpperCase()} timed out (Pi offline?)`);
    } catch (e: any) {
      flashToast(String(e?.message || e));
    }
  };

  if (loading) {
    return <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>;
  }

  return (
    <ScrollView
      testID="settings-screen"
      style={styles.container}
      contentContainerStyle={{ paddingBottom: 140, paddingTop: insets.top + 12 }}
    >
      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{user?.name?.[0] || '?'}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{user?.name}</Text>
          <Text style={styles.email}>{user?.email}</Text>
        </View>
      </View>

      <View style={styles.body}>
        <GlassCard>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={styles.section}>Device</Text>
              <Text style={styles.deviceName}>{paired ? device?.name : 'No device paired'}</Text>
              <Text style={styles.hint}>
                {paired
                  ? `Firmware ${device?.firmware || dash} · Last sync ${state?.updated_at
                      ? new Date(state.updated_at).toLocaleString() : dash}`
                  : 'Pair your RideShield Pi to see real-time device state.'}
              </Text>
            </View>
            {paired ? (
              <StatusPill
                label={state?.online ? 'ONLINE' : 'OFFLINE'}
                toneKey={state?.online ? 'success' : 'error'}
              />
            ) : null}
          </View>
          {paired ? (
            <View style={styles.statusGrid}>
              <Cell icon="location" label="GPS" value={state?.gps_status || 'no fix'} />
              <Cell icon="cellular" label="SIM" value={state?.sim_status} />
              <Cell icon="wifi" label="NET" value={state?.network} />
              <Cell icon="battery-half" label="BAT"
                    value={state?.battery != null ? `${state.battery}%` : dash} />
            </View>
          ) : (
            <Pressable testID="pair-device-btn" onPress={openPair} style={styles.pairBtn}>
              <Ionicons name="hardware-chip" size={16} color={theme.color.brand} />
              <Text style={styles.pairText}>Pair a new device</Text>
            </Pressable>
          )}
        </GlassCard>

        {paired && (
          <GlassCard>
            <Text style={styles.section}>Crash detection thresholds</Text>
            <Field label="Peak G-force" value={impact} onChangeText={setImpact} suffix="g" testID="threshold-g" />
            <Field label="Roll angle" value={roll} onChangeText={setRoll} suffix="°" testID="threshold-roll" />
            <Field label="Down duration" value={downS} onChangeText={setDownS} suffix="s" testID="threshold-down" />
            {device?.pending_thresholds ? (
              <Text style={styles.pendingHint}>Waiting for Pi acknowledgement…</Text>
            ) : null}
            <Pressable
              testID="save-thresholds-btn"
              onPress={saveThresholds}
              style={styles.primaryBtn}
              disabled={saving}
            >
              {saving ? <ActivityIndicator color="#fff" /> : (
                <Text style={styles.primaryBtnText}>Save & wait for Pi</Text>
              )}
            </Pressable>
          </GlassCard>
        )}

        {paired && (
          <GlassCard>
            <Text style={styles.section}>Diagnostics (SIM7600G-H)</Text>
            <Row icon="chatbubble-ellipses" label="Send real test SMS"
                 testID="test-sms-btn"
                 onPress={() => setConfirmModal('sms')} />
            <Row icon="call" label="Place real test emergency call"
                 testID="test-call-btn"
                 onPress={() => setConfirmModal('call')} />
            <Text style={styles.hint}>
              These commands are relayed to the Pi over a signed channel. The Pi actually sends
              the SMS / places the call via the SIM7600G-H.
            </Text>
          </GlassCard>
        )}

        <GlassCard>
          <Text style={styles.section}>Profile & safety</Text>
          <Row icon="people" label="Emergency contacts" onPress={() => router.push('/contacts')} testID="nav-contacts" />
          <Row icon="medkit" label="Medical profile" onPress={() => router.push('/medical')} testID="nav-medical" />
          <Row icon="location" label="Geofences" onPress={() => router.push('/geofences')} testID="nav-geofences" />
          <Row icon="notifications" label="Notifications" onPress={() => router.push('/notifications')} testID="nav-notifications" />
        </GlassCard>

        <Pressable testID="signout-btn-settings" onPress={signOut} style={styles.dangerBtn}>
          <Ionicons name="log-out-outline" size={16} color={theme.color.brand} />
          <Text style={styles.dangerText}>Sign out</Text>
        </Pressable>
      </View>

      {/* Pairing modal */}
      <Modal visible={pairModal} transparent animationType="fade" onRequestClose={() => setPairModal(false)}>
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Pair a RideShield Pi</Text>
            <Text style={styles.modalSub}>
              Enter this 8-character code on the Pi within 10 minutes:
            </Text>
            <View style={styles.codeBox}>
              {pairCode ? <Text style={styles.codeText} testID="pair-code">{pairCode}</Text>
                        : <ActivityIndicator color={theme.color.brand} />}
            </View>
            <Text style={styles.modalHint}>
              On the Pi: <Text style={{ fontFamily: 'monospace' }}>python rideshield_pi.py pair --code {pairCode || 'XXXXXXXX'} --backend &lt;URL&gt;</Text>
            </Text>
            <Pressable
              testID="pair-close-btn"
              onPress={async () => { setPairModal(false); await load(); }}
              style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Confirm modal for real SMS/call */}
      <Modal visible={confirmModal !== null} transparent animationType="fade"
             onRequestClose={() => setConfirmModal(null)}>
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {confirmModal === 'sms' ? 'Send real test SMS?' : 'Place real test call?'}
            </Text>
            <Text style={styles.modalSub}>
              This will use your Pi's SIM7600G-H to actually {confirmModal === 'sms'
                ? 'send an SMS to your priority emergency contact.'
                : 'place a phone call to your priority emergency contact.'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
              <Pressable
                testID="confirm-cancel"
                onPress={() => setConfirmModal(null)}
                style={[styles.primaryBtn, { flex: 1, backgroundColor: theme.color.surface3 }]}>
                <Text style={styles.primaryBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                testID="confirm-ok"
                onPress={() => confirmModal && runTest(confirmModal)}
                style={[styles.primaryBtn, { flex: 1 }]}>
                <Text style={styles.primaryBtnText}>Yes, send</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {toast ? (
        <View style={[styles.toast, { bottom: insets.bottom + 90 }]} pointerEvents="none">
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

function Cell({ icon, label, value }: any) {
  return (
    <View style={styles.cell}>
      <Ionicons name={icon} size={14} color={theme.color.onSurfaceMuted} />
      <Text style={styles.cellLabel}>{label}</Text>
      <Text style={styles.cellValue}>{String(value || dash).toUpperCase()}</Text>
    </View>
  );
}
function Field({ label, value, onChangeText, suffix, testID }: any) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.fieldInner}>
        <TextInput
          testID={testID}
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          keyboardType="decimal-pad"
          placeholder="0"
          placeholderTextColor={theme.color.onSurfaceMuted}
        />
        <Text style={styles.suffix}>{suffix}</Text>
      </View>
    </View>
  );
}
function Row({ icon, label, onPress, testID }: any) {
  return (
    <Pressable testID={testID} onPress={onPress} style={styles.row}>
      <View style={styles.rowIcon}><Ionicons name={icon} size={16} color="#fff" /></View>
      <Text style={styles.rowLabel}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={theme.color.onSurfaceMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface },
  header: {
    paddingHorizontal: theme.spacing.xl, flexDirection: 'row', alignItems: 'center',
    gap: theme.spacing.md, marginBottom: theme.spacing.lg,
  },
  avatar: {
    width: 48, height: 48, borderRadius: 24, backgroundColor: theme.color.brandSoft,
    borderWidth: 1, borderColor: theme.color.brandGlow, alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { color: theme.color.brand, fontWeight: '800', fontSize: 20 },
  name: { color: '#fff', fontSize: 20, fontWeight: '700' },
  email: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 2 },
  body: { paddingHorizontal: theme.spacing.xl, gap: theme.spacing.md },
  section: { color: '#fff', fontSize: 14, fontWeight: '700', letterSpacing: 0.3, marginBottom: theme.spacing.sm },
  deviceName: { color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 4 },
  hint: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: 4 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  statusGrid: { flexDirection: 'row', marginTop: theme.spacing.md, paddingTop: theme.spacing.md, borderTopWidth: 1, borderTopColor: theme.color.divider },
  cell: { flex: 1, gap: 2 },
  cellLabel: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1, marginTop: 4 },
  cellValue: { color: '#fff', fontSize: 12, fontWeight: '600' },
  pairBtn: {
    marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(230,57,70,0.10)', borderWidth: 1, borderColor: 'rgba(230,57,70,0.4)',
    borderRadius: theme.radius.md, paddingVertical: 12, justifyContent: 'center',
  },
  pairText: { color: theme.color.brand, fontWeight: '600', fontSize: 13 },
  field: { marginBottom: theme.spacing.md },
  fieldLabel: { color: theme.color.onSurfaceMuted, fontSize: 11, letterSpacing: 0.5, marginBottom: 6 },
  fieldInner: {
    flexDirection: 'row', alignItems: 'center', height: 48,
    backgroundColor: theme.color.surface3, borderRadius: theme.radius.md, paddingHorizontal: 14,
    borderWidth: 1, borderColor: theme.color.border,
  },
  input: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '600' },
  suffix: { color: theme.color.onSurfaceMuted, fontSize: 14, marginLeft: 8 },
  pendingHint: { color: theme.color.amber, fontSize: 12, marginBottom: 8 },
  primaryBtn: {
    height: 48, borderRadius: theme.radius.md, backgroundColor: theme.color.brand,
    alignItems: 'center', justifyContent: 'center',
  },
  primaryBtnText: { color: '#fff', fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: theme.color.divider },
  rowIcon: {
    width: 32, height: 32, borderRadius: 16, backgroundColor: theme.color.surface3, alignItems: 'center', justifyContent: 'center',
  },
  rowLabel: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '600' },
  dangerBtn: {
    marginTop: theme.spacing.md, height: 48, borderRadius: theme.radius.md,
    backgroundColor: theme.color.brandSoft, borderColor: theme.color.brandGlow, borderWidth: 1,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  dangerText: { color: theme.color.brand, fontWeight: '700' },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard: {
    backgroundColor: theme.color.surface2, borderRadius: theme.radius.lg,
    borderWidth: 1, borderColor: theme.color.borderStrong, padding: 24, width: '100%', maxWidth: 420,
  },
  modalTitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  modalSub: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 8, lineHeight: 20 },
  modalHint: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: 12, marginBottom: 16 },
  codeBox: {
    marginTop: 20, marginBottom: 4, paddingVertical: 18,
    backgroundColor: 'rgba(230,57,70,0.10)', borderRadius: theme.radius.md,
    borderWidth: 1, borderColor: 'rgba(230,57,70,0.35)',
    alignItems: 'center', justifyContent: 'center',
  },
  codeText: { color: theme.color.brand, fontSize: 32, fontWeight: '900', letterSpacing: 4, fontFamily: 'monospace' },
  toast: {
    position: 'absolute', left: 16, right: 16,
    backgroundColor: theme.color.surface3, borderColor: theme.color.borderStrong, borderWidth: 1,
    borderRadius: theme.radius.md, padding: 14, alignItems: 'center',
  },
  toastText: { color: '#fff', fontSize: 13, fontWeight: '600' },
});
