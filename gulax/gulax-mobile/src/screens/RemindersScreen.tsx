import { View, Text, ScrollView, StyleSheet } from 'react-native';
import type { ServiceReminderSummary } from '@gulax/contracts';

export function RemindersScreen({ reminders }: { reminders: ServiceReminderSummary[] }) {
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
      <Text style={styles.title}>Service &amp; Renewal Reminders</Text>
      {reminders.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.meta}>No upcoming or overdue reminders in your scope.</Text>
        </View>
      ) : (
        reminders.map((r) => (
          <View key={r.id} style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.asset}>{r.assetName}</Text>
              <Text style={styles.badge}>{r.reminderKind}</Text>
            </View>
            <Text style={styles.reason}>{r.triggerReason}</Text>
            <Text style={styles.meta}>
              Channel: {r.channel} · Status: {r.deliveryState} · Reading: {r.triggerReading} {r.triggerUnit}
            </Text>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f8fafc' },
  body: { padding: 16, gap: 10 },
  title: { fontSize: 18, fontWeight: '700', color: '#0f172a' },
  card: { backgroundColor: '#ffffff', padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', gap: 6 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  asset: { fontSize: 15, fontWeight: '700', color: '#0f172a' },
  badge: { fontSize: 11, fontWeight: '700', color: '#b45309', backgroundColor: '#fef3c7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  reason: { fontSize: 13, color: '#334155' },
  meta: { fontSize: 12, color: '#64748b' },
});
