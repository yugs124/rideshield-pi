import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { Platform, StyleSheet, View } from 'react-native';
import { useAuth } from '@/src/auth/AuthContext';
import { theme } from '@/src/theme';

export default function TabsLayout() {
  const { loading } = useAuth();
  if (loading) return null;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: true,
        tabBarActiveTintColor: theme.color.brand,
        tabBarInactiveTintColor: theme.color.onSurfaceMuted,
        tabBarLabelStyle: { fontSize: 10, fontWeight: '600', letterSpacing: 0.4 },
        tabBarStyle: {
          position: 'absolute',
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: theme.color.borderStrong,
          backgroundColor: Platform.OS === 'web' ? 'rgba(12,12,15,0.94)' : 'transparent',
          elevation: 0,
          height: 78,
          paddingTop: 8,
          paddingBottom: 20,
        },
        tabBarBackground:
          Platform.OS !== 'web'
            ? () => (
                <View style={StyleSheet.absoluteFill}>
                  <BlurView intensity={60} tint="dark" style={StyleSheet.absoluteFill} />
                  <View
                    style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(12,12,15,0.6)' }]}
                  />
                </View>
              )
            : undefined,
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Home',
          tabBarIcon: ({ color }) => <Ionicons name="speedometer" size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="live"
        options={{
          title: 'Live',
          tabBarIcon: ({ color }) => <Ionicons name="navigate-circle" size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="rides"
        options={{
          title: 'Rides',
          tabBarIcon: ({ color }) => <Ionicons name="list" size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="coach"
        options={{
          title: 'Coach',
          tabBarIcon: ({ color }) => <Ionicons name="sparkles" size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Device',
          tabBarIcon: ({ color }) => <Ionicons name="hardware-chip" size={22} color={color} />,
        }}
      />
    </Tabs>
  );
}
