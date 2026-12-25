import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../theme';

type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const tone: Record<Tone, { bg: string; fg: string }> = {
  success: { bg: 'rgba(42,157,143,0.14)', fg: theme.color.success },
  warning: { bg: 'rgba(233,196,106,0.14)', fg: theme.color.warning },
  error: { bg: 'rgba(230,57,70,0.14)', fg: theme.color.brand },
  info: { bg: 'rgba(69,123,157,0.15)', fg: theme.color.info },
  neutral: { bg: theme.color.surface3, fg: theme.color.onSurfaceMuted },
};

export function StatusPill({
  label,
  toneKey = 'neutral',
  icon,
  testID,
}: {
  label: string;
  toneKey?: Tone;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  testID?: string;
}) {
  const c = tone[toneKey];
  return (
    <View testID={testID} style={[styles.pill, { backgroundColor: c.bg }]}>
      {icon ? <Ionicons name={icon} size={12} color={c.fg} style={{ marginRight: 4 }} /> : null}
      <Text style={[styles.txt, { color: c.fg }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: theme.radius.pill,
    alignSelf: 'flex-start',
  },
  txt: { fontSize: 11, fontWeight: '600', letterSpacing: 0.5, textTransform: 'uppercase' },
});
