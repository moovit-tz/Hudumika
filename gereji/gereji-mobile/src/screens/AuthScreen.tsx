import { View, Text, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';

export function AuthScreen({
  loading,
  error,
  onSignIn,
}: {
  loading: boolean;
  error: string | null;
  onSignIn: () => void;
}) {
  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.brand}>Gulax</Text>
        <Text style={styles.subtitle}>
          Field Service, Asset Passport &amp; Workshop Mobile Companion
        </Text>

        {error ? <Text style={styles.errorBox}>{error}</Text> : null}

        <TouchableOpacity
          style={[styles.primaryBtn, loading && styles.disabledBtn]}
          disabled={loading}
          onPress={onSignIn}
        >
          {loading ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.primaryBtnText}>Sign in with Ondi SSO</Text>
          )}
        </TouchableOpacity>

        <Text style={styles.caption}>
          Uses PKCE OAuth 2.1 verification against Hudumika Ondi. Tokens remain encrypted in device SecureStore.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: '#ffffff', borderRadius: 18, padding: 24, borderWidth: 1, borderColor: '#e2e8f0', gap: 14 },
  brand: { fontSize: 28, fontWeight: '800', color: '#0f172a' },
  subtitle: { fontSize: 14, color: '#475569', lineHeight: 20 },
  errorBox: { backgroundColor: '#fef2f2', color: '#b91c1c', padding: 12, borderRadius: 10, fontSize: 13 },
  primaryBtn: { backgroundColor: '#ea580c', borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  disabledBtn: { opacity: 0.6 },
  primaryBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 15 },
  caption: { fontSize: 12, color: '#64748b', lineHeight: 17 },
});
