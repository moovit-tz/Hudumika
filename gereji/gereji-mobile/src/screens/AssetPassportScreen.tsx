import { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import { TRUST_LEVEL_LABELS } from '@gulax/contracts';
import { meterLabel, type MobilePassport } from '../api/passport-map';

export function AssetPassportScreen({
  passport,
  onLookup,
  onQueueMeterReading,
}: {
  passport: MobilePassport | null;
  onLookup: (assetId: string) => void;
  onQueueMeterReading: (assetId: string, reading: number) => void;
}) {
  const [assetQuery, setAssetQuery] = useState('');
  const [meterInput, setMeterInput] = useState('');

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
      <Text style={styles.title}>Equipment service record</Text>
      <View style={styles.row}>
        <TextInput
          style={styles.input}
          placeholder="Equipment ID"
          value={assetQuery}
          onChangeText={setAssetQuery}
        />
        <TouchableOpacity style={styles.primaryBtn} onPress={() => onLookup(assetQuery.trim())}>
          <Text style={styles.primaryBtnText}>Load</Text>
        </TouchableOpacity>
      </View>

      {passport ? (
        <View style={styles.card}>
          <Text style={styles.assetTitle}>{passport.name}</Text>
          <Text style={styles.meta}>
            {[passport.permanentCode, passport.registration, passport.assetClass].filter(Boolean).join(' · ')}
          </Text>
          <Text style={styles.meta}>
            {passport.meterType
              ? `Meter: ${passport.currentMeter ?? '—'} ${meterLabel(passport.meterType)}`
              : 'Meter type not recorded for this asset'}
          </Text>
          {passport.highestTrustLevel && (
            <Text style={styles.trust}>
              Highest Claim Trust: {passport.highestTrustLevel} ({TRUST_LEVEL_LABELS[passport.highestTrustLevel]})
            </Text>
          )}

          {passport.meterType ? (
          <View style={styles.meterBox}>
            <Text style={styles.label}>Submit meter reading (queues safely offline)</Text>
            <View style={styles.row}>
              <TextInput
                style={styles.input}
                placeholder={`New reading (${meterLabel(passport.meterType)})`}
                value={meterInput}
                onChangeText={setMeterInput}
              />
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => {
                  const val = Number(meterInput);
                  if (Number.isFinite(val) && val > 0) {
                    onQueueMeterReading(passport.id, val);
                    setMeterInput('');
                  }
                }}
              >
                <Text style={styles.primaryBtnText}>Record</Text>
              </TouchableOpacity>
            </View>
          </View>
          ) : (
            <Text style={styles.warn}>
              Readings can’t be recorded until the workshop sets how this asset is metered (km, hours or cycles).
            </Text>
          )}
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.meta}>Look up an authorized vehicle, generator, boat, aircraft, or AC unit to see its service record and record meter readings.</Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: '#f8fafc' },
  body: { padding: 16, gap: 12 },
  title: { fontSize: 18, fontWeight: '700', color: '#0f172a' },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { flex: 1, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13 },
  primaryBtn: { backgroundColor: '#ea580c', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  primaryBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  card: { backgroundColor: '#ffffff', padding: 16, borderRadius: 14, borderWidth: 1, borderColor: '#e2e8f0', gap: 8 },
  assetTitle: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  meta: { fontSize: 13, color: '#475569' },
  trust: { fontSize: 12, fontWeight: '600', color: '#047857', backgroundColor: '#ecfdf5', padding: 8, borderRadius: 8 },
  meterBox: { marginTop: 8, gap: 6 },
  label: { fontSize: 12, fontWeight: '600', color: '#334155' },
  warn: { fontSize: 12, fontWeight: '600', color: '#92400e', backgroundColor: '#fffbeb', padding: 8, borderRadius: 8 },
});
