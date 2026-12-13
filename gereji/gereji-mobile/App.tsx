import { useState, useEffect, useMemo, useCallback } from 'react';
import { SafeAreaView, View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as WebBrowser from 'expo-web-browser';
import { makeRedirectUri } from 'expo-auth-session';
import {
  hasGulaxPermission,
  type ServiceBookingSummary,
  type ServiceReminderSummary,
} from '@gulax/contracts';
import { loadMobileEnv } from './src/config/env';
import {
  createPkcePair,
  discoverOndiEndpoints,
  exchangeOndiPkceCode,
  loadSession,
  MOBILE_ONDI_SCOPES,
  revokeAndSignOut,
  saveSession,
  type MobileOndiSession,
  type TokenStorage,
} from './src/auth/ondi-pkce';
import { OfflineSyncQueue } from './src/offline/sync-queue';
import { createMobileApiClients } from './src/api/gulax';
import type { MobilePassport } from './src/api/passport-map';
import { AuthScreen } from './src/screens/AuthScreen';
import { FundiJobsScreen } from './src/screens/FundiJobsScreen';
import { AssetPassportScreen } from './src/screens/AssetPassportScreen';
import { RemindersScreen } from './src/screens/RemindersScreen';

WebBrowser.maybeCompleteAuthSession();

const secureTokenStorage: TokenStorage = {
  getItem: SecureStore.getItemAsync,
  setItem: SecureStore.setItemAsync,
  deleteItem: SecureStore.deleteItemAsync,
};

type Tab = 'jobs' | 'passport' | 'reminders';

export default function App() {
  const env = useMemo(() => loadMobileEnv(), []);

  const [session, setSession] = useState<MobileOndiSession | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('jobs');
  const [bookings, setBookings] = useState<ServiceBookingSummary[]>([]);
  const [reminders, setReminders] = useState<ServiceReminderSummary[]>([]);
  const [passport, setPassport] = useState<MobilePassport | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [legacyQuarantined, setLegacyQuarantined] = useState(0);

  const queue = useMemo(
    () =>
      session
        ? new OfflineSyncQueue(AsyncStorage, { userId: session.userId, tenantId: session.tenantId })
        : null,
    [session],
  );

  const api = useMemo(
    () =>
      createMobileApiClients(
        env,
        async () => session?.accessToken ?? null,
        () => (session ? { userId: session.userId, tenantId: session.tenantId } : null),
      ),
    [env, session],
  );

  useEffect(() => {
    void loadSession(secureTokenStorage).then((saved) => {
      if (saved && saved.expiresAtSec > Math.floor(Date.now() / 1000)) {
        setSession(saved);
      }
    });
  }, []);

  const syncData = useCallback(async () => {
    if (!session || !queue) return;
    const moved = await queue.quarantineLegacyUnscopedDrafts();
    if (moved > 0) setLegacyQuarantined((prev) => prev + moved);
    await queue.flush(api.dispatchOfflineMutation);
    const items = await queue.list();
    setQueuedCount(items.filter((i) => i.status === 'queued' || i.status === 'syncing').length);
    setConflictCount(items.filter((i) => i.status === 'conflict').length);
    const [bRes, rRes] = await Promise.allSettled([api.listBookings(), api.listReminders()]);
    if (bRes.status === 'fulfilled') setBookings(bRes.value.bookings ?? []);
    if (rRes.status === 'fulfilled') setReminders(rRes.value.reminders ?? []);
  }, [api, queue, session]);

  useEffect(() => {
    setBookings([]);
    setReminders([]);
    setPassport(null);
    setQueuedCount(0);
    setConflictCount(0);
    if (session) void syncData();
  }, [session, syncData]);

  async function handleSignIn() {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const pkce = createPkcePair();
      const redirectUri = makeRedirectUri({ scheme: 'gulax', path: 'auth/callback' });
      const oidc = await discoverOndiEndpoints(env.ondiIssuer);
      const authUrl = `${oidc.authorization_endpoint}?${new URLSearchParams({
        response_type: 'code',
        client_id: env.ondiClientId,
        redirect_uri: redirectUri,
        scope: MOBILE_ONDI_SCOPES,
        state: pkce.state,
        code_challenge: pkce.challenge,
        code_challenge_method: pkce.challengeMethod,
      }).toString()}`;

      const res = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (res.type !== 'success' || !res.url) {
        setAuthError('Ondi sign-in cancelled');
        return;
      }
      const parsed = new URL(res.url);
      const code = parsed.searchParams.get('code');
      const returnedState = parsed.searchParams.get('state');
      if (!code || returnedState !== pkce.state) {
        throw new Error('Ondi state or authorization code mismatch');
      }
      const nextSession = await exchangeOndiPkceCode({
        config: env,
        code,
        codeVerifier: pkce.verifier,
        redirectUri,
      });
      await saveSession(secureTokenStorage, nextSession);
      setSession(nextSession);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleSignOut() {
    await revokeAndSignOut({ config: env, session, storage: secureTokenStorage });
    setSession(null);
    setBookings([]);
    setReminders([]);
    setPassport(null);
  }

  if (!session) {
    return <AuthScreen loading={authLoading} error={authError} onSignIn={() => void handleSignIn()} />;
  }

  const canSeeJobs =
    hasGulaxPermission(session.role, 'view:jobcards') ||
    hasGulaxPermission(session.role, 'manage:fundi_jobs') ||
    hasGulaxPermission(session.role, 'view:passport');

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topBar}>
        <View>
          <Text style={styles.topTitle}>Gulax Mobile</Text>
          <Text style={styles.topSub}>
            {session.name || session.email} · {session.role} · Queue: {queuedCount}
            {conflictCount > 0 ? ` · Conflicts: ${conflictCount}` : ''}
            {legacyQuarantined > 0 ? ` · Legacy quarantined: ${legacyQuarantined}` : ''}
          </Text>
        </View>
        <TouchableOpacity style={styles.signOutBtn} onPress={() => void handleSignOut()}>
          <Text style={styles.signOutText}>Sign out</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.content}>
        {tab === 'jobs' && canSeeJobs && (
          <FundiJobsScreen
            bookings={bookings}
            onRefresh={() => void syncData()}
            onAccept={(id) => {
              const target = bookings.find((b) => b.id === id);
              void api
                .transitionBooking(
                  id,
                  'accept',
                  { ...(target?.version != null ? { base_version: target.version } : {}) },
                  `mob-accept-${id}-${Date.now()}`,
                )
                .then(() => syncData());
            }}
            onCompleteDraft={(id) => {
              if (!queue) return;
              const target = bookings.find((b) => b.id === id);
              void queue
                .enqueue({
                  clientDraftId: `draft-${Date.now()}`,
                  requestKey: `mob-note-${id}-${Date.now()}`,
                  kind: 'evidence_note',
                  targetId: id,
                  baseVersion: target?.version ?? null,
                  payload: { action: 'record_evidence', notes: 'Field evidence note recorded offline' },
                })
                .then(() => syncData());
            }}
          />
        )}
        {tab === 'passport' && (
          <AssetPassportScreen
            passport={passport}
            onLookup={(id) => {
              if (!id) return;
              void api
                .getAssetPassport(id)
                .then((r) => setPassport(r.asset))
                .catch(() => {});
            }}
            onQueueMeterReading={(id, readingValue) => {
              // No unit, no reading: a guessed 'km' on an hours/cycles asset corrupts its schedule.
              if (!queue || !passport?.meterType) return;
              void queue
                .enqueue({
                  clientDraftId: `meter-${Date.now()}`,
                  requestKey: `mob-meter-${id}-${readingValue}-${Date.now()}`,
                  kind: 'meter_reading',
                  targetId: id,
                  baseVersion: passport?.version ?? null,
                  payload: {
                    reading_value: readingValue,
                    unit: passport.meterType,
                    source: 'manual',
                  },
                })
                .then(() => syncData());
            }}
          />
        )}
        {tab === 'reminders' && <RemindersScreen reminders={reminders} />}
      </View>

      <View style={styles.tabBar}>
        <TouchableOpacity style={styles.tabBtn} onPress={() => setTab('jobs')}>
          <Text style={tab === 'jobs' ? styles.tabActive : styles.tabText}>Jobs</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.tabBtn} onPress={() => setTab('passport')}>
          <Text style={tab === 'passport' ? styles.tabActive : styles.tabText}>Equipment</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.tabBtn} onPress={() => setTab('reminders')}>
          <Text style={tab === 'reminders' ? styles.tabActive : styles.tabText}>Reminders</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#ffffff' },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  topTitle: { fontSize: 16, fontWeight: '800', color: '#0f172a' },
  topSub: { fontSize: 11, color: '#64748b' },
  signOutBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#fee2e2' },
  signOutText: { fontSize: 12, fontWeight: '700', color: '#b91c1c' },
  content: { flex: 1 },
  tabBar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#e2e8f0', backgroundColor: '#ffffff' },
  tabBtn: { flex: 1, alignItems: 'center', paddingVertical: 12 },
  tabText: { fontSize: 13, color: '#64748b', fontWeight: '600' },
  tabActive: { fontSize: 13, color: '#ea580c', fontWeight: '800' },
});
