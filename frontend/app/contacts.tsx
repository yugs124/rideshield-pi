import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View, Modal, KeyboardAvoidingView, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/src/components/GlassCard';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function Contacts() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [rel, setRel] = useState('');
  const [prio, setPrio] = useState('1');

  const load = useCallback(async () => {
    const d = await api.contacts();
    setContacts(d.contacts || []);
  }, []);

  useEffect(() => { (async () => { setLoading(true); await load(); setLoading(false); })(); }, [load]);

  const openNew = () => {
    setEditing(null); setName(''); setPhone(''); setRel(''); setPrio(String(contacts.length + 1)); setOpen(true);
  };
  const openEdit = (c: any) => {
    setEditing(c); setName(c.name); setPhone(c.phone); setRel(c.relationship); setPrio(String(c.priority)); setOpen(true);
  };
  const save = async () => {
    const payload = { name, phone, relationship: rel, priority: parseInt(prio) || 1 };
    if (editing) await api.updateContact(editing.contact_id, payload);
    else await api.createContact(payload);
    setOpen(false);
    await load();
  };
  const remove = async (id: string) => {
    await api.deleteContact(id);
    await load();
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 12 }]} testID="contacts-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.iconBtn}><Ionicons name="chevron-back" size={18} color="#fff" /></Pressable>
        <Text style={styles.title}>Emergency contacts</Text>
        <Pressable testID="add-contact-btn" onPress={openNew} style={styles.iconBtn}><Ionicons name="add" size={20} color="#fff" /></Pressable>
      </View>
      {loading ? <ActivityIndicator color={theme.color.brand} /> : (
        <FlatList
          data={contacts.sort((a, b) => a.priority - b.priority)}
          keyExtractor={(c) => c.contact_id}
          contentContainerStyle={{ padding: theme.spacing.xl, gap: 12, paddingBottom: 40 }}
          ListEmptyComponent={<Text style={styles.empty}>No contacts yet. Tap + to add.</Text>}
          renderItem={({ item }) => (
            <GlassCard>
              <View style={styles.row}>
                <View style={styles.avatar}><Text style={styles.avT}>{item.priority}</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{item.name}</Text>
                  <Text style={styles.sub}>{item.relationship} · {item.phone}</Text>
                </View>
                <Pressable testID={`edit-${item.contact_id}`} onPress={() => openEdit(item)} style={styles.smallBtn}><Ionicons name="create-outline" size={16} color="#fff" /></Pressable>
                <Pressable testID={`del-${item.contact_id}`} onPress={() => remove(item.contact_id)} style={styles.smallBtn}><Ionicons name="trash-outline" size={16} color={theme.color.brand} /></Pressable>
              </View>
            </GlassCard>
          )}
        />
      )}
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.modalWrap}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{editing ? 'Edit contact' : 'New contact'}</Text>
            <Input placeholder="Name" value={name} onChangeText={setName} testID="contact-name-input" />
            <Input placeholder="Phone (e.g. +91...)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" testID="contact-phone-input" />
            <Input placeholder="Relationship" value={rel} onChangeText={setRel} testID="contact-rel-input" />
            <Input placeholder="Priority (1=highest)" value={prio} onChangeText={setPrio} keyboardType="number-pad" testID="contact-prio-input" />
            <View style={styles.modalActions}>
              <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => setOpen(false)}><Text style={{ color: '#fff', fontWeight: '600' }}>Cancel</Text></Pressable>
              <Pressable testID="save-contact-btn" style={[styles.btn, styles.btnPrimary]} onPress={save}><Text style={{ color: '#fff', fontWeight: '700' }}>Save</Text></Pressable>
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
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.brandSoft, alignItems: 'center', justifyContent: 'center' },
  avT: { color: theme.color.brand, fontWeight: '800' },
  name: { color: '#fff', fontSize: 15, fontWeight: '700' },
  sub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  smallBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface3 },
  modalWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' },
  modalCard: { backgroundColor: theme.color.surface2, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: theme.spacing.xl, gap: 12 },
  modalTitle: { color: '#fff', fontSize: 20, fontWeight: '800', marginBottom: 6 },
  input: { backgroundColor: theme.color.surface3, borderRadius: 12, padding: 14, color: '#fff', fontSize: 15, borderWidth: 1, borderColor: theme.color.border },
  modalActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
  btn: { flex: 1, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: theme.color.surface3 },
  btnPrimary: { backgroundColor: theme.color.brand },
});
