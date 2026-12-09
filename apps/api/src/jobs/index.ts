import { Queue, Worker, QueueEvents } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { runRiskScanJob } from './risk-scan.job.js';
import { runDailyStatusJob } from './daily-status.job.js';
import { sweepStaleCheckIns, sweepStaleClockSessions } from '../services/time-entry.service.js';
import { runMissingDocReminderJob } from './reminder.job.js';
import { runComplyRenewalJob, runComplyExpiryReminderJob } from './comply-renewal.job.js';
import { runEquipmentReminderJob } from './project-equipment-reminders.job.js';
import { runTRAZReportJob } from './tra-zreport.job.js';
import { runSupportRulesJob } from './support-rules.job.js';
import { runGpswoxSyncJob } from './gpswox-sync.job.js';
import { runWorkflowCommQueueJob } from './workflow-comm.job.js';
import { runStudioOutboxJob } from './studio-outbox.job.js';
import { runSealLedgerAnchorJob, runSealLedgerAnchorConfirmationSweepJob } from './seal-ledger-anchor.job.js';
import { runDeclarationLedgerAnchorJob, runDeclarationLedgerAnchorConfirmationSweepJob } from './declaration-ledger-anchor.job.js';
import { runOnsiteDeploymentSyncJob } from './onsite-deployment-sync.job.js';
import { runOnsiteUptimeJob, runOnsiteSslSweepJob, runOnsiteServerReachabilityJob } from './onsite-uptime.job.js';
import { runWorkflowLearningJob } from './workflow-learning.job.js';
import { runCloudTrashExpiryJob } from './cloud-trash-expiry.job.js';
import { runDataProductsJob } from '../services/data-products/runs.js';
import { runPendingSignupsExpiryJob } from './pending-signups-expiry.job.js';
import { runCloudStorageMaintenanceJob } from './cloud-storage-maintenance.job.js';
import { runSubscriptionBillingJob } from './subscription-billing.job.js';
import { runOnsiteBackupJob } from './onsite-backup.job.js';
import { runAccountingOutboxJob } from '../services/accounting-outbox.service.js';
import { runMailOutboxJob } from './mail-outbox.job.js';
import { runZentraOutboxJob } from '../services/zentra-outbox.service.js';
import { runZentraRetentionJob } from '../services/zentra-event.service.js';
import { evaluateZentraTelemetryGaps } from '../services/zentra-risk.service.js';
import { runPulseCampaignJob } from '../services/pulse-campaigns.service.js';
import { runPulseJourneyJob } from '../services/pulse-journeys.service.js';
import { runPulseSocialJob } from '../routes/pulse-social.routes.js';
import { runPulseAdsJob } from '../routes/pulse-ads.routes.js';
import { runPulseAbmJob } from '../services/pulse-abm.service.js';
import { runAxisLifecycleJob } from '../services/axis-lifecycle.service.js';
import { runImapTicketIngestJob } from './imap-ticket-ingest.job.js';
import { runImapEmailIngestJob } from './imap-email-ingest.job.js';
import { runScheduledEmailSendJob } from './scheduled-email-send.job.js';
import { runFinanceDocumentFilingJob } from './finance-document-filing.job.js';
import { runSanctionsSyncJob } from './sanctions-sync.job.js';
import { runDailyShipmentReportJob } from './daily-shipment-report.job.js';
import { runSignExpiryJob } from './sign-expiry.job.js';
import { runSignReminderJob } from './sign-reminder.job.js';
import { runSignAnchorConfirmJob } from './sign-anchor-confirm.job.js';
import { runSignAnchorStampJob } from './sign-anchor-stamp.job.js';
import { runNotesReminderJob } from './notes-reminder.job.js';
import { runTaskReminderJob } from './task-reminder.job.js';
import { runContactBirthdayReminderJob } from './contact-birthday-reminder.job.js';
import { runAppRemindersJob } from './app-reminders.job.js';
import { runCmsScheduledPublishJob } from './cms-scheduled-publish.job.js';
import { runNotesPurgeJob } from './notes-purge.job.js';
import { runCmsTrashPurgeJob } from './cms-trash-purge.job.js';
import { runCalendarReminderJob } from './calendar-reminder.job.js';
import { runCalendarExternalSyncJob } from './calendar-external-sync.job.js';
import { runSmsOutboxJob } from './sms-outbox.job.js';
import { runRecurringDocumentsJob } from './recurring-documents.job.js';
import { runTaskRecurrenceJob } from './task-recurrence.job.js';
import { runFixedAssetDepreciationJob } from './fixed-asset-depreciation.job.js';
import { runFxRateSyncJob } from './fx-rate-sync.job.js';
import { runMeetingDurationLimitJob } from './meeting-duration-limit.job.js';
import { runMetricAlertsJob } from './metric-alerts.job.js';
import { runDataQualityJob } from './data-quality.job.js';
import { runSignForensicVerifyJob, runSignForensicJobCleanupJob } from './sign-forensic-verify.job.js';
import { runAgentApprovalExpiryJob } from './agent-approval-expiry.job.js';
import { runDocumentRetentionJob } from './document-retention.job.js';
import { exclusive, runExclusive } from '../lib/job-lock.js';

/**
 * Real registry of every background job this file actually schedules —
 * name + the real repeat config below it (not the invented "last run"/
 * "duration" rows Platform Settings ▸ Cron Jobs used to hardcode). Read by
 * superadmin.routes.ts's GET /jobs. isJobSchedulingConnected() reports
 * whether BullMQ/Redis is live right now; when it isn't, every job below
 * still runs via the setInterval fallback in startIntervalFallback() —
 * except the four Onsite monitors flagged below, which today are wired
 * into the fallback path only and have no BullMQ repeat registration of
 * their own (a real gap in this file, not something this registry should
 * paper over by claiming otherwise).
 */
