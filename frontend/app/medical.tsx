import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, KeyboardAvoidingView, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/src/components/GlassCard';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function Medical() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [blood, setBlood] = useState('');
  const [allergies, setAllergies] = useState('');
  const [conds, setConds] = useState('');
  const [notes, setNotes] = useState('');
  const [donor, setDonor] = useState(false);

  const load = useCallback(async () => {
    const m = await api.medical();
    setBlood(m.blood_group || ''); setAllergies(m.allergies || '');
    setConds(m.conditions || ''); setNotes(m.notes || ''); setDonor(!!m.organ_donor);
  }, []);

  useEffect(() => { (async () => { setLoading(true); await load(); setLoading(false); })(); }, [load]);

  const save = async () => {
    setSaving(true);
    await api.updateMedical({ blood_group: blood, allergies, conditions: conds, notes, organ_donor: donor });
    setSaving(false);
  };

  if (loading) return <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
      <ScrollView style={styles.container} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: 60 }} testID="medical-screen">
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.iconBtn}><Ionicons name="chevron-back" size={18} color="#fff" /></Pressable>
          <Text style={styles.title}>Medical profile</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={{ padding: theme.spacing.xl, gap: 12 }}>
          <GlassCard>
            <Text style={styles.label}>BLOOD GROUP</Text>
            <TextInput testID="blood-input" style={styles.input} value={blood} onChangeText={setBlood} placeholder="e.g. O+" placeholderTextColor={theme.color.onSurfaceMuted} />
            <Text style={styles.label}>ALLERGIES</Text>
            <TextInput testID="allergies-input" style={styles.input} value={allergies} onChangeText={setAllergies} placeholder="Penicillin, peanuts…" placeholderTextColor={theme.color.onSurfaceMuted} />
            <Text style={styles.label}>MEDICAL CONDITIONS</Text>
            <TextInput testID="conditions-input" style={styles.input} value={conds} onChangeText={setConds} placeholder="Asthma, diabetes…" placeholderTextColor={theme.color.onSurfaceMuted} />
            <Text style={styles.label}>NOTES</Text>
            <TextInput
              testID="notes-input" style={[styles.input, { height: 100 }]} value={notes}
              onChangeText={setNotes} placeholder="Anything first responders should know…"
              placeholderTextColor={theme.color.onSurfaceMuted} multiline
            />
            <View style={styles.donorRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.donorTitle}>Organ donor</Text>
                <Text style={styles.donorHint}>Included with incident dispatch.</Text>
              </View>
              <Switch testID="donor-toggle" value={donor} onValueChange={setDonor} trackColor={{ true: theme.color.brand }} />
            </View>
          </GlassCard>
          <Pressable testID="save-medical-btn" onPress={save} style={styles.primaryBtn} disabled={saving}>
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Save medical profile</Text>}
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', paddingHorizontal: theme.spacing.xl, marginBottom: 12, alignItems: 'center', justifyContent: 'space-between' },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.surface2, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.color.borderStrong },
  title: { color: '#fff', fontSize: 20, fontWeight: '800' },
  label: { color: theme.color.onSurfaceMuted, fontSize: 10, letterSpacing: 1.2, marginTop: 12, marginBottom: 6 },
  input: { backgroundColor: theme.color.surface3, borderRadius: 12, padding: 14, color: '#fff', fontSize: 15, borderWidth: 1, borderColor: theme.color.border },
  donorRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: theme.color.divider },
  donorTitle: { color: '#fff', fontSize: 15, fontWeight: '700' },
  donorHint: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  primaryBtn: { height: 52, borderRadius: 14, backgroundColor: theme.color.brand, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontWeight: '800', fontSize: 15 },
});
