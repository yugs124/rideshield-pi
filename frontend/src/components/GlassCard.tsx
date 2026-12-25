import React from 'react';
import { StyleSheet, View, ViewProps, Platform } from 'react-native';
import { BlurView } from 'expo-blur';
import { theme } from '../theme';

type Props = ViewProps & {
  intensity?: number;
  tint?: 'dark' | 'light' | 'default';
  radius?: number;
  padded?: boolean;
};

export function GlassCard({
  children,
  intensity = 40,
  tint = 'dark',
  radius = theme.radius.lg,
  padded = true,
  style,
  ...rest
}: Props) {
  const inner = (
    <View style={[padded && styles.padded, { borderRadius: radius }]}>{children}</View>
  );
  if (Platform.OS === 'web') {
    return (
      <View
        {...rest}
        style={[
          styles.web,
          { borderRadius: radius, backgroundColor: 'rgba(26,26,33,0.72)' },
          style,
        ]}
      >
        {inner}
      </View>
    );
  }
  return (
    <View {...rest} style={[styles.wrap, { borderRadius: radius }, style]}>
      <BlurView
        intensity={intensity}
        tint={tint}
        style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
      />
      <View style={[StyleSheet.absoluteFill, styles.tint, { borderRadius: radius }]} />
      {inner}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.borderStrong,
  },
  web: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.borderStrong,
  },
  tint: {
    backgroundColor: 'rgba(20,20,26,0.55)',
  },
  padded: { padding: theme.spacing.lg },
});
