import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/src/components/GlassCard';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function Geofences() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [name, setName] = useState('');
  const [lat, setLat] = useState(''); const [lon, setLon] = useState(''); const [rad, setRad] = useState('300');

  const load = useCallback(async () => {
    const d = await api.geofences();
    setItems(d.geofences || []);
  }, []);

  useEffect(() => { (async () => { setLoading(true); await load(); setLoading(false); })(); }, [load]);

  const openNew = () => { setEditing(null); setName(''); setLat(''); setLon(''); setRad('300'); setOpen(true); };
  const openEdit = (g: any) => { setEditing(g); setName(g.name); setLat(String(g.latitude)); setLon(String(g.longitude)); setRad(String(g.radius_m)); setOpen(true); };
  const save = async () => {
    const payload = { name, latitude: parseFloat(lat), longitude: parseFloat(lon), radius_m: parseFloat(rad) || 300, notify_entry: true, notify_exit: true };
    if (editing) await api.updateGeofence(editing.geofence_id, payload);
    else await api.createGeofence(payload);
    setOpen(false); await load();
  };
  const remove = async (id: string) => { await api.deleteGeofence(id); await load(); };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 12 }]} testID="geofences-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.iconBtn}><Ionicons name="chevron-back" size={18} color="#fff" /></Pressable>
        <Text style={styles.title}>Geofences</Text>
        <Pressable testID="add-geofence-btn" onPress={openNew} style={styles.iconBtn}><Ionicons name="add" size={20} color="#fff" /></Pressable>
      </View>
      {loading ? <ActivityIndicator color={theme.color.brand} /> : (
        <FlatList
          data={items}
          keyExtractor={(g) => g.geofence_id}
          contentContainerStyle={{ padding: theme.spacing.xl, gap: 12, paddingBottom: 40 }}
          ListEmptyComponent={<Text style={styles.empty}>No geofences yet. Add Home, Office, etc.</Text>}
          renderItem={({ item }) => (
            <GlassCard>
              <View style={styles.row}>
                <View style={styles.icon}><Ionicons name="location" size={16} color="#fff" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{item.name}</Text>
                  <Text style={styles.sub}>{item.latitude.toFixed(4)}, {item.longitude.toFixed(4)} · {item.radius_m}m radius</Text>
                </View>
                <Pressable testID={`edit-gf-${item.geofence_id}`} onPress={() => openEdit(item)} style={styles.smallBtn}><Ionicons name="create-outline" size={16} color="#fff" /></Pressable>
                <Pressable testID={`del-gf-${item.geofence_id}`} onPress={() => remove(item.geofence_id)} style={styles.smallBtn}><Ionicons name="trash-outline" size={16} color={theme.color.brand} /></Pressable>
              </View>
            </GlassCard>
          )}
        />
      )}
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalWrap}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{editing ? 'Edit geofence' : 'New geofence'}</Text>
            <Input placeholder="Name (Home, Office…)" value={name} onChangeText={setName} testID="gf-name" />
            <Input placeholder="Latitude" value={lat} onChangeText={setLat} keyboardType="decimal-pad" testID="gf-lat" />
            <Input placeholder="Longitude" value={lon} onChangeText={setLon} keyboardType="decimal-pad" testID="gf-lon" />
            <Input placeholder="Radius (m)" value={rad} onChangeText={setRad} keyboardType="number-pad" testID="gf-rad" />
            <View style={styles.modalActions}>
              <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => setOpen(false)}><Text style={{ color: '#fff', fontWeight: '600' }}>Cancel</Text></Pressable>
              <Pressable testID="save-gf-btn" style={[styles.btn, styles.btnPrimary]} onPress={save}><Text style={{ color: '#fff', fontWeight: '700' }}>Save</Text></Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
function Input(props: any) {
  return <TextInput {...props} placeholderTextColor={theme.color.onSurfaceMuted} style={styles.input} />;
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', paddingHorizontal: theme.spacing.xl, marginBottom: 12, alignItems: 'center', justifyContent: 'space-between' },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.surface2, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.color.borderStrong },
  title: { color: '#fff', fontSize: 20, fontWeight: '800' },
  empty: { color: theme.color.onSurfaceMuted, textAlign: 'center', marginTop: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.brandSoft, alignItems: 'center', justifyContent: 'center' },
  name: { color: '#fff', fontSize: 15, fontWeight: '700' },
  sub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  smallBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface3 },
  modalWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  modalCard: { backgroundColor: theme.color.surface2, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: theme.spacing.xl, gap: 12 },
  modalTitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  input: { backgroundColor: theme.color.surface3, borderRadius: 12, padding: 14, color: '#fff', fontSize: 15, borderWidth: 1, borderColor: theme.color.border },
  modalActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
  btn: { flex: 1, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: theme.color.surface3 },
  btnPrimary: { backgroundColor: theme.color.brand },
});
