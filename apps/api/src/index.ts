import { registerZentraTelemetryHooks } from './services/zentra-telemetry.service.js';
import { registerZentraPolicyEnforcement } from './services/zentra-enforce.service.js';
import { financeDocumentsRoutes } from './routes/finance-documents.routes.js';
import fastify from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';

import { env, trustedOrigins } from './config/env.js';
import { antivirusConfigured, pingClamd, checkAntivirusAtBoot } from './integrations/antivirus.js';
import { db, withTenant } from './db/client.js';
import { authPlugin } from './middleware/auth.js';
import { getPlatformApiSettings } from './lib/platform-settings.js';
import { extractToken } from './lib/cookies.js';
import { replayMissedEvents, registerWsServer } from './lib/ws-broadcast.js';
import { bootstrapJobs } from './jobs/index.js';
import { bootstrapSubscribers } from './subscribers/index.js';
import { replayAllUndeliveredEvents } from './services/domain-events.service.js';
import { workflowEngineRoutes } from './routes/workflow-engine.routes.js';
import { registerBuiltInEntityProviders } from './services/entity-providers.js';
import { initAisTracker, stopAisTracker } from './jobs/ais-tracker.js';

import { authRoutes } from './routes/auth.routes.js';
import { tenantRoutes } from './routes/tenant.routes.js';
import { shipmentRoutes } from './routes/shipments.routes.js';
import { customerRoutes } from './routes/customers.routes.js';
import { leadsRoutes } from './routes/leads.routes.js';
import { dealsRoutes } from './routes/deals.routes.js';
import { crmActivityRoutes } from './routes/crm-activity.routes.js';
import { crmLabelsRoutes } from './routes/crm-labels.routes.js';
import { crmSmartViewsRoutes } from './routes/crm-smart-views.routes.js';
import { crmTasksRoutes }  from './routes/crm-tasks.routes.js';
import { crmQuotasRoutes } from './routes/crm-quotas.routes.js';
import { crmAssignmentRulesRoutes } from './routes/crm-assignment-rules.routes.js';
import { crmTerritoriesRoutes }     from './routes/crm-territories.routes.js';
import { crmLeadStagesRoutes }      from './routes/crm-lead-stages.routes.js';
import { crmCustomFieldsRoutes } from './routes/crm-custom-fields.routes.js';
import { crmLeadScoringRoutes } from './routes/crm-lead-scoring.routes.js';
import { crmPipelineStagesRoutes } from './routes/crm-pipeline-stages.routes.js';
import { crmSearchRoutes } from './routes/crm-search.routes.js';
import { workflowRoutes } from './routes/workflows.routes.js';
import { workflowTemplateRoutes } from './routes/workflow-templates.routes.js';
import { documentRoutes } from './routes/documents.routes.js';
import { financeRoutes } from './routes/finance.routes.js';
import { financeExpensesRoutes } from './routes/financeExpenses.routes.js';
import { financeExpenseReportRoutes } from './routes/finance-expense-reports.routes.js';
import { pettiRoutes } from './routes/petti.routes.js';
import { travelRoutes } from './routes/travel.routes.js';
import { tumaRoutes } from './routes/tuma.routes.js';
import { lexcoreRoutes } from './routes/lexcore.routes.js';
import { registerLegalRoutes } from './routes/legal.routes.js';
import { ngaoRoutes } from './routes/ngao.routes.js';
import { gulaxRoutes } from './routes/gulax.routes.js';
import { tumaParcelsRoutes } from './routes/tuma-parcels.routes.js';
import { ngaoCrudRoutes } from './routes/ngao-crud.routes.js';
import { gulaxCrudRoutes } from './routes/gulax-crud.routes.js';
import { gulaxWorkshopRoutes } from './routes/gulax-workshop.routes.js';
import { gulaxStoreRoutes } from './routes/gulax-store.routes.js';
import { gulaxPlatformRoutes } from './routes/gulax-platform.routes.js';
import { gulaxAngaExtraRoutes } from './routes/gulax-anga-extra.routes.js';
import { gulaxCatalogRoutes } from './routes/gulax-catalog.routes.js';
import { gulaxDiagramsRoutes } from './routes/gulax-diagrams.routes.js';
import { gulaxYardRoutes, gulaxPublicBookingRoutes } from './routes/gulax-yard.routes.js';
import { gulaxAssetRoutes } from './routes/gulax-assets.routes.js';
import { sealDockRoutes } from './routes/seal-dock.routes.js';
import { sealSlottingRoutes } from './routes/seal-slotting.routes.js';
import { dockScheduleRoutes } from './routes/dock-schedule.routes.js';
import { dispatchRoutes, driverItineraryRoutes } from './routes/dispatch.routes.js';
import { opsExceptionRoutes } from './routes/ops-exceptions.routes.js';
import { gulaxFinancingRoutes } from './routes/gulax-financing.routes.js';
import { gulaxSupplierPortalRoutes, gulaxSupplierLinkRoutes } from './routes/gulax-supplier-portal.routes.js';
import { gulaxHireRoutes } from './routes/gulax-hire.routes.js';
import { gulaxImportRoutes } from './routes/gulax-imports.routes.js';
import { gulaxRecallRoutes } from './routes/gulax-recalls.routes.js';
import { gulaxSpecialistRoutes } from './routes/gulax-specialist.routes.js';
import { gulaxSharingRoutes, gulaxShareLinkRoutes } from './routes/gulax-sharing.routes.js';
import { gulaxFinanceMarketRoutes, gulaxFinanceProviderAdminRoutes } from './routes/gulax-finance-market.routes.js';
import { gulaxInsuranceMarketRoutes, gulaxInsuranceProviderAdminRoutes } from './routes/gulax-insurance-market.routes.js';
import { gulaxEcosystemRoutes, gulaxOffersAdminRoutes } from './routes/gulax-ecosystem.routes.js';
import { gulaxPlatformAdminRoutes } from './routes/gulax-platform-admin.routes.js';
import { gulaxIntegrationsRoutes } from './routes/gulax-integrations.routes.js';
import { gulaxBusinessAppsRoutes } from './routes/gulax-business-apps.routes.js';
import { gulaxMarketplaceRoutes } from './routes/gulax-marketplace.routes.js';
import { gulaxAngaRoutes } from './routes/gulax-anga.routes.js';
import { gulaxAngaQuotesRoutes } from './routes/gulax-anga-quotes.routes.js';
import { gulaxAngaAogRoutes } from './routes/gulax-anga-aog.routes.js';
import { gulaxAngaInventoryRoutes } from './routes/gulax-anga-inventory.routes.js';
import { notesRoutes } from './routes/notes.routes.js';
import { analyticsRoutes } from './routes/analytics.routes.js';
import { notificationRoutes } from './routes/notifications.routes.js';
import { webhookRoutes } from './routes/webhooks.routes.js';
import { supportVoiceRoutes } from './routes/support-voice.routes.js';
import { billingWebhookRoutes } from './routes/billing-webhooks.routes.js';
import { invoiceGatewayWebhookRoutes } from './routes/invoice-gateway-webhooks.routes.js';
import { declarationRoutes } from './routes/declarations.routes.js';
import { referenceRoutes } from './routes/reference.routes.js';
import { sanctionsRoutes } from './routes/sanctions.routes.js';
import { dangerousGoodsRoutes } from './routes/dangerous-goods.routes.js';
import { deliveryDocumentsRoutes } from './routes/delivery-documents.routes.js';
import { depotRoutes } from './routes/depot.routes.js';
import { demurrageRoutes } from './routes/demurrage.routes.js';
import { quotationRoutes } from './routes/quotations.routes.js';
import { freightBookingRoutes } from './routes/freight-booking.routes.js';
import { rateCardRoutes } from './routes/rate-card.routes.js';
import { consignmentRoutes } from './routes/consignments.routes.js';
import { ocrRoutes } from './routes/ocr.routes.js';
import { hrRoutes } from './routes/hr.routes.js';
import { attendanceDevicesRoutes } from './routes/attendance-devices.routes.js';
import { deviceIngestRoutes } from './routes/device-ingest.routes.js';
import { presenceRoutes } from './routes/presence.routes.js';
import { callsRoutes, callsPublicRoutes } from './routes/calls.routes.js';
import { payrollRoutes } from './routes/payroll.routes.js';
import { identityRoutes } from './routes/identity.routes.js';
import { calendarRoutes } from './routes/calendar.routes.js';
import { leaveRoutes } from './routes/leave.routes.js';
import { overtimeRoutes } from './routes/overtime.routes.js';
import { hrCasesRoutes } from './routes/hr-cases.routes.js';
import { hrChecklistsRoutes } from './routes/hr-checklists.routes.js';
import { hrBenefitsRoutes } from './routes/hr-benefits.routes.js';
import { hrTrainingRoutes } from './routes/hr-training.routes.js';
import { activityRoutes } from './routes/activity.routes.js';
import { activityMonitorRoutes } from './routes/activity-monitor.routes.js';
import { orgChartRoutes }   from './routes/org-chart.routes.js';
import { permissionsRoutes } from './routes/permissions.routes.js';
import { tenantLogoRoutes } from './routes/tenant-logo.routes.js';
import { invoicePaymentRoutes } from './routes/invoice-payment.routes.js';
import { invoiceRoutes }  from './routes/invoices.routes.js';
import { finopsLandedCostRoutes } from './routes/finops-landed-cost.routes.js';
import { creditNoteRoutes } from './routes/credit-notes.routes.js';
import { fixedAssetRoutes } from './routes/fixed-assets.routes.js';
import { budgetRoutes } from './routes/budgets.routes.js';
import { bankReconciliationRoutes } from './routes/bank-reconciliation.routes.js';
import { fxRateRoutes } from './routes/fx-rates.routes.js';
import { glPeriodRoutes } from './routes/gl-periods.routes.js';
import { paymentRoutes }  from './routes/payments.routes.js';
import { chatRoutes } from './routes/chat.routes.js';
import escalationsRoutes from './routes/escalations.routes.js';
import { productRoutes }  from './routes/products.routes.js';
import { taxCodeRoutes }  from './routes/tax-codes.routes.js';
import { vatPeriodRoutes } from './routes/vat-periods.routes.js';
import { lensRoutes } from './routes/lens.routes.js';
import { ondiRoutes }     from './routes/ondi.routes.js';
import { ondiAuthRoutes } from './routes/ondi-auth.routes.js';
import { ondiSamlRoutes } from './routes/ondi-saml.routes.js';
import { ondiSamlIdpRoutes } from './routes/ondi-saml-idp.routes.js';
import { ondiOauthRoutes } from './routes/ondi-oauth.routes.js';
import { oidcDiscoveryRoutes } from './routes/oidc-discovery.routes.js';
import { mcpRoutes } from './routes/mcp.routes.js';
import { trackingRoutes } from './routes/tracking.routes.js';
import { trackingDeviceRoutes } from './routes/tracking-device.routes.js';
import { fleetOpsRoutes } from './routes/fleetOps.routes.js';
import { trailersRoutes } from './routes/trailers.routes.js';
import { fleetComplianceRoutes } from './routes/fleetCompliance.routes.js';
import { fleetCommsRoutes } from './routes/fleetComms.routes.js';
import { fleetAnalyticsRoutes } from './routes/fleetAnalytics.routes.js';
import { warehouseRoutes } from './routes/warehouse.routes.js';
import { cargoLoadingRoutes } from './routes/cargoLoading.routes.js';
import { cargoDamageClaimsRoutes } from './routes/cargo-damage-claims.routes.js';
import { vehicleDetailRoutes } from './routes/vehicleDetail.routes.js';
import { billRoutes }     from './routes/bills.routes.js';
import { whtRoutes }      from './routes/wht.routes.js';
import { citRoutes }      from './routes/cit.routes.js';
import { deferredTaxRoutes } from './routes/deferred-tax.routes.js';
import { dividendRoutes } from './routes/dividends.routes.js';
import { fxRevaluationRoutes } from './routes/fx-revaluation.routes.js';
import { apApprovalWorkflowRoutes } from './routes/ap-approval-workflows.routes.js';
import { customerCreditRoutes } from './routes/customer-credits.routes.js';
import { giftCardRoutes } from './routes/gift-cards.routes.js';
import { loyaltyRoutes } from './routes/loyalty.routes.js';
import { warrantyRoutes } from './routes/warranty.routes.js';
import { resourceBookingRoutes } from './routes/resource-booking.routes.js';
import { settingsRoutes } from './routes/settings.routes.js';
import { mailOAuthRoutes } from './routes/mail-oauth.routes.js';
import { reportsRoutes } from './routes/reports.routes.js';
import { aiRoutes } from './routes/ai.routes.js';
import { agentRoutes } from './routes/agent.routes.js';
import { trackerRoutes, trackerPublicRoutes } from './routes/tracker.routes.js';
import { cargoDashboardRoutes } from './routes/cargo-dashboard.routes.js';
import { glRoutes } from './routes/gl.routes.js';
import { purchaseOrderRoutes } from './routes/purchase-orders.routes.js';
import { supplierRoutes } from './routes/suppliers.routes.js';
import { accountingIntegrationRoutes } from './routes/accounting-integration.routes.js';
import { accountingOAuthRoutes } from './routes/accounting-oauth.routes.js';
import { nexusHRRoutes } from './routes/nexushr.routes.js';
import { axisLifecycleRoutes } from './routes/axis-lifecycle.routes.js';
import { contactsRoutes } from './routes/contacts.routes.js';
import { partiesRoutes } from './routes/parties.routes.js';
import { contactsSyncRoutes } from './routes/contacts-sync.routes.js';
import { emailRoutes, emailSendRoutes } from './routes/email.routes.js';
import { emailReceiptRoutes } from './routes/email-receipt.routes.js';
import { emailAccountRoutes } from './routes/email-account.routes.js';
import { emailSignaturesRoutes } from './routes/email-signatures.routes.js';
import { emailIdentitiesRoutes } from './routes/email-identities.routes.js';
import { emailFiltersRoutes } from './routes/email-filters.routes.js';
import { emailMetaRoutes } from './routes/email-meta.routes.js';
import { emailTemplatesRoutes } from './routes/email-templates.routes.js';
import { commEventsRoutes, marketplaceEmailRoutes } from './routes/comm-events.routes.js';
import { syncCommEventRegistry } from './config/comm-event-registry.js';
import { installDefaultMarketplaceTemplates, seedMarketplaceTemplates } from './services/marketplace-seed.service.js';
import { complyRoutes } from './routes/comply.routes.js';
import { sealRoutes } from './routes/seal.routes.js';
import { sealYardMoveRoutes } from './routes/seal-yard-moves.routes.js';
import { sealFacilityRoutes } from './routes/seal-facility.routes.js';
import { sealTariffRoutes } from './routes/seal-tariffs.routes.js';
import { sealTerminalRoutes } from './routes/seal-terminal.routes.js';
import { sealDocumentRoutes } from './routes/seal-documents.routes.js';
import { sealExaminationRoutes } from './routes/seal-examinations.routes.js';
import { sealStockAccountRoutes } from './routes/seal-stock-account.routes.js';
import { sealWarehouseOpsRoutes } from './routes/seal-warehouse-ops.routes.js';
import { sealDeclarationRoutes } from './routes/seal-declarations.routes.js';
import { sealBillingRoutes } from './routes/seal-billing.routes.js';
import { sealCrmLinkRoutes } from './routes/seal-crm-link.routes.js';
import { sealTasksRoutes } from './routes/seal-tasks.routes.js';
import { sealEquipmentRoutes } from './routes/seal-equipment.routes.js';
import { sealSensorsRoutes } from './routes/seal-sensors.routes.js';
import { sealAutomationRoutes } from './routes/seal-automation.routes.js';
import { sealFulfillmentRoutes } from './routes/seal-fulfillment.routes.js';
import { sealLedgerAnchorRoutes } from './routes/seal-ledger-anchor.routes.js';
import { declarationLedgerAnchorRoutes } from './routes/declaration-ledger-anchor.routes.js';
import { inventoryCatalogRoutes } from './routes/inventory-catalog.routes.js';
import { inventoryStockRoutes } from './routes/inventory-stock.routes.js';
import { inventoryCountsRoutes } from './routes/inventory-counts.routes.js';
import { inventoryTasksRoutes } from './routes/inventory-tasks.routes.js';
import { hudubiRoutes } from './routes/hudubi.routes.js';
import { metricsRoutes } from './routes/metrics.routes.js';
import { dataQualityRoutes } from './routes/data-quality.routes.js';
import { cmsRoutes } from './routes/cms.routes.js';
import { cmsContentRoutes } from './routes/cms-content.routes.js';
import { cmsTemplatesRoutes } from './routes/cms-templates.routes.js';
import { cmsFormsRoutes } from './routes/cms-forms.routes.js';
import { cmsAnalyticsRoutes } from './routes/cms-analytics.routes.js';
import { cmsImportExportRoutes } from './routes/cms-import-export.routes.js';
import { cmsExperimentsRoutes } from './routes/cms-experiments.routes.js';
import { cmsEnterpriseRoutes } from './routes/cms-enterprise.routes.js';
import { complyOcrRoutes } from './routes/comply-ocr.routes.js';
import { complyLegalRoutes } from './routes/comply-legal.routes.js';
import { superAdminRoutes } from './routes/superadmin.routes.js';
import { superAdminSigningCertRoutes } from './routes/superadmin-signing-cert.routes.js';
import { superAdminReportsRoutes } from './routes/superadmin-reports.routes.js';
import { superAdminTradeWizardRoutes } from './routes/superadmin-trade-wizard.routes.js';
import { superAdminKybRoutes } from './routes/superadmin-kyb.routes.js';
import { superAdminReferralsRoutes } from './routes/superadmin-referrals.routes.js';
import { referralsRoutes } from './routes/referrals.routes.js';
import { announcementRoutes, superAdminAnnouncementRoutes, tenantAnnouncementRoutes } from './routes/announcements.routes.js';
import { intelligenceRoutes } from './routes/intelligence.routes.js';
import { queryBuilderRoutes } from './routes/query-builder.routes.js';
import { onboardingRoutes } from './routes/onboarding.routes.js';
import { packagesRoutes } from './routes/packages.routes.js';
import { addonsRoutes } from './routes/addons.routes.js';
import { locationsRoutes } from './routes/locations.routes.js';
import { traRoutes } from './routes/tra.routes.js';
import { customsRoutes } from './routes/customs.routes.js';
import { advancedCalculatorRoutes } from './routes/advanced-calculators.routes.js';
import { tradeWizardRoutes } from './routes/trade-wizard.routes.js';
import { filesRoutes, filesPublicRoutes } from './routes/files.routes.js';
import { cloudComplianceRoutes } from './routes/cloud-compliance.routes.js';
import { drivesRoutes } from './routes/drives.routes.js';
import { orgRoutes } from './routes/org.routes.js';
import { orgModelRoutes, industryRegistryRoutes, platformAuditRoutes } from './routes/org-model.routes.js';
import { zentraRoutes } from './routes/zentra.routes.js';
import { governanceRoutes } from './routes/governance.routes.js';
import { governanceRequestRoutes } from './routes/governance-requests.routes.js';
import { pulseRoutes } from './routes/pulse.routes.js';
import { pulsePublicRoutes } from './routes/pulse-public.routes.js';
import { pulseCampaignRoutes } from './routes/pulse-campaigns.routes.js';
import { pulseJourneyRoutes } from './routes/pulse-journeys.routes.js';
import { pulseFormRoutes } from './routes/pulse-forms.routes.js';
import { pulseAiRoutes } from './routes/pulse-ai.routes.js';
import { pulseSocialRoutes } from './routes/pulse-social.routes.js';
import { pulseAdsRoutes } from './routes/pulse-ads.routes.js';
import { pulseAbmRoutes } from './routes/pulse-abm.routes.js';
import { requirementDefRoutes, lifecycleRoutes, jurisdictionPackRoutes } from './routes/permit-engine.routes.js';
import { permitCaptureRoutes, permitCheckRoutes, appCoverageRoutes } from './routes/permit-check.routes.js';
import { renewalFinanceRoutes } from './routes/renewal-finance.routes.js';
import { workflowDefRoutes, matrixRoutes, workflowInstanceRoutes } from './routes/industry-workflow.routes.js';
import { launchPlannerRoutes } from './routes/launch-planner.routes.js';
import { portfolioRoutes, mandateRoutes, engagementRoutes } from './routes/consultant-delegation.routes.js';
import { listingRoutes, enquiryRoutes, quotationRoutes as marketplaceQuotationRoutes, assignmentRoutes, disputeRoutes } from './routes/marketplace.routes.js';
import { platformMetricsRoutes, tenantMetricsRoutes, resourceLimitRoutes, jobRoutes, bulkOperationRoutes } from './routes/enterprise-metrics.routes.js';
import { organizationsRoutes } from './routes/organizations.routes.js';
import supportRoutes from './routes/support.routes.js';
import { supportNetworkRoutes } from './routes/support-network.routes.js';
import { platformRoutes } from './routes/platform.routes.js';
import { privacyPolicyRoutes } from './routes/privacy-policy.routes.js';
import { landedCostShareRoutes } from './routes/landed-cost-share.routes.js';
import { shipmentReportPublicRoutes } from './routes/shipment-report-public.routes.js';
import { entitlementsRoutes } from './routes/entitlements.routes.js';
import { financeCapabilitiesRoutes } from './routes/finance-capabilities.routes.js';
import { financeIndustryWorkRoutes } from './routes/finance-industry-work.routes.js';
import { posRoutes } from './routes/pos.routes.js';
import { relatedRecordsRoutes } from './routes/related-records.routes.js';
import { apiKeysRoutes } from './routes/api-keys.routes.js';
import { platformPartiesRoutes } from './routes/platform-parties.routes.js';
import { storeRoutes } from './routes/store.routes.js';
import { fintechRoutes } from './routes/fintech.routes.js';
import { searchRoutes } from './routes/search.routes.js';
import { workspaceCockpitRoutes } from './routes/workspace-cockpit.routes.js';
import { tasksRoutes } from './routes/tasks.routes.js';
import { taskProjectsRoutes } from './routes/task-projects.routes.js';
import { contractsRoutes } from './routes/contracts.routes.js';
import securityRoutes from './routes/security.routes.js';
import billingRoutes from './routes/billing.routes.js';
import platformSupportRoutes from './routes/platform-support.routes.js';
import { staffConsoleRoutes, staffEntryRoutes } from './routes/staff-console.routes.js';
import { staffDataRoutes } from './routes/staff-data.routes.js';
import { dataSharingRoutes, dataProductBuyerRoutes } from './routes/data-products.routes.js';
import { staffCaseRoutes, customerAccessApprovalRoutes } from './routes/staff-cases.routes.js';
import publicSupportRoutes from './routes/public-support.routes.js';
import { workflowStudioRoutes } from './routes/workflow-studio.routes.js';
import { onsiteRoutes } from './routes/onsite.routes.js';
import { onsiteAgencyRoutes } from './routes/onsite-agency.routes.js';
import { onsiteAgencyManageRoutes } from './routes/onsite-agency-manage.routes.js';
import { onsitePlanRoutes } from './routes/onsite-plan.routes.js';
import { onsiteAgencyClientRoutes } from './routes/onsite-agency-client.routes.js';
import { onsiteAgencyDirectoryPublicRoutes, onsiteAgencyDirectoryManageRoutes } from './routes/onsite-agency-directory.routes.js';
import { onsiteBackupsRoutes } from './routes/onsite-backups.routes.js';
import { isMeteredPath, incrementUsage, incrementAppUsage } from './lib/usage.js';
import { signDocumentsRoutes } from './routes/sign-documents.routes.js';
import { signRoutes, signPublicRoutes } from './routes/sign.routes.js';
import { signStampsRoutes } from './routes/sign-stamps.routes.js';
import { signVersionsRoutes } from './routes/sign-versions.routes.js';
import { signSealAdminRoutes } from './routes/sign-seal-admin.routes.js';
import { signForensicsRoutes } from './routes/sign-forensics.routes.js';
import { signMattersRoutes } from './routes/sign-matters.routes.js';
import { signJurisdictionRoutes } from './routes/sign-jurisdiction.routes.js';
import { signAiAssistRoutes } from './routes/sign-ai-assist.routes.js';
import { signBillingRoutes } from './routes/sign-billing.routes.js';
import { signPdfToolsRoutes } from './routes/sign-pdf-tools.routes.js';
import { bookingPublicRoutes } from './routes/booking.routes.js';
import { calendarSyncRoutes } from './routes/calendar-sync.routes.js';
import { smsRoutes, smsWebhookRoutes } from './routes/sms.routes.js';
import { setupGuideRoutes } from './routes/setup-guide.routes.js';
import { helpRoutes } from './routes/help.routes.js';
import { developerRoutes } from './routes/developer.routes.js';
import { projectOsRoutes } from './routes/project-os.routes.js';
import { projectEquipmentRoutes } from './routes/project-equipment.routes.js';
import { fieldPolicyRoutes } from './routes/field-policy.routes.js';
import { dsrRoutes } from './routes/data-subject-requests.routes.js';
import { consentRoutes } from './routes/consent.routes.js';
import { privacyAdminRoutes } from './routes/privacy-admin.routes.js';
import { isDriverError, driverErrorResponse } from './utils/db-errors.js';
import { requestIdFrom, runWithRequest } from './lib/request-context.js';
import { installOutboundTimeout } from './lib/outbound-timeout.js';