export const JOB_REGISTRY: { name: string; schedule: string; fallbackOnly?: boolean }[] = [
  { name: 'Risk Scans', schedule: 'Every 15 minutes' },
  { name: 'SLA Escalation & Status Automation', schedule: 'Every 15 minutes' },
  { name: 'Metric Alert Evaluation', schedule: 'Every 15 minutes' },
  { name: 'Data Quality Checks', schedule: 'Daily at 03:30' },
  { name: 'Missing Document Reminders', schedule: 'Every 24 hours' },
  { name: 'Daily Status Automation', schedule: 'Daily at 08:00' },
  { name: 'Stale Check-in Sweep', schedule: 'Hourly, 5 past' },
  { name: 'Compliance Renewal Reminders', schedule: 'Daily at 08:00' },
  { name: 'Workflow Learning', schedule: 'Daily at 04:00' },
  { name: 'Compliance Expiry Reminders', schedule: 'Daily at 08:00' },
  { name: 'Cloud Trash Expiry', schedule: 'Daily at 02:00' },
  { name: 'Data Products (dataset runs, scheduled refreshes, retention)', schedule: 'Every 10 minutes' },
  { name: 'Pending Signups Expiry', schedule: 'Daily at 02:15' },
  { name: 'Onsite Config Backup', schedule: 'Daily at 03:00' },
  { name: 'TRA Z-Report Submission', schedule: 'Daily at 00:05' },
  { name: 'Sanctions List Sync (OFAC/UN)', schedule: 'Daily at 05:00' },
  { name: 'Daily Shipment Report', schedule: 'Daily at 21:00 EAT' },
  { name: 'Recurring Bills & Invoices Generation', schedule: 'Daily at 06:00' },
  { name: 'Task Recurrence', schedule: 'Daily at 06:00' },
  { name: 'Fixed Asset Depreciation', schedule: 'Monthly, 1st at 02:00' },
  { name: 'FX Rate Sync', schedule: 'Daily at 05:30' },
  { name: 'Sign Envelope Expiry Sweep', schedule: 'Daily at 06:00' },
  { name: 'Sign Reminder', schedule: 'Daily at 09:00' },
  { name: 'Sign Anchor Confirmation', schedule: 'Every hour' },
  { name: 'Sign Anchor Stamp (OpenTimestamps)', schedule: 'Every 15 minutes' },
  { name: 'Notes Reminders', schedule: 'Every 5 minutes' },
  { name: 'Notes Trash Purge', schedule: 'Daily at 02:30' },
  { name: 'Calendar Reminders', schedule: 'Every 5 minutes' },
  { name: 'Calendar External Sync', schedule: 'Every 15 minutes' },
  { name: 'Contact Birthday Reminders', schedule: 'Daily at 08:00' },
  { name: 'CMS Scheduled Publish', schedule: 'Every 5 minutes' },
  { name: 'GPSWOX Fleet Sync', schedule: 'Every 2 minutes' },
  { name: 'Workflow Auto-Comms', schedule: 'Every 2 minutes' },
  { name: 'SEAL Ledger Anchor (Bitcoin)', schedule: 'Daily' },
  { name: 'SEAL Anchor Confirmation Sweep', schedule: 'Every hour' },
  { name: 'Declaration Ledger Anchor (Bitcoin)', schedule: 'Daily' },
  { name: 'Declaration Anchor Confirmation Sweep', schedule: 'Every hour' },
  { name: 'Finance Accounting Sync Outbox', schedule: 'Every 1 minute' },
  { name: 'Mail Outbox Sweep', schedule: 'Every 1 minute' },
  { name: 'SMS Outbox Sweep', schedule: 'Every 1 minute' },
  { name: 'IMAP Ticket Ingest', schedule: 'Every 3 minutes' },
  { name: 'IMAP Email Ingest', schedule: 'Every 3 minutes' },
  { name: 'Scheduled Email Send / Undo Window', schedule: 'Every 15 seconds' },
  { name: 'Meeting Duration Limit Sweep', schedule: 'Every 1 minute' },
  { name: 'Digital Execution Seal — Forensic Verify Queue', schedule: 'Every 10 seconds' },
  { name: 'Digital Execution Seal — Forensic Job Cleanup', schedule: 'Every hour' },
  { name: 'Onsite Deployment Sync', schedule: 'Every 1 minute', fallbackOnly: true },
  { name: 'Onsite Uptime Monitors', schedule: 'Every 1 minute', fallbackOnly: true },
  { name: 'Onsite Server Reachability', schedule: 'Every 1 minute', fallbackOnly: true },
  { name: 'Onsite SSL Certificate Sweep', schedule: 'Every 6 hours', fallbackOnly: true },
  { name: 'Agent Approval Expiry Sweep', schedule: 'Every hour' },
  { name: 'Document Retention Enforcement', schedule: 'Daily at 04:30' },
];

let redisConnection: Redis | null = null;
let riskQueue: Queue | null = null;
let reminderQueue: Queue | null = null;
let gpswoxQueue: Queue | null = null;
let workflowCommQueue: Queue | null = null;
let sealAnchorQueue: Queue | null = null;
let declarationAnchorQueue: Queue | null = null;
let mailOutboxQueue: Queue | null = null;
let accountingOutboxQueue: Queue | null = null;
let imapTicketQueue: Queue | null = null;
let imapEmailQueue: Queue | null = null;
let scheduledEmailSendQueue: Queue | null = null;
let financeDocFilingQueue: Queue | null = null;
let smsOutboxQueue: Queue | null = null;
let meetingDurationQueue: Queue | null = null;
let signForensicVerifyQueue: Queue | null = null;

/**
 * Initializes BullMQ or falls back to in-memory intervals if Redis is not running
 */
/** Whether BullMQ/Redis is actually connected right now — the real signal
 *  for "is scheduling backed by persistent, distributed queues" vs. the
 *  setInterval fallback (superadmin.routes.ts's GET /jobs). */
export function isJobSchedulingConnected(): boolean {
  return !!redisConnection;
}

export async function bootstrapJobs(): Promise<void> {
  console.log('🔄 Bootstrapping background jobs...');

  try {
    // Attempt Redis connection.
    //
    // retryStrategy returns null so a dead Redis fails once and stays failed.
    // The default strategy reconnects forever, which is what produced a
    // "connected" event followed by an endless ECONNRESET storm from BullMQ
    // workers built against a socket that was already gone.
    redisConnection = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 2000,
      retryStrategy: () => null,
      enableOfflineQueue: false,
    });

    // Handle Redis errors gracefully — only log once, then fall back
    let redisErrorHandled = false;
    redisConnection.on('error', (err: any) => {
      if (!redisErrorHandled) {
        redisErrorHandled = true;
        console.warn('⚠️ Redis not available, using in-memory interval fallback (no Redis/BullMQ in dev).');
        redisConnection?.disconnect();
        redisConnection = null;
        // Shut down anything already built against that connection. Without
        // this the workers keep retrying forever behind the fallback, which is
        // both pointless and how the process used to die.
        stopBullMQ().catch(() => { /* already gone */ });
        startIntervalFallback();
      }
    });

    // 'ready' plus an actual PING, not 'connect'. 'connect' fires on the TCP
    // handshake alone — the socket can be accepted and then dropped, which is
    // exactly what happened here: the log said "Connected to Redis", six
    // queues and six workers were built against it, and the whole API then
    // died on the reconnect storm. A server that answers PING is one BullMQ
    // can actually be built on.
    redisConnection.on('ready', () => {
      redisConnection?.ping()
        .then(() => redisConnection?.info('server'))
        .then((info) => {
          if (!redisConnection) return;
          // BullMQ refuses Redis older than 5.0, and it throws that refusal from
          // inside its own init where no listener can catch it, so an old Redis
          // (e.g. the 3.0 Windows build) killed the whole API at startup. Check
          // first and keep the interval fallback instead. Other users of Redis
          // (Ondi sign-in codes, caches) work fine on an old server.
          const version = /redis_version:(\d+)\.(\d+)/.exec(info ?? '');
          if (version && Number(version[1]) < 5) {
            console.warn(`⚠️ Redis ${version[1]}.${version[2]} is older than BullMQ needs (5.0); background jobs run on interval timers instead.`);
            startIntervalFallback();
            return;
          }
          console.log('🔌 Connected to Redis. Initializing BullMQ queues...');
          startBullMQ();
        })
        .catch(() => { /* the 'error' handler above already falls back */ });
    });
  } catch (error) {
    console.warn('⚠️ Could not connect to Redis. Falling back to standard interval timers.');
    startIntervalFallback();
  }
}

/**
 * Every BullMQ Queue and Worker created, so a Redis outage can be survived.
 *
 * These hold their own reference to the connection and keep retrying after the
 * connection-level error handler has already nulled it and started the interval
 * fallback. A BullMQ Worker is an EventEmitter, and an 'error' event with no
 * listener throws — so a Redis blip took down the entire API, minutes after the
 * log had said "using in-memory interval fallback". Observed: ~30 ECONNRESETs
 * then "Emitted 'error' event on Worker instance", process dead.
 */
const bullInstances: { close: () => Promise<void>; on: (e: string, cb: (err: any) => void) => void }[] = [];
let bullErrorLogged = false;

