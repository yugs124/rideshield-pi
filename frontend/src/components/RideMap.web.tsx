import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../theme';

export function RideMap({ latitude, longitude }: { latitude: number; longitude: number; speedKph: number }) {
  return (
    <View style={styles.fallback}>
      <Ionicons name="map" size={48} color={theme.color.onSurfaceMuted} />
      <Text style={styles.txt}>Map available on iOS / Android</Text>
      <Text style={styles.coord}>{latitude.toFixed(4)}, {longitude.toFixed(4)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surface2, gap: 8 },
  txt: { color: theme.color.onSurfaceMuted, fontSize: 14 },
  coord: { color: theme.color.onSurfaceDim, fontSize: 13, fontFamily: 'monospace' },
});