// No outbound call waits forever for a silent provider (lib/outbound-timeout.ts).
installOutboundTimeout();

const server = fastify({
  // Route both product names through the existing entitlement, OAuth and audit hooks.
  rewriteUrl: req => (req.url ?? '/').replace(/^\/v1\/gereji(?=\/|\?|$|-(?:booking|share|supplier-link)(?:\/|\?|$))/, '/v1/gulax'),
  logger: {
    level: env.LOG_LEVEL,
    redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]'],
    serializers: {
      req: request => ({ method: request.method, url: request.url?.split('?')[0].replace(/(\/v1\/tracker\/shared\/)[^/]+/, '$1[redacted]'), remoteAddress: request.ip }),
    },
  },
  // Default (1 MiB) is too small for base64-encoded image payloads (branding
  // logos/favicons, etc.) sent as plain JSON rather than multipart uploads.
  bodyLimit: 15 * 1024 * 1024, // 15 MiB
  // Deployment is a single VPS with nginx terminating TLS and reverse-proxying
  // to this app on localhost — so the peer address Node sees on every request
  // is nginx's own loopback address, never the visitor's. Without this, every
  // request looks like it came from 127.0.0.1: the per-IP rate limits below
  // (login, forgot-password, etc.) would either lump every real visitor into
  // one shared bucket or, worse, be trivially bypassable by whoever's first.
  // 'loopback' (127.0.0.1/8, ::1/128) means X-Forwarded-For is only honoured
  // when the immediate connection is from localhost — i.e. only when it
  // actually came through nginx — so it can't be spoofed by a request that
  // reaches the app directly from the public internet.
  trustProxy: env.TRUST_PROXY === '1' ? (_address: string, hop: number) => hop < 1 : 'loopback',
  // One id per request, end to end (lib/request-context.ts): the gateway's
  // X-Request-ID when it is a plain token, else a new one.
  genReqId: (req) => requestIdFrom(req.headers['x-request-id']),
});