/** Attaches the listener whose absence was fatal, and tracks the instance. */
function track<T extends { on: any; close: any }>(instance: T): T {
  instance.on('error', (err: any) => {
    // Logged once. The fallback timers are already running by this point; the
    // job still happens, it just is not BullMQ doing it.
    if (!bullErrorLogged) {
      bullErrorLogged = true;
      console.warn('⚠️ BullMQ lost Redis; background jobs continue on interval timers.', err?.code ?? err?.message ?? '');
    }
  });
  bullInstances.push(instance as any);
  return instance;
}

/** Shuts the queues and workers down when we fall back to interval timers. */
async function stopBullMQ(): Promise<void> {
  const instances = bullInstances.splice(0, bullInstances.length);
  await Promise.allSettled(instances.map(i => i.close()));
}

function startBullMQ(): void {
  if (!redisConnection) return;

  try {
    riskQueue = track(new Queue('risk-scans', { connection: redisConnection as any }));
    reminderQueue = track(new Queue('reminders', { connection: redisConnection as any }));
    gpswoxQueue = track(new Queue('gpswox-sync', { connection: redisConnection as any }));
    workflowCommQueue = track(new Queue('workflow-comms', { connection: redisConnection as any }));
    sealAnchorQueue = track(new Queue('seal-ledger-anchor', { connection: redisConnection as any }));
    declarationAnchorQueue = track(new Queue('declaration-ledger-anchor', { connection: redisConnection as any }));
    accountingOutboxQueue = track(new Queue('finance-accounting-outbox', { connection: redisConnection as any }));
    mailOutboxQueue = track(new Queue('mail-outbox', { connection: redisConnection as any }));
    imapTicketQueue = track(new Queue('imap-ticket-ingest', { connection: redisConnection as any }));
    imapEmailQueue = track(new Queue('imap-email-ingest', { connection: redisConnection as any }));
    scheduledEmailSendQueue = track(new Queue('scheduled-email-send', { connection: redisConnection as any }));
    financeDocFilingQueue = track(new Queue('finance-document-filing', { connection: redisConnection as any }));
    meetingDurationQueue = track(new Queue('meeting-duration-limit', { connection: redisConnection as any }));
    smsOutboxQueue = track(new Queue('sms-outbox', { connection: redisConnection as any }));
    signForensicVerifyQueue = track(new Queue('sign-forensic-verify', { connection: redisConnection as any }));

    // Worker for risk scans
    track(new Worker(
      'risk-scans',
      async (job) => {
        if (job.name === 'scan') {
          await runRiskScanJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for reminders & daily statuses
    // ~40 job types share this queue. Concurrency 4 keeps one slow job
    // (sanctions sync, backups) from holding up every reminder; the
    // per-name lock keeps a slow job from overlapping its own next run.
    track(new Worker(
      'reminders',
      async (job) => { await runExclusive(`reminders:${job.name}`, async () => {
        if (job.name === 'doc-reminder') {
          await runMissingDocReminderJob();
        } else if (job.name === 'stale-checkin') {
          const { closed } = await sweepStaleCheckIns();
          if (closed) console.log(`⏱️  Closed ${closed} check-in(s) left running past a full working day.`);
          const { closed: closedSessions } = await sweepStaleClockSessions();
          if (closedSessions) console.log(`⏱️  Closed ${closedSessions} ESS clock-in session(s) left running past a full working day.`);
        } else if (job.name === 'daily-status') {
          await runDailyStatusJob();
        } else if (job.name === 'comply-renewal') {
          await runComplyRenewalJob();
        } else if (job.name === 'project-equipment-reminders') {
          await runEquipmentReminderJob();
        } else if (job.name === 'comply-expiry-reminders') {
          await runComplyExpiryReminderJob();
        } else if (job.name === 'tra-zreport') {
          await runTRAZReportJob();
        } else if (job.name === 'support-rules') {
          await runSupportRulesJob();
        } else if (job.name === 'metric-alerts') {
          await runMetricAlertsJob();
        } else if (job.name === 'data-quality') {
          await runDataQualityJob();
        } else if (job.name === 'workflow-learning') {
          await runWorkflowLearningJob();
        } else if (job.name === 'cloud-trash-expiry') {
          await runCloudTrashExpiryJob();
        } else if (job.name === 'data-products') {
          await runDataProductsJob();
        } else if (job.name === 'pending-signups-expiry') {
          await runPendingSignupsExpiryJob();
        } else if (job.name === 'cloud-storage-maintenance') {
          await runCloudStorageMaintenanceJob();
        } else if (job.name === 'subscription-billing') {
          await runSubscriptionBillingJob();
        } else if (job.name === 'onsite-backup') {
          await runOnsiteBackupJob();
        } else if (job.name === 'sanctions-sync') {
          await runSanctionsSyncJob();
        } else if (job.name === 'daily-shipment-report') {
          await runDailyShipmentReportJob();
        } else if (job.name === 'recurring-documents') {
          await runRecurringDocumentsJob();
        } else if (job.name === 'task-recurrence') {
          await runTaskRecurrenceJob();
        } else if (job.name === 'fixed-asset-depreciation') {
          await runFixedAssetDepreciationJob();
        } else if (job.name === 'fx-rate-sync') {
          await runFxRateSyncJob();
        } else if (job.name === 'sign-expiry') {
          await runSignExpiryJob();
        } else if (job.name === 'sign-reminder') {
          await runSignReminderJob();
        } else if (job.name === 'sign-anchor-confirm') {
          await runSignAnchorConfirmJob();
        } else if (job.name === 'sign-anchor-stamp') {
          await runSignAnchorStampJob();
        } else if (job.name === 'notes-reminder') {
          await runNotesReminderJob();
        } else if (job.name === 'task-reminder') {
          await runTaskReminderJob();
        } else if (job.name === 'notes-purge') {
          await runNotesPurgeJob();
        } else if (job.name === 'calendar-reminder') {
          await runCalendarReminderJob();
        } else if (job.name === 'calendar-external-sync') {
          await runCalendarExternalSyncJob();
        } else if (job.name === 'contact-birthday-reminder') {
          await runContactBirthdayReminderJob();
        } else if (job.name === 'app-reminders') {
          await runAppRemindersJob();
        } else if (job.name === 'cms-scheduled-publish') {
          await runCmsScheduledPublishJob();
        } else if (job.name === 'cms-trash-purge') {
          await runCmsTrashPurgeJob();
        } else if (job.name === 'agent-approval-expiry') {
          await runAgentApprovalExpiryJob();
        } else if (job.name === 'document-retention') {
          await runDocumentRetentionJob();
        }
      }); },
      { connection: redisConnection as any, concurrency: 4 }
    ));

    // Worker for GPSWOX device sync — its own queue since it polls far more
    // frequently (~2 min) than the 15-min/24h cadence of the reminders queue.
    track(new Worker(
      'gpswox-sync',
      async (job) => {
        if (job.name === 'sync') {
          await runGpswoxSyncJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for delayed workflow-step auto-comms — its own queue since it
    // polls far more frequently (~2 min) than the reminders queue.
    track(new Worker(
      'workflow-comms',
      async (job) => {
        if (job.name === 'send-due') {
          await runWorkflowCommQueueJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for SEAL ledger anchoring — a daily stamp pass plus a more
    // frequent confirmation sweep (proof confirmation lags the stamp by
    // hours to days, independent of the stamp cadence itself).
    track(new Worker(
      'seal-ledger-anchor',
      async (job) => {
        if (job.name === 'stamp') {
          await runSealLedgerAnchorJob();
        } else if (job.name === 'confirmation-sweep') {
          await runSealLedgerAnchorConfirmationSweepJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for ClearOS declaration ledger anchoring — same daily
    // stamp + hourly confirmation-sweep shape as SEAL's.
    track(new Worker(
      'declaration-ledger-anchor',
      async (job) => {
        if (job.name === 'stamp') {
          await runDeclarationLedgerAnchorJob();
        } else if (job.name === 'confirmation-sweep') {
          await runDeclarationLedgerAnchorConfirmationSweepJob();
        }
      },
      { connection: redisConnection as any }
    ));

    track(new Worker('finance-accounting-outbox', async () => { await runAccountingOutboxJob(); }, { connection: redisConnection as any }));
    const studioOutboxQueue = track(new Queue('studio-event-outbox', { connection: redisConnection as any }));
    track(new Worker('studio-event-outbox', async () => { await runStudioOutboxJob(); }, { connection: redisConnection as any }));
    studioOutboxQueue.add('sweep', {}, { repeat: { every: 30 * 1000 }, removeOnComplete: 20, removeOnFail: 20 }).catch(console.error);
    // Zentra: move queued app events into the audit log and run the risk rules.
    const zentraOutboxQueue = track(new Queue('zentra-outbox', { connection: redisConnection as any }));
    track(new Worker('zentra-outbox', async () => { await runZentraOutboxJob(); }, { connection: redisConnection as any }));
    zentraOutboxQueue.add('sweep', {}, { repeat: { every: 60 * 1000 }, removeOnComplete: 20, removeOnFail: 20 }).catch(console.error);
    // Zentra: daily retention purge (respects legal hold and case evidence),
    // hourly check for apps that went silent.
    const zentraRetentionQueue = track(new Queue('zentra-retention', { connection: redisConnection as any }));
    track(new Worker('zentra-retention', async () => { await runZentraRetentionJob(); }, { connection: redisConnection as any }));
    zentraRetentionQueue.add('daily', {}, { repeat: { pattern: '30 2 * * *' }, removeOnComplete: 10, removeOnFail: 10 }).catch(console.error);
    const zentraGapQueue = track(new Queue('zentra-telemetry-gaps', { connection: redisConnection as any }));
    track(new Worker('zentra-telemetry-gaps', async () => { await evaluateZentraTelemetryGaps(); }, { connection: redisConnection as any }));
    zentraGapQueue.add('hourly', {}, { repeat: { every: 60 * 60 * 1000 }, removeOnComplete: 10, removeOnFail: 10 }).catch(console.error);
    // Pulse: start due campaigns, hand queued sends to the mail/SMS outboxes,
    // settle A/B tests and record bounces.
    const pulseQueue = track(new Queue('pulse-campaigns', { connection: redisConnection as any }));
    track(new Worker('pulse-campaigns', async () => { await runPulseCampaignJob(); }, { connection: redisConnection as any }));
    pulseQueue.add('sweep', {}, { repeat: { every: 30 * 1000 }, removeOnComplete: 20, removeOnFail: 20 }).catch(console.error);
    // Pulse journeys: enter newcomers, run due steps.
    const pulseJourneyQueue = track(new Queue('pulse-journeys', { connection: redisConnection as any }));
    track(new Worker('pulse-journeys', async () => { await runPulseJourneyJob(); }, { connection: redisConnection as any }));
    const pulseSocialQueue = track(new Queue('pulse-social', { connection: redisConnection as any }));
    track(new Worker('pulse-social', async () => { await runPulseSocialJob(); }, { connection: redisConnection as any }));
    const pulseAdsQueue = track(new Queue('pulse-ads', { connection: redisConnection as any }));
    track(new Worker('pulse-ads', async () => { await runPulseAdsJob(); }, { connection: redisConnection as any }));
    const pulseAbmQueue = track(new Queue('pulse-abm', { connection: redisConnection as any }));
    track(new Worker('pulse-abm', async () => { await runPulseAbmJob(); }, { connection: redisConnection as any }));
    pulseAbmQueue.add('hourly', {}, { repeat: { every: 60 * 60 * 1000 }, removeOnComplete: 10, removeOnFail: 10 }).catch(console.error);
    // Axis: apply job changes, leavings and rehires as their dates arrive.
    const axisLifecycleQueue = track(new Queue('axis-lifecycle', { connection: redisConnection as any }));
    track(new Worker('axis-lifecycle', async () => { await runAxisLifecycleJob(); }, { connection: redisConnection as any }));
    axisLifecycleQueue.add('daily', {}, { repeat: { pattern: '10 0 * * *' }, removeOnComplete: 10, removeOnFail: 10 }).catch(console.error);
    pulseAdsQueue.add('sweep', {}, { repeat: { every: 30 * 60 * 1000 }, removeOnComplete: 10, removeOnFail: 10 }).catch(console.error);
    pulseSocialQueue.add('sweep', {}, { repeat: { every: 60 * 1000 }, removeOnComplete: 20, removeOnFail: 20 }).catch(console.error);
    pulseJourneyQueue.add('sweep', {}, { repeat: { every: 60 * 1000 }, removeOnComplete: 20, removeOnFail: 20 }).catch(console.error);

    // Worker for the mail outbox sweep — its own queue since it polls far
    // more frequently (1 min, mail needs to go out promptly) than the
    // reminders queue's daily-cadence group.
    track(new Worker(
      'mail-outbox',
      async (job) => {
        if (job.name === 'sweep') {
          await runMailOutboxJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for the SMS outbox sweep — same 1-min "needs to go out
    // promptly" reasoning as mail-outbox above, its own queue for the same
    // reason.
    track(new Worker(
      'sms-outbox',
      async (job) => {
        if (job.name === 'sweep') {
          await runSmsOutboxJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for the Digital Execution Seal forensic verify queue — 10s
    // cadence, the fastest in this file on purpose: unlike outbound mail/
    // SMS, someone is watching the Verify Document page waiting on this,
    // not just expecting it to arrive "soon". 'cleanup' shares the same
    // queue/worker since neither needs its own connection, just a much
    // slower repeat.
    track(new Worker(
      'sign-forensic-verify',
      async (job) => {
        if (job.name === 'sweep') {
          await runSignForensicVerifyJob();
        } else if (job.name === 'cleanup') {
          await runSignForensicJobCleanupJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for IMAP-to-ticket ingestion — its own queue, 3 min cadence:
    // less frequent than GPSWOX's 2-min device polling, far more frequent
    // than the daily-cron group (a support reply sitting unread for a day
    // would be a real regression from every other channel's latency).
    track(new Worker(
      'imap-ticket-ingest',
      async (job) => {
        if (job.name === 'sweep') {
          await runImapTicketIngestJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for IMAP-to-Email ingestion — each user's own opted-in
    // personal mailbox (user_email_accounts), not the tenant-wide support
    // inbox the ticket-ingest worker above polls. Same 3-min cadence, its
    // own queue for the same "keeps inbound-mail latency independent of
    // the ticket worker's own load" reasoning.
    track(new Worker(
      'imap-email-ingest',
      async (job) => {
        if (job.name === 'sweep') {
          await runImapEmailIngestJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for the scheduled-send / undo-send sweep — its own queue, 15s
    // cadence: the default undo window is only 10s, so this needs finer
    // resolution than even the 1-min "needs to go out promptly" group above,
    // or a message would sit well past its own undo deadline before it
    // actually gets sent.
    track(new Worker(
      'scheduled-email-send',
      async (job) => {
        if (job.name === 'sweep') {
          await runScheduledEmailSendJob();
        }
      },
      { connection: redisConnection as any }
    ));

    track(new Worker(
      'finance-document-filing',
      async (job) => {
        if (job.name === 'sweep') {
          await runFinanceDocumentFilingJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Worker for the meeting duration limit sweep — its own queue, same
    // "needs to happen promptly" 1-min cadence as mail/SMS outbox above:
    // a meeting running past its cap should be ended within about a
    // minute of crossing it, not on the next daily pass.
    track(new Worker(
      'meeting-duration-limit',
      async (job) => {
        if (job.name === 'sweep') {
          await runMeetingDurationLimitJob();
        }
      },
      { connection: redisConnection as any }
    ));

    // Schedule repeatable jobs
    riskQueue.add('scan', {}, {
      repeat: { every: 15 * 60 * 1000 } // Every 15 minutes
    }).catch(console.error);

    reminderQueue.add('support-rules', {}, {
      repeat: { every: 15 * 60 * 1000 } // Every 15 minutes — SLA escalation + status automation
    }).catch(console.error);

    reminderQueue.add('metric-alerts', {}, {
      repeat: { every: 15 * 60 * 1000 } // Every 15 minutes — same cadence as SLA escalation
    }).catch(console.error);

    reminderQueue.add('data-quality', {}, {
      repeat: { pattern: '30 3 * * *' } // Daily at 3:30 AM
    }).catch(console.error);

    reminderQueue.add('doc-reminder', {}, {
      repeat: { every: 24 * 60 * 60 * 1000 } // Every 24 hours
    }).catch(console.error);

    reminderQueue.add('daily-status', {}, {
      repeat: { pattern: '0 8 * * *' } // Every day at 8:00 AM
    }).catch(console.error);

    // Nobody clocks out reliably. Hourly rather than nightly, so an entry left
    // running is settled while the day it belongs to is still current, and
    // somebody who forgot at 17:00 is not shown as checked in until midnight.
    reminderQueue.add('stale-checkin', {}, {
      repeat: { pattern: '5 * * * *' } // Every hour, five past
    }).catch(console.error);

    reminderQueue.add('project-equipment-reminders', {}, {
      repeat: { pattern: '30 7 * * *' } // Daily at 7:30 AM: certificates, inspections, late returns
    }).catch(console.error);

    reminderQueue.add('comply-renewal', {}, {
      repeat: { pattern: '0 8 * * *' } // Daily at 8:00 AM
    }).catch(console.error);

    reminderQueue.add('workflow-learning', {}, {
      repeat: { pattern: '0 4 * * *' } // Daily at 4:00 AM — mine tenant workflow edits, refresh proposals
    }).catch(console.error);

    reminderQueue.add('comply-expiry-reminders', {}, {
      repeat: { pattern: '0 8 * * *' } // Daily at 8:00 AM — 90-day/30-day permit expiry notices
    }).catch(console.error);

    reminderQueue.add('data-products', {}, {
      repeat: { every: 10 * 60 * 1000 }, removeOnComplete: 20, removeOnFail: 20 // queued dataset runs, scheduled refreshes, retention purge
    }).catch(console.error);

    reminderQueue.add('cloud-trash-expiry', {}, {
      repeat: { pattern: '0 2 * * *' } // Daily at 2:00 AM — permanently delete Cloud Trash items past 30 days
    }).catch(console.error);

    reminderQueue.add('pending-signups-expiry', {}, {
      repeat: { pattern: '15 2 * * *' } // Daily at 2:15 AM — expire abandoned hosted-checkout signups past 24h
    }).catch(console.error);

    reminderQueue.add('cloud-storage-maintenance', {}, {
      repeat: { pattern: '30 3 * * *' } // Daily at 3:30 AM — malware re-scan of unscanned files + object-store integrity check
    }).catch(console.error);

    reminderQueue.add('subscription-billing', {}, {
      repeat: { pattern: '0 6 * * *' } // Daily at 6:00 AM — scheduled subscription invoices, overdue sweep, dunning
    }).catch(console.error);

    reminderQueue.add('onsite-backup', {}, {
      repeat: { pattern: '0 3 * * *' } // Daily at 3:00 AM — one scheduled Onsite config snapshot per active tenant
    }).catch(console.error);

    // TRA Z-Report: run at midnight (00:05) every day
    reminderQueue.add('tra-zreport', {}, {
      repeat: { pattern: '5 0 * * *' } // Every day at 00:05 AM
    }).catch(console.error);

    reminderQueue.add('sanctions-sync', {}, {
      repeat: { pattern: '0 5 * * *' } // Daily at 5:00 AM — refresh the shared OFAC SDN + UN Consolidated lists
    }).catch(console.error);

    reminderQueue.add('fx-rate-sync', {}, {
      repeat: { pattern: '30 5 * * *' } // Daily at 5:30 AM
    }).catch(console.error);

    // Daily shipment-report automation — the one job in this file that's
    // pinned to a specific real-world timezone rather than server-local
    // time: EAT is the operational timezone this feature is for, and no
    // other job here has needed to care about the distinction until now.
    reminderQueue.add('daily-shipment-report', {}, {
      repeat: { pattern: '0 21 * * *', tz: 'Africa/Dar_es_Salaam' } // Daily at 21:00 EAT
    }).catch(console.error);

    reminderQueue.add('recurring-documents', {}, {
      repeat: { pattern: '0 6 * * *' } // Daily at 6:00 AM — generate bills/invoices whose next_due has arrived
    }).catch(console.error);

    reminderQueue.add('task-recurrence', {}, {
      repeat: { pattern: '0 6 * * *' } // Daily at 6:00 AM — same slot as recurring-documents, same "next_due has arrived" shape
    }).catch(console.error);

    reminderQueue.add('fixed-asset-depreciation', {}, {
      repeat: { pattern: '0 2 1 * *' } // Monthly, 1st at 2:00 AM
    }).catch(console.error);

    reminderQueue.add('sign-expiry', {}, {
      repeat: { pattern: '0 6 * * *' } // Daily at 6:00 AM — flip 'sent' envelopes past expires_at to 'expired'
    }).catch(console.error);

    reminderQueue.add('sign-reminder', {}, {
      repeat: { pattern: '0 9 * * *' } // Daily at 9:00 AM — auto-remind whichever recipient is currently due, 3-day cooldown, capped at 3
    }).catch(console.error);

    reminderQueue.add('sign-anchor-confirm', {}, {
      repeat: { every: 60 * 60 * 1000 } // Every hour — re-check pending Sign envelope anchors for Bitcoin confirmation
    }).catch(console.error);

    reminderQueue.add('agent-approval-expiry', {}, {
      repeat: { every: 60 * 60 * 1000 } // Every hour — flip pending agent_approvals past their expires_at to 'expired' and fail the run they were gating
    }).catch(console.error);

    reminderQueue.add('document-retention', {}, {
      repeat: { pattern: '30 4 * * *' } // Daily at 4:30 AM — backfill retain_until where missing; emit expiry events for elapsed holds
    }).catch(console.error);

    reminderQueue.add('sign-anchor-stamp', {}, {
      repeat: { every: 15 * 60 * 1000 } // Every 15 minutes — submit the OpenTimestamps calendar attestation for newly-completed envelopes
    }).catch(console.error);

    // Notes reminders are set to the minute (a datetime-local picker), so a
    // daily/hourly cadence would defeat the point of setting one — 5 minutes
    // is the resolution, not the notify rate (reminder_notified_at guards
    // against re-firing on every pass).
    reminderQueue.add('notes-reminder', {}, {
      repeat: { every: 5 * 60 * 1000 } // Every 5 minutes
    }).catch(console.error);

    // Task reminders — same set-to-the-minute reasoning as notes-reminder.
    reminderQueue.add('task-reminder', {}, {
      repeat: { every: 5 * 60 * 1000 } // Every 5 minutes
    }).catch(console.error);

    reminderQueue.add('notes-purge', {}, {
      repeat: { pattern: '30 2 * * *' } // Daily at 2:30 AM — permanently delete Notes Trash items past 30 days (unless on legal hold)
    }).catch(console.error);

    reminderQueue.add('cms-trash-purge', {}, {
      repeat: { pattern: '40 2 * * *' } // Daily at 2:40 AM — permanently delete CMS Pages/Posts Trash items past 30 days
    }).catch(console.error);

    // Calendar reminders can be set as low as a few minutes before an
    // event — same 5-minute resolution reasoning as notes-reminder.
    reminderQueue.add('calendar-reminder', {}, {
      repeat: { every: 5 * 60 * 1000 } // Every 5 minutes
    }).catch(console.error);

    // External Google/Outlook calendar pull — a genuine no-op until a tenant
    // connects one (calendar-sync.routes.ts); 15 min is plenty for "see my
    // Google events on my Hudumika calendar", not the sub-minute cadence
    // reminders need.
    reminderQueue.add('calendar-external-sync', {}, {
      repeat: { every: 15 * 60 * 1000 } // Every 15 minutes
    }).catch(console.error);

    // Contact birthday reminders — a birthday is day-granularity, not
    // minute-granularity like the reminders above; daily is the real
    // resolution this needs. birthday_notified_year (439) guards against
    // re-firing the same day if this ever runs twice.
    reminderQueue.add('contact-birthday-reminder', {}, {
      repeat: { pattern: '0 8 * * *' } // Daily at 8:00 AM
    }).catch(console.error);

    // Legal deadlines, low stock, overdue customer invoices — see
    // app-reminders.job.ts. Daily is the real resolution: each is a "start
    // of the working day" nudge, and the job skips anything still unread.
    reminderQueue.add('app-reminders', {}, {
      repeat: { pattern: '30 7 * * *' } // Daily at 7:30 AM
    }).catch(console.error);

    // CMS scheduled publish — same 5-minute "set to the minute" resolution
    // reasoning as notes/task/calendar reminders: a schedule picker lets a
    // tenant pick a specific minute, so daily/hourly would defeat the point.
    reminderQueue.add('cms-scheduled-publish', {}, {
      repeat: { every: 5 * 60 * 1000 } // Every 5 minutes
    }).catch(console.error);

    gpswoxQueue.add('sync', {}, {
      repeat: { every: 2 * 60 * 1000 } // Every 2 minutes — GPSWOX device position/alert sync
    }).catch(console.error);

    workflowCommQueue.add('send-due', {}, {
      repeat: { every: 2 * 60 * 1000 } // Every 2 minutes — delayed workflow-step auto-comms
    }).catch(console.error);

    sealAnchorQueue.add('stamp', {}, {
      repeat: { pattern: '0 3 * * *' } // Daily at 3:00 AM — anchor every non-empty compartment to Bitcoin
    }).catch(console.error);

    sealAnchorQueue.add('confirmation-sweep', {}, {
      repeat: { every: 60 * 60 * 1000 } // Every hour — re-check pending anchors for Bitcoin confirmation
    }).catch(console.error);

    declarationAnchorQueue.add('stamp', {}, {
      repeat: { pattern: '0 3 * * *' } // Daily at 3:00 AM — anchor every ClearOS tenant's declaration ledger to Bitcoin
    }).catch(console.error);

    declarationAnchorQueue.add('confirmation-sweep', {}, {
      repeat: { every: 60 * 60 * 1000 } // Every hour — re-check pending anchors for Bitcoin confirmation
    }).catch(console.error);

    accountingOutboxQueue.add('sweep', {}, { repeat: { every: 60 * 1000 } }).catch(console.error);
    mailOutboxQueue.add('sweep', {}, {
      repeat: { every: 60 * 1000 } // Every 1 minute — mail needs to go out promptly, not on a daily cadence
    }).catch(console.error);

    smsOutboxQueue.add('sweep', {}, {
      repeat: { every: 60 * 1000 } // Every 1 minute — same reasoning as mail-outbox above
    }).catch(console.error);

    signForensicVerifyQueue.add('sweep', {}, {
      repeat: { every: 10 * 1000 } // Every 10 seconds — an interactive wait, not a background delivery
    }).catch(console.error);
    signForensicVerifyQueue.add('cleanup', {}, {
      repeat: { every: 60 * 60 * 1000 } // Every hour — sweep stale uploaded evidence off disk
    }).catch(console.error);

    imapTicketQueue.add('sweep', {}, {
      repeat: { every: 3 * 60 * 1000 } // Every 3 minutes — inbound support replies via email
    }).catch(console.error);

    imapEmailQueue.add('sweep', {}, {
      repeat: { every: 3 * 60 * 1000 } // Every 3 minutes — same cadence as imap-ticket-ingest above
    }).catch(console.error);

    scheduledEmailSendQueue.add('sweep', {}, {
      repeat: { every: 15 * 1000 } // Every 15 seconds — finer than the default 10s undo window needs
    }).catch(console.error);

    financeDocFilingQueue.add('sweep', {}, {
      repeat: { every: 60 * 1000 } // Every minute — filing is idempotent, and a document appearing in Drive within about a minute of being issued is prompt enough
    }).catch(console.error);

    meetingDurationQueue.add('sweep', {}, {
      repeat: { every: 60 * 1000 } // Every 1 minute — same "needs to go promptly" reasoning as mail/SMS outbox
    }).catch(console.error);

    console.log('🚀 BullMQ Workers and repeat schedules initialized.');
  } catch (err) {
    console.error('❌ Failed to start BullMQ:', err);
    startIntervalFallback();
  }
}

let fallbackTimer: NodeJS.Timeout | null = null;

function startIntervalFallback(): void {
  if (fallbackTimer) return; // Already running

  console.log('🕒 Fallback: Starting background jobs using in-app interval timers (for standalone development)...');

  // Immediately run first pass
  exclusive('runRiskScanJob', runRiskScanJob);
  exclusive('runMissingDocReminderJob', runMissingDocReminderJob);
  exclusive('runComplyRenewalJob', runComplyRenewalJob);
  exclusive('runComplyExpiryReminderJob', runComplyExpiryReminderJob);
  exclusive('runSupportRulesJob', runSupportRulesJob);
  exclusive('runMetricAlertsJob', runMetricAlertsJob);
  exclusive('runDataQualityJob', runDataQualityJob);
  exclusive('runGpswoxSyncJob', runGpswoxSyncJob);
  exclusive('runWorkflowCommQueueJob', runWorkflowCommQueueJob);
  exclusive('runAccountingOutboxJob', runAccountingOutboxJob);
  exclusive('runMailOutboxJob', runMailOutboxJob);
  exclusive('runScheduledEmailSendJob', runScheduledEmailSendJob);
  exclusive('runSmsOutboxJob', runSmsOutboxJob);
  exclusive('runMeetingDurationLimitJob', runMeetingDurationLimitJob);
  exclusive('runSignForensicVerifyJob', runSignForensicVerifyJob);
  exclusive('runSignExpiryJob', runSignExpiryJob);
  exclusive('runSignReminderJob', runSignReminderJob);
  exclusive('runSignAnchorStampJob', runSignAnchorStampJob);
  exclusive('runNotesReminderJob', runNotesReminderJob);
  exclusive('runTaskReminderJob', runTaskReminderJob);
  exclusive('runCalendarReminderJob', runCalendarReminderJob);
  exclusive('runContactBirthdayReminderJob', runContactBirthdayReminderJob);
  exclusive('runCalendarExternalSyncJob', runCalendarExternalSyncJob);
  exclusive('runRecurringDocumentsJob', runRecurringDocumentsJob);
  exclusive('runTaskRecurrenceJob', runTaskRecurrenceJob);
  exclusive('runFixedAssetDepreciationJob', runFixedAssetDepreciationJob);
  exclusive('runFxRateSyncJob', runFxRateSyncJob);

  // Set interval timers
  fallbackTimer = setInterval(() => {
    exclusive('runRiskScanJob', runRiskScanJob);
    exclusive('runSupportRulesJob', runSupportRulesJob);
    exclusive('runMetricAlertsJob', runMetricAlertsJob);
    exclusive('runDataProductsJob', runDataProductsJob);
  }, 10 * 60 * 1000); // Poll every 10 minutes in fallback mode

  // Notes reminders — every 5 minutes, same reasoning as the BullMQ
  // schedule above: set-to-the-minute reminders need finer resolution than
  // the daily/10-minute fallback groups.
  setInterval(() => {
    exclusive('runNotesReminderJob', runNotesReminderJob);
  }, 5 * 60 * 1000);

  // Task reminders — same 5-minute resolution reasoning.
  setInterval(() => {
    exclusive('runTaskReminderJob', runTaskReminderJob);
  }, 5 * 60 * 1000);

  // Calendar reminders — same 5-minute resolution reasoning.
  setInterval(() => {
    exclusive('runCalendarReminderJob', runCalendarReminderJob);
  }, 5 * 60 * 1000);

  // CMS scheduled publish — same 5-minute resolution reasoning.
  setInterval(() => {
    exclusive('runCmsScheduledPublishJob', runCmsScheduledPublishJob);
  }, 5 * 60 * 1000);

  // Contact birthday reminders — day-granularity, not minute-granularity;
  // every 6 hours is plenty, and birthday_notified_year (439) makes a
  // repeat call within the same day a safe no-op.
  setInterval(() => {
    exclusive('runContactBirthdayReminderJob', runContactBirthdayReminderJob);
    exclusive('runAppRemindersJob', runAppRemindersJob);
  }, 6 * 60 * 60 * 1000);

  // External Google/Outlook calendar pull — see the BullMQ registration
  // above for why 15 minutes.
  setInterval(() => {
    exclusive('runCalendarExternalSyncJob', runCalendarExternalSyncJob);
  }, 15 * 60 * 1000);

  // Daily jobs: status + comply renewals — once every 24 hours.
  // The missing-document reminder belongs here, not on the ten-minute timer
  // above: BullMQ schedules it as `doc-reminder` with repeat every 24h, and
  // the fallback disagreeing meant it ran 144 times a day in standalone dev,
  // fanning out a fresh notification to every recipient each time. The job
  // now also enforces its own cooldown, so the two schedules cannot drift
  // into that again.
  setInterval(() => {
    exclusive('runDailyStatusJob', runDailyStatusJob);
    exclusive('runMissingDocReminderJob', runMissingDocReminderJob);
    exclusive('runComplyRenewalJob', runComplyRenewalJob);
    exclusive('runComplyExpiryReminderJob', runComplyExpiryReminderJob);
    exclusive('runEquipmentReminderJob', runEquipmentReminderJob); // deduplicated per asset and due date
    exclusive('runTRAZReportJob', runTRAZReportJob);
    exclusive('runCloudTrashExpiryJob', runCloudTrashExpiryJob);
    exclusive('runPendingSignupsExpiryJob', runPendingSignupsExpiryJob);
    exclusive('runCloudStorageMaintenanceJob', runCloudStorageMaintenanceJob);
    exclusive('runSubscriptionBillingJob', runSubscriptionBillingJob);
    exclusive('runOnsiteBackupJob', runOnsiteBackupJob);
    exclusive('runSanctionsSyncJob', runSanctionsSyncJob);
    // No tz support on a plain setInterval — this fallback only runs when
    // Redis/BullMQ is unavailable (standalone dev), so a same-day drift from
    // the real 21:00 EAT target is an acceptable gap, not a production risk.
    exclusive('runDailyShipmentReportJob', runDailyShipmentReportJob);
    exclusive('runDataQualityJob', runDataQualityJob);
    exclusive('runSignExpiryJob', runSignExpiryJob);
    exclusive('runSignReminderJob', runSignReminderJob);
    exclusive('runNotesPurgeJob', runNotesPurgeJob);
    exclusive('runCmsTrashPurgeJob', runCmsTrashPurgeJob);
    exclusive('runRecurringDocumentsJob', runRecurringDocumentsJob);
    exclusive('runTaskRecurrenceJob', runTaskRecurrenceJob);
    // Idempotent per (asset_id, period_date), so a daily fallback check is
    // safe — it just no-ops after the month's entry is already posted,
    // same reasoning as every other monthly-in-spirit job that lacks real
    // cron scheduling in standalone dev.
    exclusive('runFixedAssetDepreciationJob', runFixedAssetDepreciationJob);
    exclusive('runFxRateSyncJob', runFxRateSyncJob);
    exclusive('runDocumentRetentionJob', runDocumentRetentionJob);
  }, 24 * 60 * 60 * 1000);

  // GPSWOX device sync — every 2 minutes, its own timer since it's far more
  // frequent than the other fallback intervals.
  setInterval(() => {
    exclusive('runGpswoxSyncJob', runGpswoxSyncJob);
  }, 2 * 60 * 1000);

  // Delayed workflow-step auto-comms — every 2 minutes, same cadence as GPSWOX.
  setInterval(() => {
    exclusive('runWorkflowCommQueueJob', runWorkflowCommQueueJob);
  }, 2 * 60 * 1000);

  // Onsite deployments in flight — every minute. This is what actually moves a
  // deployment to succeeded or failed, by asking the CI provider; nothing else
  // in the system is allowed to decide that. Frequent because someone is
  // usually watching the screen while it runs, and cheap because it does
  // nothing at all when no deployment is open.
  setInterval(() => {
    exclusive('runOnsiteDeploymentSyncJob', runOnsiteDeploymentSyncJob);
  }, 60 * 1000);

  // Onsite uptime monitors — every minute. The job honours each monitor's own
  // interval_s, so this is the scheduler's resolution, not the rate anything
  // actually gets probed at.
  setInterval(() => {
    exclusive('runOnsiteUptimeJob', runOnsiteUptimeJob);
  }, 60 * 1000);

  // Onsite VPS reachability — every minute; the job itself honours a 5-minute
  // per-server floor (SERVER_PROBE_INTERVAL_MS), same "scheduler resolution
  // vs. actual probe rate" split as the uptime job above.
  setInterval(() => {
    exclusive('runOnsiteServerReachabilityJob', runOnsiteServerReachabilityJob);
  }, 60 * 1000);

  // Onsite certificate sweep — every six hours. Each pass is a real TLS
  // handshake per domain, and an expiry date does not move; running it more
  // often is load on other people's servers for no new information.
  setInterval(() => {
    exclusive('runOnsiteSslSweepJob', runOnsiteSslSweepJob);
  }, 6 * 60 * 60 * 1000);

  // SEAL ledger anchoring — deliberately NOT run in the "immediately on
  // startup" pass above: each stamp is a real external network call and a
  // permanent DB row, and tsx watch restarts this process frequently
  // during development, so an immediate run would create a fresh anchor
  // on every save. Daily stamp pass, same cadence group as the other daily
  // jobs above but its own timer to keep this comment self-contained.
  setInterval(() => {
    exclusive('runSealLedgerAnchorJob', runSealLedgerAnchorJob);
  }, 24 * 60 * 60 * 1000);

  // Confirmation sweep — hourly, independent of the daily stamp cadence
  // (real Bitcoin confirmation takes hours to days).
  setInterval(() => {
    exclusive('runSealLedgerAnchorConfirmationSweepJob', runSealLedgerAnchorConfirmationSweepJob);
  }, 60 * 60 * 1000);

  // Sign envelope anchor confirmation — hourly (real Bitcoin confirmation
  // takes hours to days regardless of how soon it's submitted).
  setInterval(() => {
    exclusive('runSignAnchorConfirmJob', runSignAnchorConfirmJob);
  }, 60 * 60 * 1000);

  // Agent approval expiry sweep — hourly. Approvals get a 24h window
  // (agent.routes.ts), so hourly resolution is enough to catch one soon
  // after it lapses without the daily cadence letting a stuck run sit for
  // up to a day past its own deadline.
  setInterval(() => {
    exclusive('runAgentApprovalExpiryJob', runAgentApprovalExpiryJob);
  }, 60 * 60 * 1000);

  // Sign envelope anchor stamp submission — every 15 minutes, not daily
  // like SEAL/declaration's own stamp job: this submits one lightweight
  // per-envelope call, not a tenant-wide ledger batch, and a signer
  // reasonably expects it to start moving soon after their document
  // completes. Safe to also run on startup (below) for the same reason
  // mail-outbox/imap-ticket-ingest are: each envelope is claimed by its
  // own ots_proof IS NULL check and only ever submitted once.
  setInterval(() => {
    exclusive('runSignAnchorStampJob', runSignAnchorStampJob);
  }, 15 * 60 * 1000);

  // ClearOS declaration ledger anchoring — same "not on startup" reasoning
  // as SEAL's anchor job above (each stamp is a real external network call
  // and a permanent DB row; tsx watch restarts frequently in dev).
  setInterval(() => {
    exclusive('runDeclarationLedgerAnchorJob', runDeclarationLedgerAnchorJob);
  }, 24 * 60 * 60 * 1000);

  setInterval(() => {
    exclusive('runDeclarationLedgerAnchorConfirmationSweepJob', runDeclarationLedgerAnchorConfirmationSweepJob);
  }, 60 * 60 * 1000);

  // Self-learning workflow analysis — daily, not on startup (tsx watch restarts
  // frequently in dev; a fresh proposal on every save would be noise).
  setInterval(() => {
    exclusive('runWorkflowLearningJob', runWorkflowLearningJob);
  }, 24 * 60 * 60 * 1000);

  setInterval(() => { exclusive('runAccountingOutboxJob', runAccountingOutboxJob); }, 60 * 1000);
  setInterval(() => { exclusive('runStudioOutboxJob', runStudioOutboxJob); }, 30 * 1000);
  // Zentra outbox — every minute; claiming with SKIP LOCKED makes overlap safe.
  setInterval(() => { exclusive('runZentraOutboxJob', runZentraOutboxJob); }, 60 * 1000);
  setInterval(() => { evaluateZentraTelemetryGaps().catch(console.error); }, 60 * 60 * 1000);
  setInterval(() => { exclusive('runZentraRetentionJob', runZentraRetentionJob); }, 24 * 60 * 60 * 1000);
  setInterval(() => { exclusive('runPulseCampaignJob', runPulseCampaignJob); }, 30 * 1000);
  setInterval(() => { exclusive('runPulseJourneyJob', runPulseJourneyJob); }, 60 * 1000);
  setInterval(() => { exclusive('runPulseSocialJob', runPulseSocialJob); }, 60 * 1000);
  setInterval(() => { exclusive('runPulseAdsJob', runPulseAdsJob); }, 30 * 60 * 1000);
  setInterval(() => { exclusive('runPulseAbmJob', runPulseAbmJob); }, 60 * 60 * 1000);
  setInterval(() => { exclusive('runAxisLifecycleJob', runAxisLifecycleJob); }, 60 * 60 * 1000);

  // Mail outbox sweep — every minute. Safe to also run immediately on
  // startup (above): each row is processed exactly once and marked sent/
  // failed, so re-running the sweep on every tsx-watch restart just drains
  // whatever's already due faster, unlike the ledger-anchor jobs' external/
  // irreversible actions.
  setInterval(() => {
    exclusive('runMailOutboxJob', runMailOutboxJob);
  }, 60 * 1000);

  // SMS outbox sweep — same 1-minute cadence and re-run-is-safe reasoning as mail outbox above.
  setInterval(() => {
    exclusive('runSmsOutboxJob', runSmsOutboxJob);
  }, 60 * 1000);

  // Digital Execution Seal forensic verify queue — 10s, the fastest sweep
  // in this file: a verifier is actively watching the Verify Document page,
  // not waiting on a background delivery. Each job is claimed via a guarded
  // UPDATE (status='queued' -> 'processing', WHERE still 'queued') before
  // any work starts, so re-running this on every tsx-watch restart is safe
  // the same way the other sweeps here already are.
  setInterval(() => {
    exclusive('runSignForensicVerifyJob', runSignForensicVerifyJob);
  }, 10 * 1000);
  setInterval(() => {
    exclusive('runSignForensicJobCleanupJob', runSignForensicJobCleanupJob);
  }, 60 * 60 * 1000);

  // IMAP-to-ticket ingest — every 3 minutes. Safe on startup too: a message
  // only gets marked \Seen after it's been processed, so a quick tsx-watch
  // restart can't double-process or double-create a ticket from the same
  // message.
  setInterval(() => {
    exclusive('runImapTicketIngestJob', runImapTicketIngestJob);
  }, 3 * 60 * 1000);

  // IMAP-to-Email ingest — same 3-minute cadence and \Seen-guarded safe-
  // rerun reasoning as the ticket ingest above, one opted-in mailbox per
  // user instead of one shared tenant inbox.
  setInterval(() => {
    exclusive('runImapEmailIngestJob', runImapEmailIngestJob);
  }, 3 * 60 * 1000);

  // Scheduled-send / undo-send sweep — every 15 seconds, safe to also run
  // immediately on startup (below): each row is claimed by its own
  // folder='scheduled' check and flips to 'sent' or 'drafts' exactly once.
  setInterval(() => {
    exclusive('runScheduledEmailSendJob', runScheduledEmailSendJob);
  }, 15 * 1000);

  // Finance document filing sweep — every minute; idempotent by design (see
  // finance-document-filing.job.ts), safe to overlap the inline invoice path.
  setInterval(() => {
    exclusive('runFinanceDocumentFilingJob', runFinanceDocumentFilingJob);
  }, 60 * 1000);

  // Meeting duration limit sweep — every 1 minute, same cadence and
  // safe-to-rerun reasoning as mail/SMS outbox: each meeting is only ever
  // ended once (status flips to 'ENDED', excluded from the next pass).
  setInterval(() => {
    exclusive('runMeetingDurationLimitJob', runMeetingDurationLimitJob);
  }, 60 * 1000);
}
