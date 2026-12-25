import { Redirect } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAuth } from '@/src/auth/AuthContext';
import { theme } from '@/src/theme';

export default function Index() {
  const { user, loading } = useAuth();
  if (loading || !user) {
    return (
      <View style={styles.wrap} testID="auth-loading">
        <ActivityIndicator color={theme.color.brand} size="large" />
      </View>
    );
  }
  return <Redirect href="/(tabs)/dashboard" />;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.color.surface, alignItems: 'center', justifyContent: 'center' },
});