// Every hook and handler after this runs inside the request's context, and
// every response says which request it was.
server.addHook('onRequest', (request, _reply, done) => runWithRequest({ requestId: String(request.id) }, done));
server.addHook('onSend', async (request, reply, payload) => {
  reply.header('x-request-id', String(request.id));
  return payload;
});

// Bootstrap fastify server setup.
//
// Split from main() so a test file can get a fully-configured Fastify
// instance (every plugin and route registered, real database behind it)
// without also starting BullMQ job scheduling, the AIS tracker poller, or
// binding a real network port — none of which `.inject()`-based HTTP tests
// need or want running. Errors still propagate to main()'s own try/catch
// exactly as before; this function carries no error handling of its own.
let registered: Promise<any> | null = null;
export async function registerApp() {
  // Idempotent: several test files each import { registerApp } and call it
  // in their own beforeAll — registering ~176 routes twice on the same
  // Fastify singleton would throw (or at least double-register), so a
  // second call just returns the already-built instance instead of
  // re-running every server.register() again.
  if (registered) return registered;
  registered = (async () => {
  {
    // 1. Plugins

    // Security headers on every response. CSP is left off for now rather than
    // guessed at — this server also hosts Swagger UI at /docs (inline
    // scripts/styles), and a wrong CSP would silently break the docs page
    // with no error anywhere but the browser console. nosniff/frameguard/HSTS
    // carry real value with zero compatibility risk; CSP is a follow-up once
    // it's been tuned against /docs specifically.
    await server.register(helmet, {
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' }, // the SPA on a different origin fetches this API directly
    });

    // SuperAdmin ▸ Settings ▸ API & Webhooks' "Allowed CORS Origins" used to
    // be saved and never read. It's layered ON TOP of env.CORS_ORIGINS —
    // never a replacement for it — so a mistake in that field can add an
    // unwanted extra origin but can never break the SPA's own known-good
    // origin from talking to its own API.
    const baseCorsOrigins = trustedOrigins();
    await server.register(cors, {
      origin: (origin, cb) => {
        if (!origin || baseCorsOrigins.includes(origin)) return cb(null, true);
        getPlatformApiSettings()
          .then(s => cb(null, s.corsOrigins.includes(origin)))
          .catch(() => cb(null, false));
      },
      credentials: true,
    });

    // Registered before `jwt` so `request.cookies` is populated by the time
    // any custom JWT extractor reads it. Unsigned: the JWT payload itself is
    // already signed/tamper-evident, no need for a second cookie-signing secret.
    await server.register(cookie);

    await server.register(jwt, {
      secret: env.JWT_SECRET,
      verify: { extractToken },
    });

    await server.register(multipart, {
      limits: {
        fileSize: 50 * 1024 * 1024, // 50MB
      },
    });

    await server.register(websocket);
    registerWsServer(server);

    // Public/partner API layer — schema-driven docs + per-key/per-IP rate limiting.
    await server.register(swagger, {
      openapi: {
        info: { title: 'Hudumika API', version: '1.0.0', description: 'Internal + partner API for the Hudumika platform.' },
        servers: [{ url: `http://localhost:${env.APP_PORT}` }],
        components: {
          securitySchemes: {
            apiKey: { type: 'apiKey', name: 'x-api-key', in: 'header' },
            bearerAuth: { type: 'http', scheme: 'bearer' },
          },
        },
      },
    });
    await server.register(swaggerUi, {
      routePrefix: '/docs',
    });

    await server.register(rateLimit, {
      global: true,
      // SuperAdmin ▸ Settings ▸ API & Webhooks' "Rate Limit" field overrides
      // the session ceiling when set (0 = untouched default, use the
      // built-in 1200/min) — previously saved and never read. Partner API
      // keys keep their own fixed, narrower 300/min regardless: that ceiling
      // exists to protect the platform from a partner integration, not to be
      // loosened by a setting meant for normal app sessions.
      max: async (request: any) => {
        if (request.apiKeyScopes) return 300;
        const { rateLimit: platformLimit } = await getPlatformApiSettings();
        return platformLimit > 0 ? platformLimit : 1200;
      },
      timeWindow: '1 minute',
      // Headers are unverified at onRequest; rotating arbitrary API keys must
      // not create a fresh rate-limit bucket for every request.
      keyGenerator: (request: any) => request.ip,
    });

    // A route validating its body/params with a zod schema throws ZodError on
    // bad input — without this handler Fastify's default catch-all treats it
    // as an unhandled 500 (wrong status code, and in dev mode leaks the raw
    // Zod issue structure/stack). One handler here means every route that
    // adopts zod gets a clean 400 for free, rather than each call site
    // needing its own try/catch around .parse().
    server.setErrorHandler((error, request, reply) => {
      if (error instanceof Error && error.name === 'ZodError') {
        const zodError = error as unknown as { issues: { path: (string | number)[]; message: string }[] };
        return reply.status(400).send({
          error: 'Validation failed',
          details: zodError.issues.map(i => ({ field: i.path.join('.'), message: i.message })),
        });
      }
      // A raw pg/Kysely driver error (constraint violation, invalid input
      // syntax, permission denied, etc.) carries Postgres-specific fields — a
      // 5-character SQLSTATE `code` plus `severity`/`table`/`constraint` —
      // that no application-thrown Error has. Its .message routinely leaks
      // schema internals (table/column/constraint names) or literal row
      // values ("Key (email)=(x@y.com) already exists"), which used to reach
      // the client verbatim through this same fallback on any route that
      // didn't wrap its own DB calls in a try/catch. Every other thrown Error
      // — the many call sites across this codebase that intentionally
      // `throw new Error('a clear, safe message')` to surface a friendly
      // explanation via this exact handler — is left untouched.
      // Most such errors are the caller's own input (a malformed id, a
      // duplicate, a record still in use) — driverErrorResponse maps those to
      // the accurate 4xx with a fixed message; anything else stays a 500.
      if (isDriverError(error)) {
        const e = error as { code: string; column?: string; constraint?: string; detail?: string; table?: string; message?: string };
        request.log.error({ code: e.code, column: e.column, constraint: e.constraint, table: e.table, detail: e.detail, method: request.method, route: request.routeOptions.url }, 'Database operation failed');
        const { status, error: message } = driverErrorResponse(e);
        const body: Record<string, unknown> = { error: message };
        if (env.APP_ENV !== 'production') {
          body.debug = { code: e.code, column: e.column, constraint: e.constraint, table: e.table, detail: e.detail };
        }
        return reply.status(status).send(body);
      }

      const statusCode = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
      if (env.APP_ENV === 'production' && !(typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500)) {
        request.log.error({ type: error instanceof Error ? error.name : 'UnknownError' }, 'Request failed');
        return reply.status(500).send({ error: 'Internal Server Error' });
      }
      return reply.send(error);
    });

    // 2. Decorators & Middlewares
    // Staff console deployment split (env.API_SURFACE). Decided before any
    // route runs, from the path only, so a refused surface never reaches auth
    // or a handler.
    if (env.API_SURFACE !== 'all') {
      const STAFF_ONLY = ['/v1/staff', '/v1/staff-entry', '/v1/superadmin', '/v1/lens'];
      // The former /admin pages (now console tools) also call the package and
      // add-on catalogue, CMS platform pages and the operator's SMS gateways.
      const ADMIN_ALLOWED = ['/v1/staff', '/v1/staff-entry', '/v1/superadmin', '/v1/lens', '/v1/packages', '/v1/addons', '/v1/cms/platform-admin', '/v1/sms/gateways', '/auth', '/health', '/v1/platform', '/v1/notifications', '/v1/presence',
        '/v1/identity', '/v1/avatars', '/v1/search', '/v1/users/me', '/v1/settings/me', '/.well-known/openid-configuration', '/jwks.json',
        ...env.ADMIN_SURFACE_EXTRA_PREFIXES.split(',').map(s => s.trim()).filter(Boolean)];
      const under = (path: string, prefixes: string[]) => prefixes.some(p => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`));
      server.addHook('onRequest', async (request, reply) => {
        const path = request.url.split('?')[0];
        if (env.API_SURFACE === 'customer' && under(path, STAFF_ONLY)) return reply.status(404).send({ error: 'Not found' });
        if (env.API_SURFACE === 'admin' && !under(path, ADMIN_ALLOWED)) return reply.status(404).send({ error: 'Not found' });
      });
    }
    await server.register(authPlugin);

    // Usage tracking — every request that authenticated (session or API key) gets
    // one row here; feeds GET /v1/api-keys/usage and any future admin dashboard.
    server.addHook('onResponse', async (request, reply) => {
      const user = (request as any).user;
      if (!user?.tenant_id) return;
      const apiKeyId = user.sub?.startsWith('apikey:') ? user.sub.slice('apikey:'.length) : null;
      await withTenant(user.tenant_id, trx => trx.insertInto('api_usage_events').values({
        tenant_id: user.tenant_id,
        api_key_id: apiKeyId,
        method: request.method,
        path: request.routeOptions?.url || request.url,
        status_code: reply.statusCode,
        duration_ms: Math.round(reply.elapsedTime ?? 0),
      }).execute()).catch(() => request.log.error('API usage recording failed'));
    });

    // Monthly plan usage metering — counts successful item-creating POSTs
    // against the tenant's package cap. Enforcement (402 when over the cap)
    // happens earlier, in authenticate() (middleware/auth.ts), since that's
    // the one preHandler every route already runs; this just records the
    // count once we know the request actually succeeded. The per-app counter
    // (request.meteredAppId, stashed by requireEntitlement()'s checkEntitlement
    // in middleware/entitlement.ts) only exists for requests that passed
    // through an entitlement check — most of the platform, but not every
    // unguarded route — same enforcement point as the per-app quota itself.
    server.addHook('onResponse', async (request, reply) => {
      const user = (request as any).user;
      if (!user?.tenant_id) return;
      if (request.method !== 'POST') return;
      if (reply.statusCode < 200 || reply.statusCode >= 300) return;
      if (!isMeteredPath(request.routeOptions?.url || request.url)) return;
      incrementUsage(user.tenant_id).catch(() => {});
      const appId = request.meteredAppId;
      if (appId) incrementAppUsage(user.tenant_id, appId).catch(() => {});
    });

    // Zentra: record every refused (403) request and every file download,
    // for every app, as server-observed audit telemetry.
    registerZentraTelemetryHooks(server);
    // Zentra access policies, enforced in the apps that own the records.
    registerZentraPolicyEnforcement(server);

    // 3. WebSocket handler — authenticated and tenant-tagged the same way
    // the Bliss calls-signal socket already does (routes/calls.routes.ts):
    // browsers can't set an Authorization header on a WS handshake, but they
    // DO send cookies, so the same httpOnly access cookie every REST request
    // uses (extractToken(), lib/cookies.ts) authenticates the connection. No
    // CORS preflight applies to a WS upgrade, so origin is checked here
    // explicitly instead of relying on the CORS plugin (which never runs for
    // this route at all). Every broadcast call site MUST go through
    // broadcastToTenant() (lib/ws-broadcast.ts) using the tenantId tagged
    // below — sending straight to `.clients` leaks every tenant's live
    // events (ticket messages, vehicle positions, invoices...) to every
    // connected client platform-wide, authenticated or not, which is exactly
    // how this endpoint used to work.
    server.get('/ws', { websocket: true }, (socket: any, req) => {
      const origin = String(req.headers?.origin || '');
      if (origin && !trustedOrigins().includes(origin)) {
        try { socket.close(4001, 'unauthorized'); } catch { /* ignore */ }
        return;
      }

      let claims: any;
      try {
        const token = extractToken(req as any);
        if (!token) throw new Error('no session');
        claims = server.jwt.verify(token);
      } catch {
        try { socket.close(4001, 'unauthorized'); } catch { /* ignore */ }
        return;
      }
      if (!claims?.sub || !claims?.tenant_id || claims.typ === 'refresh' || claims.typ === 'guest') {
        try { socket.close(4001, 'unauthorized'); } catch { /* ignore */ }
        return;
      }

      socket.tenantId = String(claims.tenant_id);
      socket.userId = String(claims.sub);

      server.log.info(`🔌 WebSocket client connected (tenant ${socket.tenantId})`);
      socket.on('message', (message: any) => {
        // A reconnecting client sends { type: 'resume', lastSeq } to catch
        // up on events broadcast while it was offline (lib/ws-broadcast.ts).
        // Anything else is just the existing debug log — this socket has no
        // other inbound protocol.
        try {
          const parsed = JSON.parse(String(message));
          if (parsed?.type === 'resume' && typeof parsed.lastSeq === 'number') {
            const caughtUp = replayMissedEvents(socket, socket.tenantId, parsed.lastSeq);
            if (!caughtUp) {
              try { socket.send(JSON.stringify({ seq: 0, event: { type: 'resync.required' } })); } catch { /* client gone */ }
            }
            return;
          }
        } catch { /* not a resume request — fall through to the debug log */ }
        server.log.debug(`WebSocket message received: ${message}`);
      });
      socket.on('close', () => {
        server.log.info('🔌 WebSocket client disconnected');
      });
    });

    // 4. REST Routes
    await server.register(authRoutes, { prefix: '/auth' });
    await server.register(authRoutes, { prefix: '/v1/auth' });
    await server.register(shipmentRoutes, { prefix: '/v1/shipments' });
    await server.register(shipmentReportPublicRoutes, { prefix: '/v1/shipments' });
    await server.register(customerRoutes, { prefix: '/v1/customers' });
    await server.register(leadsRoutes, { prefix: '/v1/leads' });
    await server.register(dealsRoutes, { prefix: '/v1/deals' });
    await server.register(crmActivityRoutes, { prefix: '/v1/crm/activity' });
    await server.register(crmLabelsRoutes, { prefix: '/v1/crm/labels' });
    await server.register(crmSmartViewsRoutes, { prefix: '/v1/crm/smart-views' });
    await server.register(crmTasksRoutes,          { prefix: '/v1/crm/tasks' });
    await server.register(crmQuotasRoutes,         { prefix: '/v1/crm/quotas' });
    await server.register(crmAssignmentRulesRoutes, { prefix: '/v1/crm/assignment-rules' });
    await server.register(crmTerritoriesRoutes,     { prefix: '/v1/crm/territories' });
    await server.register(crmLeadStagesRoutes,      { prefix: '/v1/crm/lead-stages' });
    await server.register(crmCustomFieldsRoutes, { prefix: '/v1/crm/custom-fields' });
    await server.register(crmLeadScoringRoutes, { prefix: '/v1/crm/lead-scoring' });
    await server.register(crmPipelineStagesRoutes, { prefix: '/v1/crm/pipeline-stages' });
    await server.register(crmSearchRoutes, { prefix: '/v1/crm' });
    await server.register(workflowRoutes, { prefix: '/v1/workflows' });
    await server.register(documentRoutes, { prefix: '/v1/documents' });
    await server.register(documentRoutes, { prefix: '/v1/shipments' }); // alias: frontend uses /v1/shipments/:id/documents/...
    await server.register(financeRoutes, { prefix: '/v1/finance' });
    await server.register(financeRoutes, { prefix: '/v1/shipments' }); // alias: frontend uses /v1/shipments/:id/expenses etc.
    await server.register(financeDocumentsRoutes, { prefix: '/v1/finance/documents' });
    await server.register(financeExpensesRoutes, { prefix: '/v1/finance' });
    await server.register(financeExpenseReportRoutes, { prefix: '/v1/finance/expense-reports' });
    await server.register(financeCapabilitiesRoutes, { prefix: '/v1/finance/capabilities' });
    await server.register(financeIndustryWorkRoutes, { prefix: '/v1/finance/industries' });
    await server.register(posRoutes, { prefix: '/v1/finance/pos' });
    await server.register(pettiRoutes, { prefix: '/v1/petti' });
    await server.register(travelRoutes, { prefix: '/v1/travel' });
    await server.register(tumaRoutes, { prefix: '/v1/tuma' });
    await server.register(tumaParcelsRoutes, { prefix: '/v1/tuma' });
    await server.register(lexcoreRoutes, { prefix: '/v1/lexcore' });
    await server.register(registerLegalRoutes, { prefix: '/v1/legal' });
    await server.register(ngaoRoutes, { prefix: '/v1/ngao' });
    await server.register(ngaoCrudRoutes, { prefix: '/v1/ngao' });
    await server.register(gulaxRoutes, { prefix: '/v1/gulax' });
    await server.register(gulaxCrudRoutes, { prefix: '/v1/gulax' });
    await server.register(gulaxWorkshopRoutes, { prefix: '/v1/gulax' });
    await server.register(gulaxStoreRoutes, { prefix: '/v1/gulax/store' });
    await server.register(gulaxPlatformRoutes, { prefix: '/v1/gulax/platform' });
    await server.register(gulaxCatalogRoutes, { prefix: '/v1/gulax/catalog' });
    await server.register(gulaxDiagramsRoutes, { prefix: '/v1/gulax/diagrams' });
    await server.register(gulaxYardRoutes, { prefix: '/v1/gulax/yard' });
    await server.register(gulaxAssetRoutes, { prefix: '/v1/gulax/assets' });
    await server.register(gulaxFinancingRoutes, { prefix: '/v1/gulax/financing' });
    await server.register(gulaxSupplierPortalRoutes, { prefix: '/v1/gulax/supplier-portal' });
    await server.register(gulaxHireRoutes, { prefix: '/v1/gulax/hire' });
    await server.register(gulaxImportRoutes, { prefix: '/v1/gulax/imports' });
    await server.register(gulaxRecallRoutes, { prefix: '/v1/gulax' });
    await server.register(gulaxSpecialistRoutes, { prefix: '/v1/gulax' });
    await server.register(gulaxSharingRoutes, { prefix: '/v1/gulax/sharing' });
    await server.register(gulaxFinanceMarketRoutes, { prefix: '/v1/gulax/finance-market' });
    await server.register(gulaxFinanceProviderAdminRoutes, { prefix: '/v1/platform/gulax-finance' });
    await server.register(gulaxOffersAdminRoutes, { prefix: '/v1/platform/gulax-offers' });
    await server.register(gulaxInsuranceMarketRoutes, { prefix: '/v1/gulax/insurance-market' });
    await server.register(gulaxInsuranceProviderAdminRoutes, { prefix: '/v1/platform/gulax-insurance' });
    await server.register(gulaxPlatformAdminRoutes, { prefix: '/v1/gulax/platform-admin' });
    await server.register(gulaxEcosystemRoutes, { prefix: '/v1/gulax/ecosystem' });
    await server.register(gulaxIntegrationsRoutes, { prefix: '/v1/gulax/integrations' });
    await server.register(gulaxBusinessAppsRoutes, { prefix: '/v1/gulax/business-apps' });
    await server.register(gulaxMarketplaceRoutes, { prefix: '/v1/gulax/marketplace' });
    // Public: shared passports and contractor job links (token-scoped). See gulax-sharing.routes.ts.
    await server.register(gulaxShareLinkRoutes, { prefix: '/v1/gulax-share' });
    // Public: the supplier's private link (no login; token-scoped). See gulax-supplier-portal.routes.ts.
    await server.register(gulaxSupplierLinkRoutes, { prefix: '/v1/gulax-supplier-link' });
    // Public: customer self-booking for hourly wash bays & parking (no login; token-scoped). See gulax-yard.routes.ts.
    await server.register(gulaxPublicBookingRoutes, { prefix: '/v1/gulax-booking' });
    await server.register(gulaxAngaRoutes, { prefix: '/v1/gulax/anga' });
    await server.register(gulaxAngaQuotesRoutes, { prefix: '/v1/gulax/anga' });
    await server.register(gulaxAngaAogRoutes, { prefix: '/v1/gulax/anga' });
    await server.register(gulaxAngaInventoryRoutes, { prefix: '/v1/gulax/anga' });
    await server.register(gulaxAngaExtraRoutes, { prefix: '/v1/gulax/anga' });
    await server.register(notesRoutes, { prefix: '/v1/notes' });
    await server.register(analyticsRoutes, { prefix: '/v1/analytics' });
    await server.register(notificationRoutes, { prefix: '/v1/notifications' });
    await server.register(webhookRoutes, { prefix: '/v1/webhooks' });
    // Inbound phone calls to Bliss support lines (Africa's Talking voice callbacks).
    await server.register(supportVoiceRoutes, { prefix: '/v1/webhooks/voice' });
    await server.register(billingWebhookRoutes, { prefix: '/v1/webhooks/billing' });
    await server.register(invoiceGatewayWebhookRoutes, { prefix: '/v1/webhooks/invoice-gateway' });
    await server.register(declarationRoutes, { prefix: '/v1/declarations' });
    await server.register(declarationLedgerAnchorRoutes, { prefix: '/v1/declarations' });
    await server.register(referenceRoutes, { prefix: '/v1/reference' });
    await server.register(sanctionsRoutes, { prefix: '/v1/sanctions' });
    await server.register(dangerousGoodsRoutes, { prefix: '/v1/dangerous-goods' });
    await server.register(deliveryDocumentsRoutes, { prefix: '/v1/delivery-documents' });
    await server.register(depotRoutes, { prefix: '/v1/depot' });
    await server.register(demurrageRoutes, { prefix: '/v1/demurrage' });
    await server.register(quotationRoutes, { prefix: '/v1/quotations' });
    await server.register(freightBookingRoutes, { prefix: '/v1/freight-booking' });
    await server.register(rateCardRoutes, { prefix: '/v1/rate-card' });
    await server.register(landedCostShareRoutes, { prefix: '/v1/landed-cost-shares' });
    await server.register(consignmentRoutes, { prefix: '/v1/consignments' });
    await server.register(tenantRoutes, { prefix: '/v1/tenants' });
    await server.register(superAdminRoutes, { prefix: '/v1/superadmin' });
    await server.register(superAdminSigningCertRoutes, { prefix: '/v1/superadmin' });
    await server.register(superAdminReportsRoutes, { prefix: '/v1/superadmin/reports' });
    await server.register(superAdminTradeWizardRoutes, { prefix: '/v1/superadmin/trade-wizard' });
    await server.register(superAdminKybRoutes, { prefix: '/v1/superadmin' });
    await server.register(superAdminReferralsRoutes, { prefix: '/v1/superadmin/referrals' });
    await server.register(referralsRoutes, { prefix: '/v1/referrals' });
    await server.register(superAdminAnnouncementRoutes, { prefix: '/v1/superadmin/announcements' });
    await server.register(workflowTemplateRoutes, { prefix: '/v1/superadmin/workflow-templates' });
    await server.register(announcementRoutes, { prefix: '/v1/announcements' });
    // A workspace posting notices to its own staff, distinct from the platform's.
    await server.register(tenantAnnouncementRoutes, { prefix: '/v1/workspace/announcements' });
    await server.register(intelligenceRoutes, { prefix: '/v1/intel' });
    await server.register(queryBuilderRoutes, { prefix: '/v1/superadmin/query-builder' });
    await server.register(ocrRoutes, { prefix: '/v1/ocr' });
    await server.register(hrRoutes, { prefix: '/v1/hr' });
    // Own sub-prefix, not bare /v1/hr — hr.routes.ts's GET /devices is a
    // different, pre-existing concept (login/session device tracking,
    // hr_devices/040_hr_teams_invites_audit.sql), and registering the same
    // path twice under one prefix is a Fastify boot-time duplicate-route error.
    await server.register(attendanceDevicesRoutes, { prefix: '/v1/hr/attendance-devices' });
    // Device-facing ADMS push endpoints — genuinely unauthenticated (a
    // biometric terminal carries no JWT), device-authenticated instead by
    // serial+token (device-ingest.routes.ts). Bare /iclock, not /v1/... —
    // real ZKTeco firmware in Cloud/ADMS mode always appends /iclock/... to
    // whatever base "Server URL" a tenant types into the unit's own menu.
    await server.register(deviceIngestRoutes, { prefix: '/iclock' });
    await server.register(presenceRoutes, { prefix: '/v1/presence' });
    // Calls (1:1 + group meetings) moved to Bliss, matching chatRoutes/supportRoutes'
    // own topic-based prefix convention rather than an app-namespaced one.
    await server.register(callsRoutes, { prefix: '/v1/calls' });
    // Guest ("join like Zoom/Meet/Teams") meeting access — genuinely
    // unauthenticated, its own prefix so it can never inherit a preHandler
    // meant for /v1/calls's authenticated routes.
    await server.register(callsPublicRoutes, { prefix: '/v1/calls-public' });
    await server.register(payrollRoutes, { prefix: '/v1/payroll' });
    // Shared across every app: who a person is, and whether the country is open.
    await server.register(identityRoutes, { prefix: '/v1/identity' });
    await server.register(calendarRoutes, { prefix: '/v1/calendar' });
    await server.register(leaveRoutes, { prefix: '/v1/hr' });
    await server.register(overtimeRoutes, { prefix: '/v1/hr' });
    await server.register(hrCasesRoutes, { prefix: '/v1/hr/cases' });
    await server.register(hrChecklistsRoutes, { prefix: '/v1/hr/checklists' });
    await server.register(hrBenefitsRoutes, { prefix: '/v1/hr/benefits' });
    await server.register(hrTrainingRoutes, { prefix: '/v1/hr/training' });
    // One per-record activity trail for every app, read from domain_events.
    await server.register(activityRoutes, { prefix: '/v1/activity' });
    await server.register(activityMonitorRoutes, { prefix: '/v1/activity-monitor' });
    await server.register(workflowEngineRoutes, { prefix: '/v1/workflow-engine' });
    await server.register(orgChartRoutes,   { prefix: '/v1/org-chart' });
    await server.register(permissionsRoutes, { prefix: '/v1/permissions' });
    await server.register(invoicePaymentRoutes, { prefix: '/v1/invoice-payment' });
    await server.register(invoiceRoutes,  { prefix: '/v1/invoices' });
    await server.register(finopsLandedCostRoutes, { prefix: '/v1/finops/landed-cost' });
    await server.register(creditNoteRoutes, { prefix: '/v1/credit-notes' });
    await server.register(fixedAssetRoutes, { prefix: '/v1/fixed-assets' });
    await server.register(budgetRoutes, { prefix: '/v1/budgets' });
    await server.register(bankReconciliationRoutes, { prefix: '/v1/bank-reconciliation' });
    await server.register(fxRateRoutes, { prefix: '/v1/fx-rates' });
    await server.register(glPeriodRoutes, { prefix: '/v1/finance/gl-periods' });
    await server.register(paymentRoutes,  { prefix: '/v1/payments' });
    await server.register(chatRoutes, { prefix: '/v1/chat' });
    // Backs Escalations.tsx (migration 406, widened by 412 to also cover a
    // Team Chat escalation) — the route file existed with a real table
    // behind it but was never actually mounted, so every call this page
    // ever made 404'd silently (apiFetch's .catch(() => setItems([])))
    // and it looked merely "empty" rather than broken.
    await server.register(escalationsRoutes, { prefix: '/v1/escalations' });
    await server.register(productRoutes,  { prefix: '/v1/products' });
    await server.register(taxCodeRoutes,  { prefix: '/v1/tax-codes' });
    await server.register(vatPeriodRoutes, { prefix: '/v1/vat-periods' });
    await server.register(lensRoutes, { prefix: '/v1/lens' });
    await server.register(ondiRoutes,     { prefix: '/v1/ondi' });
    await server.register(ondiAuthRoutes, { prefix: '/v1/ondi/auth' });
    await server.register(ondiSamlRoutes, { prefix: '/v1/ondi/auth/saml' });
    await server.register(ondiSamlIdpRoutes, { prefix: '/v1/ondi/saml/idp' });
    await server.register(ondiOauthRoutes, { prefix: '/v1/ondi/oauth' });
    await server.register(oidcDiscoveryRoutes);
    // MCP gateway: /mcp, its OAuth metadata, /v1/mcp/* (Developer ▸ MCP).
    await server.register(mcpRoutes);
    await server.register(trackingRoutes, { prefix: '/v1/tracking' });
    await server.register(trackingDeviceRoutes, { prefix: '/v1/tracking/device' });
    await server.register(fleetOpsRoutes, { prefix: '/v1/tracking' });
    await server.register(trailersRoutes, { prefix: '/v1/tracking' });
    await server.register(fleetComplianceRoutes, { prefix: '/v1/tracking' });
    await server.register(fleetCommsRoutes, { prefix: '/v1/tracking' });
    await server.register(fleetAnalyticsRoutes, { prefix: '/v1/tracking' });
    await server.register(warehouseRoutes, { prefix: '/v1/tracking' });
    await server.register(dockScheduleRoutes, { prefix: '/v1/tracking' });
    await server.register(dispatchRoutes, { prefix: '/v1/tracking' });
    await server.register(opsExceptionRoutes, { prefix: '/v1/tracking' });
    await server.register(driverItineraryRoutes, { prefix: '/v1/driver-itinerary' });
    await server.register(cargoLoadingRoutes, { prefix: '/v1/tracking' });
    await server.register(cargoDamageClaimsRoutes, { prefix: '/v1/tracking/cargo-damage-claims' });
    await server.register(vehicleDetailRoutes, { prefix: '/v1/tracking' });
    await server.register(billRoutes,     { prefix: '/v1/bills' });
    await server.register(whtRoutes,      { prefix: '/v1/wht' });
    await server.register(citRoutes,      { prefix: '/v1/cit' });
    await server.register(deferredTaxRoutes, { prefix: '/v1/deferred-tax' });
    await server.register(dividendRoutes, { prefix: '/v1/dividends' });
    await server.register(fxRevaluationRoutes, { prefix: '/v1/fx-revaluations' });
    await server.register(apApprovalWorkflowRoutes, { prefix: '/v1/ap-approval-workflows' });
    await server.register(customerCreditRoutes, { prefix: '/v1/customer-credits' });
    await server.register(giftCardRoutes, { prefix: '/v1/gift-cards' });
    await server.register(loyaltyRoutes, { prefix: '/v1/loyalty' });
    await server.register(warrantyRoutes, { prefix: '/v1/warranties' });
    await server.register(resourceBookingRoutes, { prefix: '/v1/bookings' });
    await server.register(settingsRoutes, { prefix: '/v1/settings' });
    await server.register(mailOAuthRoutes, { prefix: '/v1/settings/email' });
    await server.register(reportsRoutes, { prefix: '/v1/reports' });
    await server.register(aiRoutes, { prefix: '/v1/ai' });
    await server.register(agentRoutes, { prefix: '/v1/agent' });
    await server.register(trackerRoutes, { prefix: '/v1/tracker' });
    await server.register(trackerPublicRoutes, { prefix: '/v1/tracker' });
    await server.register(cargoDashboardRoutes, { prefix: '/v1/cargotracker/dashboard' });
    await server.register(glRoutes, { prefix: '/v1/finance' });
    await server.register(purchaseOrderRoutes, { prefix: '/v1/purchase-orders' });
    await server.register(supplierRoutes, { prefix: '/v1/suppliers' });
    await server.register(accountingIntegrationRoutes, { prefix: '/v1/accounting-integrations' });
    await server.register(accountingOAuthRoutes, { prefix: '/v1/accounting-integrations' });
    await server.register(nexusHRRoutes, { prefix: '/v1/hr' });
    await server.register(axisLifecycleRoutes, { prefix: '/v1/hr' });
    await server.register(contactsRoutes, { prefix: '/v1/contacts' });
    await server.register(partiesRoutes, { prefix: '/v1/parties' });
    await server.register(contactsSyncRoutes, { prefix: '/v1/contacts' });
    await server.register(emailRoutes, { prefix: '/v1/emails' });
    await server.register(emailSendRoutes, { prefix: '/v1/email' });
    // Public — no fastify.authenticate hook, mirrors landedCostShareRoutes
    // below: a mail client fetches this pixel with no Hudumika session.
    await server.register(emailReceiptRoutes, { prefix: '/v1/email' });
    await server.register(emailAccountRoutes, { prefix: '/v1/email/account' });
    await server.register(emailSignaturesRoutes, { prefix: '/v1/email/signatures' });
    await server.register(emailIdentitiesRoutes, { prefix: '/v1/email/identities' });
    await server.register(emailFiltersRoutes, { prefix: '/v1/email/filters' });
    await server.register(emailMetaRoutes, { prefix: '/v1/email' });
    await server.register(emailTemplatesRoutes, { prefix: '/v1/email-templates' });
    try { await syncCommEventRegistry(); } catch (e) { console.error('[comm-events] syncCommEventRegistry failed (migration 513 not applied?):', e); }
    try { await seedMarketplaceTemplates(); } catch (e) { console.error('[marketplace-seed] seedMarketplaceTemplates failed:', e); }
    await server.register(commEventsRoutes, { prefix: '/v1/comm' });
    await server.register(marketplaceEmailRoutes, { prefix: '/v1/marketplace/email-templates' });
    await server.register(complyRoutes, { prefix: '/v1/comply' });
    await server.register(sealRoutes, { prefix: '/v1/seal' });
    await server.register(sealDockRoutes, { prefix: '/v1/seal' });
    await server.register(sealSlottingRoutes, { prefix: '/v1/seal' });
    await server.register(sealYardMoveRoutes, { prefix: '/v1/seal' });
    await server.register(sealFacilityRoutes, { prefix: '/v1/seal' });
    await server.register(sealTariffRoutes, { prefix: '/v1/seal' });
    await server.register(sealTerminalRoutes, { prefix: '/v1/seal' });
    await server.register(sealDocumentRoutes, { prefix: '/v1/seal' });
    await server.register(sealExaminationRoutes, { prefix: '/v1/seal' });
    await server.register(sealStockAccountRoutes, { prefix: '/v1/seal' });
    await server.register(sealWarehouseOpsRoutes, { prefix: '/v1/seal' });
    await server.register(sealDeclarationRoutes, { prefix: '/v1/seal' });
    await server.register(sealBillingRoutes, { prefix: '/v1/seal' });
    await server.register(sealCrmLinkRoutes, { prefix: '/v1/seal' });
    await server.register(sealTasksRoutes, { prefix: '/v1/seal' });
    await server.register(sealEquipmentRoutes, { prefix: '/v1/seal' });
    await server.register(sealSensorsRoutes, { prefix: '/v1/seal' });
    await server.register(sealAutomationRoutes, { prefix: '/v1/seal' });
    await server.register(sealFulfillmentRoutes, { prefix: '/v1/seal' });
    await server.register(sealLedgerAnchorRoutes, { prefix: '/v1/seal' });
    await server.register(inventoryCatalogRoutes, { prefix: '/v1/inventory' });
    await server.register(inventoryStockRoutes, { prefix: '/v1/inventory' });
    await server.register(inventoryCountsRoutes, { prefix: '/v1/inventory' });
    await server.register(inventoryTasksRoutes, { prefix: '/v1/inventory' });
    await server.register(hudubiRoutes, { prefix: '/v1/hudubi' });
    await server.register(metricsRoutes, { prefix: '/v1/metrics' });
    await server.register(dataQualityRoutes, { prefix: '/v1/superadmin/data-quality' });
    await server.register(cmsRoutes, { prefix: '/v1/cms' });
    await server.register(cmsContentRoutes, { prefix: '/v1/cms' });
    await server.register(cmsTemplatesRoutes, { prefix: '/v1/cms' });
    await server.register(cmsFormsRoutes, { prefix: '/v1/cms' });
    await server.register(cmsAnalyticsRoutes, { prefix: '/v1/cms' });
    await server.register(cmsImportExportRoutes, { prefix: '/v1/cms' });
    await server.register(cmsExperimentsRoutes, { prefix: '/v1/cms' });
    await server.register(cmsEnterpriseRoutes, { prefix: '/v1/cms' });
    await server.register(complyOcrRoutes, { prefix: '/v1/comply/ocr' });
    await server.register(complyLegalRoutes, { prefix: '/v1/comply/legal' });
    await server.register(governanceRoutes, { prefix: '/v1/comply/governance' });
    await server.register(governanceRequestRoutes, { prefix: '/v1/comply/governance-requests' });
    await server.register(onboardingRoutes, { prefix: '/v1/onboarding' });
    await server.register(packagesRoutes, { prefix: '/v1/packages' });
    await server.register(locationsRoutes, { prefix: '/v1/locations' });
    await server.register(addonsRoutes, { prefix: '/v1/addons' });
    await server.register(traRoutes, { prefix: '/v1/tra' });
    await server.register(customsRoutes, { prefix: '/v1/customs' });
    await server.register(advancedCalculatorRoutes, { prefix: '/v1/customs' });
    await server.register(tradeWizardRoutes, { prefix: '/v1/customs/trade-wizard' });
    await server.register(filesRoutes, { prefix: '/v1/files' });
    await server.register(cloudComplianceRoutes, { prefix: '/v1/files' });
    await server.register(filesPublicRoutes, { prefix: '/v1/files-public' });
    await server.register(drivesRoutes, { prefix: '/v1/drives' });
    await server.register(orgRoutes, { prefix: '/v1/org' });
    await server.register(organizationsRoutes, { prefix: '/v1/organizations' });
    await server.register(supportRoutes, { prefix: '/v1/support' });
    await server.register(helpRoutes, { prefix: '/v1/help' });
    await server.register(supportNetworkRoutes, { prefix: '/v1/support/network' });
    await server.register(platformRoutes, { prefix: '/v1/platform' });
    await server.register(privacyPolicyRoutes, { prefix: '/v1/privacy-policy' });
    await server.register(dsrRoutes, { prefix: '/v1' });
    await server.register(consentRoutes, { prefix: '/v1' });
    await server.register(privacyAdminRoutes, { prefix: '/v1' });
    await server.register(entitlementsRoutes, { prefix: '/v1/entitlements' });
    await server.register(relatedRecordsRoutes, { prefix: '/v1/related' });
    await server.register(apiKeysRoutes, { prefix: '/v1/api-keys' });
    await server.register(platformPartiesRoutes, { prefix: '/v1/platform/parties' });
    await server.register(storeRoutes, { prefix: '/v1/store' });
    await server.register(fintechRoutes, { prefix: '/v1/fintech' });
    await server.register(searchRoutes, { prefix: '/v1/search' });
    await server.register(workspaceCockpitRoutes, { prefix: '/v1/workspace/cockpit' });
    await server.register(tasksRoutes, { prefix: '/v1/tasks' });
    await server.register(taskProjectsRoutes, { prefix: '/v1/tasks/projects' });
    await server.register(contractsRoutes, { prefix: '/v1/contracts' });
    await server.register(securityRoutes, { prefix: '/v1/security' });
    await server.register(billingRoutes, { prefix: '/v1/billing' });
    await server.register(platformSupportRoutes, { prefix: '/v1/platform-support' });
    // Unified staff console (migration 919). Platform staff only; see services/staff-access.service.ts.
    await server.register(staffConsoleRoutes, { prefix: '/v1/staff' });
    await server.register(staffEntryRoutes, { prefix: '/v1/staff-entry' });
    await server.register(staffCaseRoutes, { prefix: '/v1/staff' });
    // Data control plane and data products (Gulax brief §8, migration 996).
    await server.register(staffDataRoutes, { prefix: '/v1/staff/data' });
    await server.register(dataSharingRoutes, { prefix: '/v1/data-sharing' });
    await server.register(dataProductBuyerRoutes, { prefix: '/v1/data-products' });
    await server.register(customerAccessApprovalRoutes, { prefix: '/v1/platform-support' });
    await server.register(publicSupportRoutes, { prefix: '/v1/public-support' });
    await server.register(workflowStudioRoutes, { prefix: '/v1/workflow-studio' });
    await server.register(onsiteRoutes, { prefix: '/v1/onsite' });
    await server.register(onsiteAgencyRoutes, { prefix: '/v1/onsite/agency' });
    await server.register(onsiteAgencyClientRoutes, { prefix: '/v1/onsite/agency' });
    await server.register(onsiteAgencyManageRoutes, { prefix: '/v1/onsite/agency/clients/:clientTenantId' });
    await server.register(onsitePlanRoutes, { prefix: '/v1/onsite/plan' });
    await server.register(onsiteBackupsRoutes, { prefix: '/v1/onsite/backups' });
    await server.register(onsiteAgencyDirectoryPublicRoutes, { prefix: '/v1/agency-directory' });
    await server.register(tenantLogoRoutes, { prefix: '/v1/public/tenant-logo' });
    await server.register(onsiteAgencyDirectoryManageRoutes, { prefix: '/v1/onsite/agency/directory' });
    await server.register(signRoutes, { prefix: '/v1/sign' });
    await server.register(signDocumentsRoutes, { prefix: '/v1/sign' });
    await server.register(signPublicRoutes, { prefix: '/v1/sign' });
    await server.register(bookingPublicRoutes, { prefix: '/v1/booking-public' });
    await server.register(calendarSyncRoutes, { prefix: '/v1/tasks/calendar-sync' });
    await server.register(signStampsRoutes, { prefix: '/v1/sign' });
    await server.register(signVersionsRoutes, { prefix: '/v1/sign' });
    await server.register(signSealAdminRoutes, { prefix: '/v1/sign' });
    await server.register(signForensicsRoutes, { prefix: '/v1/sign' });
    await server.register(signMattersRoutes, { prefix: '/v1/sign' });
    await server.register(signJurisdictionRoutes, { prefix: '/v1/sign' });
    await server.register(signAiAssistRoutes, { prefix: '/v1/sign' });
    await server.register(signBillingRoutes, { prefix: '/v1/sign' });
    await server.register(signPdfToolsRoutes, { prefix: '/v1/sign/pdf-tools' });
    await server.register(smsRoutes, { prefix: '/v1/sms' });
    await server.register(smsWebhookRoutes, { prefix: '/v1/sms/webhook' });
    await server.register(setupGuideRoutes, { prefix: '/v1/setup-guide' });
    await server.register(developerRoutes, { prefix: '/v1/developer' });
    await server.register(projectOsRoutes, { prefix: '/v1/project-os' });
    await server.register(projectEquipmentRoutes, { prefix: '/v1/project-equipment' });
    await server.register(fieldPolicyRoutes, { prefix: '/v1/field-policies' });
    await server.register(orgModelRoutes, { prefix: '/v1/org-model' });
    await server.register(industryRegistryRoutes, { prefix: '/v1/industry-registry' });
    await server.register(platformAuditRoutes, { prefix: '/v1/platform/audit' });
    await server.register(zentraRoutes, { prefix: '/v1/zentra' });
    await server.register(pulseRoutes, { prefix: '/v1/pulse' });
    await server.register(pulseCampaignRoutes, { prefix: '/v1/pulse' });
    await server.register(pulseJourneyRoutes, { prefix: '/v1/pulse' });
    await server.register(pulseFormRoutes, { prefix: '/v1/pulse' });
    await server.register(pulseAiRoutes, { prefix: '/v1/pulse' });
    await server.register(pulseSocialRoutes, { prefix: '/v1/pulse' });
    await server.register(pulseAdsRoutes, { prefix: '/v1/pulse' });
    await server.register(pulseAbmRoutes, { prefix: '/v1/pulse' });
    // No session: reached from a recipient's inbox or phone, resolved by token.
    await server.register(pulsePublicRoutes, { prefix: '/v1/pulse-public' });
    await server.register(requirementDefRoutes, { prefix: '/v1/permit-engine/requirements' });
    await server.register(lifecycleRoutes, { prefix: '/v1/permit-engine/cycles' });
    await server.register(jurisdictionPackRoutes, { prefix: '/v1/permit-engine/jurisdictions' });
    await server.register(permitCaptureRoutes, { prefix: '/v1/permit-capture' });
    await server.register(permitCheckRoutes, { prefix: '/v1/permit-checks' });
    await server.register(appCoverageRoutes, { prefix: '/v1/permit-coverage' });
    await server.register(renewalFinanceRoutes, { prefix: '/v1/renewal-finance' });

    await server.register(workflowDefRoutes, { prefix: '/v1/industry-workflows/definitions' });
    await server.register(matrixRoutes, { prefix: '/v1/industry-workflows/matrix' });
    await server.register(workflowInstanceRoutes, { prefix: '/v1/industry-workflows/instances' });

    await server.register(launchPlannerRoutes, { prefix: '/v1/launch-planner' });

    await server.register(portfolioRoutes, { prefix: '/v1/delegation/portfolios' });
    await server.register(mandateRoutes, { prefix: '/v1/delegation/mandates' });
    await server.register(engagementRoutes, { prefix: '/v1/delegation/engagements' });

    await server.register(listingRoutes, { prefix: '/v1/marketplace/listings' });
    await server.register(enquiryRoutes, { prefix: '/v1/marketplace/enquiries' });
    await server.register(marketplaceQuotationRoutes, { prefix: '/v1/marketplace/quotations' });
    await server.register(assignmentRoutes, { prefix: '/v1/marketplace/assignments' });
    await server.register(disputeRoutes, { prefix: '/v1/marketplace/disputes' });

    await server.register(platformMetricsRoutes, { prefix: '/v1/metrics/platform' });
    await server.register(tenantMetricsRoutes, { prefix: '/v1/metrics/tenant' });
    await server.register(resourceLimitRoutes, { prefix: '/v1/resource-limits' });
    await server.register(jobRoutes, { prefix: '/v1/jobs' });
    await server.register(bulkOperationRoutes, { prefix: '/v1/bulk-operations' });

    // Health check
    server.get('/health', async () => {
      return {
        status: 'healthy', timestamp: new Date().toISOString(),
        // Not a fabricated "connected" flag — a real PING to clamd, done on every call so a
        // scanner that goes down after boot shows up here immediately, not just in the startup log.
        antivirus: antivirusConfigured() ? await pingClamd().then(r => r.ok ? 'connected' : `unreachable: ${r.error}`) : 'not_configured',
      };
    });
  }

    return server;
  })();
  return registered;
}

async function main() {
  try {
    await registerApp();

    // 5. Start jobs scheduler
    await checkAntivirusAtBoot(env.APP_ENV);
    bootstrapSubscribers();
    registerBuiltInEntityProviders();

    // 6. Listen
    const port = env.APP_PORT;
    const address = await server.listen({ port, host: '0.0.0.0' });
    try { await installDefaultMarketplaceTemplates(); } catch (e) { server.log.error(e, 'Marketplace default installation failed'); }
    // A second process that cannot bind the API port must not run jobs.
    await bootstrapJobs();
    await initAisTracker();
    replayAllUndeliveredEvents().catch(err => server.log.error(err, 'Startup event recovery failed'));
    server.log.info(`🚀 Hudumika API Server running on ${address}`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

// Graceful Shutdown
const signals = ['SIGINT', 'SIGTERM'];
for (const signal of signals) {
  process.on(signal, async () => {
    server.log.info(`🛑 Received ${signal}, starting graceful shutdown...`);
    try {
      await server.close();
      await db.destroy();
      stopAisTracker();
      server.log.info('👋 Graceful shutdown complete.');
      process.exit(0);
    } catch (err) {
      server.log.error(err);
      process.exit(1);
    }
  });
}

// Not run under the test suite (vitest sets NODE_ENV=test): a test file
// imports { server, registerApp } instead and drives it via .inject(),
// without also starting BullMQ/the AIS poller or binding a real port.
if (process.env.NODE_ENV !== 'test') {
  main();
}
export { server };
