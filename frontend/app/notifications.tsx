import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/src/components/GlassCard';
import { StatusPill } from '@/src/components/StatusPill';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

const ICONS: any = {
  crash: 'alert-circle',
  geofence: 'location',
  weekly_report: 'sparkles',
  low_battery: 'battery-dead',
  device: 'hardware-chip',
};

export default function Notifications() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const d = await api.notifications();
    setItems(d.notifications || []);
  }, []);
  useEffect(() => { (async () => { setLoading(true); await load(); setLoading(false); })(); }, [load]);

  const onPressItem = async (n: any) => {
    if (!n.read) await api.markRead(n.notification_id);
    if (n.kind === 'crash' && n.meta?.incident_id) {
      router.push({ pathname: '/incident/[id]', params: { id: n.meta.incident_id } });
    } else if (n.kind === 'weekly_report') {
      router.push('/(tabs)/coach');
    }
    await load();
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + 12 }]} testID="notifications-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} style={styles.iconBtn}><Ionicons name="chevron-back" size={18} color="#fff" /></Pressable>
        <Text style={styles.title}>Notifications</Text>
        <View style={{ width: 40 }} />
      </View>
      {loading ? <ActivityIndicator color={theme.color.brand} /> : (
        <FlatList
          data={items}
          keyExtractor={(n) => n.notification_id}
          contentContainerStyle={{ padding: theme.spacing.xl, gap: 10, paddingBottom: 40 }}
          ListEmptyComponent={<Text style={styles.empty}>No notifications yet.</Text>}
          renderItem={({ item }) => (
            <Pressable testID={`notif-${item.notification_id}`} onPress={() => onPressItem(item)}>
              <GlassCard style={!item.read ? styles.unread : undefined}>
                <View style={styles.row}>
                  <View style={[styles.icon, item.kind === 'crash' && styles.iconAlert]}>
                    <Ionicons name={ICONS[item.kind] || 'information-circle'} size={18} color={item.kind === 'crash' ? theme.color.brand : '#fff'} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.titleRow}>
                      <Text style={styles.name}>{item.title}</Text>
                      {!item.read ? <StatusPill label="NEW" toneKey="error" /> : null}
                    </View>
                    <Text style={styles.sub}>{item.body}</Text>
                    <Text style={styles.time}>{new Date(item.created_at).toLocaleString()}</Text>
                  </View>
                </View>
              </GlassCard>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', paddingHorizontal: theme.spacing.xl, marginBottom: 12, alignItems: 'center', justifyContent: 'space-between' },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.surface2, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.color.borderStrong },
  title: { color: '#fff', fontSize: 20, fontWeight: '800' },
  empty: { color: theme.color.onSurfaceMuted, textAlign: 'center', marginTop: 40 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.surface3, alignItems: 'center', justifyContent: 'center' },
  iconAlert: { backgroundColor: theme.color.brandSoft },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { color: '#fff', fontSize: 15, fontWeight: '700', flex: 1 },
  sub: { color: theme.color.onSurfaceDim, fontSize: 13, marginTop: 4 },
  time: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: 6 },
  unread: { borderColor: 'rgba(230,57,70,0.35)', borderWidth: 1 },
});
