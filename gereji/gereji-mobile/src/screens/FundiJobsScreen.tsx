import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import type { ServiceBookingSummary } from '@gulax/contracts';

export function FundiJobsScreen({
  bookings,
  onRefresh,
  onAccept,
  onCompleteDraft,
}: {
  bookings: ServiceBookingSummary[];
  onRefresh: () => void;
  onAccept: (bookingId: string) => void;
  onCompleteDraft: (bookingId: string) => void;
}) {
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Assigned Jobs &amp; Bookings</Text>
        <TouchableOpacity style={styles.refreshBtn} onPress={onRefresh}>
          <Text style={styles.refreshText}>Sync</Text>
        </TouchableOpacity>
      </View>

      {bookings.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No assigned bookings</Text>
          <Text style={styles.emptySub}>Assigned workshop or fundi jobs appear here.</Text>
        </View>
      ) : (
        bookings.map((b) => (
          <View key={b.id} style={styles.jobCard}>
            <View style={styles.headerRow}>
              <Text style={styles.jobNo}>{b.bookingNumber}</Text>
              <Text style={styles.badge}>{b.status}</Text>
            </View>
            <Text style={styles.assetTitle}>
              {b.assetName} · {b.permanentCode}
            </Text>
            <Text style={styles.meta}>
              {b.industryKey} · {b.customerName ?? 'Customer'}
            </Text>
            <View style={styles.actionsRow}>
              {(b.status === 'requested' || b.status === 'assigned') && (
                <TouchableOpacity style={styles.actionBtn} onPress={() => onAccept(b.id)}>
                  <Text style={styles.actionBtnText}>Accept Job</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => onCompleteDraft(b.id)}>
                <Text style={styles.secondaryBtnText}>Queue Progress Note</Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f8fafc' },
  body: { padding: 16, gap: 12 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 18, fontWeight: '700', color: '#0f172a' },
  refreshBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: '#e2e8f0' },
  refreshText: { fontSize: 12, fontWeight: '600', color: '#0f172a' },
  emptyCard: { backgroundColor: '#ffffff', padding: 20, borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0' },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: '#0f172a' },
  emptySub: { fontSize: 13, color: '#64748b', marginTop: 4 },
  jobCard: { backgroundColor: '#ffffff', padding: 14, borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', gap: 6 },
  jobNo: { fontSize: 13, fontWeight: '700', color: '#ea580c' },
  badge: { fontSize: 11, fontWeight: '600', color: '#0369a1', backgroundColor: '#e0f2fe', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  assetTitle: { fontSize: 15, fontWeight: '700', color: '#0f172a' },
  meta: { fontSize: 12, color: '#64748b' },
  actionsRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  actionBtn: { backgroundColor: '#ea580c', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  actionBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 12 },
  secondaryBtn: { backgroundColor: '#f1f5f9', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
  secondaryBtnText: { color: '#0f172a', fontWeight: '600', fontSize: 12 },
});
