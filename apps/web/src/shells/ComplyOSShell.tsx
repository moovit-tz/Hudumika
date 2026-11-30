import {ComplyFinanceEntry} from '../pages/ComplyFinanceEntry.js';
import { Routes, Route } from 'react-router-dom';
import '../pages/ComplyOS.css';
import { WorkspaceApp } from './WorkspaceApp.js';
import { GoogleWorkspaceRightSidebar } from '../components/GoogleWorkspaceRightSidebar.js';
import { AppSidebar } from '../components/AppSidebar.js';
import type { SidebarSection } from '../components/AppSidebar.js';
import { AppHeader } from '../components/AppHeader.js';
import { PageLayout } from '../components/PageLayout.js';
import { RequireRoles } from '../components/RequireRoles.js';
import { MGMT_ROLES } from '../lib/permissions.js';
import { ComplyDashboard }    from '../pages/ComplyDashboard.js';
import { ComplyApplications, NewApplicationPage } from '../pages/ComplyApplications.js';
import { ComplyObligations, AddObligationPage }   from '../pages/ComplyObligations.js';
import { ComplyVault, AddCertificatePage }        from '../pages/ComplyVault.js';
import { ComplyCalendar, AddReminderPage }        from '../pages/ComplyCalendar.js';
import { ComplyLegal, EngageFirmPage }            from '../pages/ComplyLegal.js';
import { ComplyAgencies }     from '../pages/ComplyAgencies.js';
import { ComplyWorkflows, ComplyRenewalPage, NewRenewalWorkflowWizardPage }    from '../pages/ComplyWorkflows.js';
import { ComplyBrelaSearch }  from '../pages/ComplyBrelaSearch.js';
import { ComplyBrelaHistory } from '../pages/ComplyBrelaHistory.js';
import { ComplyCompanyDirectory } from '../pages/ComplyCompanyDirectory.js';
import { ComplyObligationScanPage } from '../pages/ComplyObligationScanPage.js';
import { ComplyLicenseCatalog } from '../pages/ComplyLicenseCatalog.js';
import { ComplyLicenseApply }   from '../pages/ComplyLicenseApply.js';
import { ComplyTraExtract }     from '../pages/ComplyTraExtract.js';
import { ComplyLicenseAutomation } from '../pages/ComplyLicenseAutomation.js';
import { ComplyRenewalFinance } from '../pages/ComplyRenewalFinance.js';
import { ComplyPermitCosts } from '../pages/ComplyPermitCosts.js';
import { GovernanceOverview } from '../pages/governance/GovernanceOverview.js';
import { GovernanceDecisions, GovernanceDecisionDetail } from '../pages/governance/GovernanceDecisions.js';
import { GovernanceRules, GovernanceRuleEditor } from '../pages/governance/GovernanceRules.js';
import { GovernancePolicyChanges } from '../pages/governance/GovernancePolicyChanges.js';
import { GovernanceRequests, GovernanceNewRequest, GovernanceRequestDetail } from '../pages/governance/GovernanceRequests.js';

/** Anyone on staff can raise a decision request and sign what the authority matrix names them for. */
const STAFF_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN', 'MANAGER', 'FINANCE', 'SALES', 'SENIOR', 'JUNIOR', 'OFFICER'] as any[];

const NAV: SidebarSection[] = [
  {
    items: [
      { label: 'Dashboard', icon: 'home', path: '/complyos', exact: true },
    ],
  },
  {
    title: 'COMPLIANCE',
    items: [
      {
        label: 'Core Compliance', icon: 'fileText', path: '/complyos/applications',
        children: [
          { label: 'Applications', icon: 'fileText',     path: '/complyos/applications' },
          { label: 'Obligations',  icon: 'clipboardList', path: '/complyos/obligations'  },
          { label: 'Vault',        icon: 'lock',          path: '/complyos/vault'        },
          { label: 'Calendar',     icon: 'calendar',      path: '/complyos/calendar'     },
        ],
      },
      { label: 'Renewal Finance', icon: 'bankNote', path: '/complyos/renewal-finance' },
      {
        label: 'Automation', icon: 'zap', path: '/complyos/workflows',
        children: [
          { label: 'Workflows',          icon: 'zap', path: '/complyos/workflows'          },
          { label: 'License Automation', icon: 'zap', path: '/complyos/license-automation' },
        ],
      },
    ],
  },
  {
    title: 'GOVERNANCE',
    items: [
      { label: 'Overview',         icon: 'shield',        path: '/complyos/governance', exact: true },
      { label: 'Decision register', icon: 'clipboardList', path: '/complyos/governance/decisions' },
      { label: 'Procurement',      icon: 'shoppingCart',  path: '/complyos/governance/procurement' },
      { label: 'Authority matrix', icon: 'users',         path: '/complyos/governance/rules' },
      { label: 'Policy changes',   icon: 'clock',       path: '/complyos/governance/policy-changes' },
      { label: 'Requests',         icon: 'send',        path: '/complyos/governance/requests' },
    ],
  },
  {
    title: 'REGISTRY SEARCH',
    items: [
      {
        label: 'Company Research', icon: 'search', path: '/complyos/brela-search',
        children: [
          { label: 'BRELA Search',       icon: 'search',    path: '/complyos/brela-search' },
          { label: 'Company Directory',  icon: 'briefcase', path: '/complyos/companies'    },
          { label: 'Agencies',           icon: 'building',  path: '/complyos/agencies'     },
        ],
      },
      {
        label: 'Regulatory', icon: 'fileText', path: '/complyos/legal',
        children: [
          { label: 'Legal',              icon: 'fileText', path: '/complyos/legal'         },
          { label: 'Licence Catalogue',  icon: 'invoice',  path: '/complyos/license-catalog'},
          { label: 'TIN Portal Agent',   icon: 'zap',      path: '/complyos/tra-extract'   },
        ],
      },
    ],
  },
];

export function ComplyOSShell() {
  return (
    <WorkspaceApp appId="complyos">
      <div className="app-shell" data-complyos="true">
        <AppSidebar appId="complyos" sections={NAV} />
        <div className="app-main">
          <AppHeader />
          <div className="app-shell-content">
          <Routes>
            <Route element={<PageLayout />}>
              <Route index                        element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyDashboard /></RequireRoles>}         />
              <Route path="governance"                      element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceOverview /></RequireRoles>} />
              <Route path="governance/decisions"            element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceDecisions /></RequireRoles>} />
              <Route path="governance/decisions/:id"        element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceDecisionDetail /></RequireRoles>} />
              <Route path="governance/procurement"          element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceDecisions procurement /></RequireRoles>} />
              <Route path="governance/rules"                element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceRules /></RequireRoles>} />
              <Route path="governance/rules/new"            element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceRuleEditor /></RequireRoles>} />
              <Route path="governance/rules/:id"            element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceRuleEditor /></RequireRoles>} />
              <Route path="governance/rules/:id/edit"       element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernanceRuleEditor /></RequireRoles>} />
              <Route path="governance/requests"             element={<RequireRoles roles={STAFF_ROLES}><GovernanceRequests /></RequireRoles>} />
              <Route path="governance/requests/new"         element={<RequireRoles roles={STAFF_ROLES}><GovernanceNewRequest /></RequireRoles>} />
              <Route path="governance/requests/:id"         element={<RequireRoles roles={STAFF_ROLES}><GovernanceRequestDetail /></RequireRoles>} />
              <Route path="governance/policy-changes"       element={<RequireRoles roles={MGMT_ROLES} permissions={['governance.view']}><GovernancePolicyChanges /></RequireRoles>} />
              <Route path="applications"          element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyApplications /></RequireRoles>}      />
              <Route path="applications/new"      element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><NewApplicationPage /></RequireRoles>}      />
              <Route path="obligations"           element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyObligations /></RequireRoles>}       />
              <Route path="obligations/new"       element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><AddObligationPage /></RequireRoles>}       />
              <Route path="obligation-scan"       element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyObligationScanPage /></RequireRoles>} />
              <Route path="vault"                 element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyVault /></RequireRoles>}             />
              <Route path="vault/new"             element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><AddCertificatePage /></RequireRoles>}      />
              <Route path="calendar"              element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyCalendar /></RequireRoles>}          />
              <Route path="calendar/new-reminder" element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><AddReminderPage /></RequireRoles>}         />
              <Route path="legal"                 element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyLegal /></RequireRoles>}             />
              <Route path="legal/engage/:firmId"  element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><EngageFirmPage /></RequireRoles>}          />
              <Route path="agencies"              element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyAgencies /></RequireRoles>}          />
              <Route path="workflows"             element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyWorkflows /></RequireRoles>}         />
              <Route path="workflows/new"         element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><NewRenewalWorkflowWizardPage /></RequireRoles>} />
              <Route path="workflows/:renewalId" element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyRenewalPage /></RequireRoles>} />
              <Route path="brela-search"          element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyBrelaSearch /></RequireRoles>}       />
              <Route path="brela-search/history"  element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyBrelaHistory /></RequireRoles>}      />
              <Route path="companies"             element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyCompanyDirectory /></RequireRoles>}  />
              <Route path="license-catalog"           element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyLicenseCatalog /></RequireRoles>} />
              <Route path="license-catalog/apply/:catalogId" element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyLicenseApply /></RequireRoles>} />
              <Route path="tra-extract"               element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyTraExtract /></RequireRoles>} />
              <Route path="license-automation"        element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyLicenseAutomation /></RequireRoles>} />
              <Route path="renewal-finance"            element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyRenewalFinance /></RequireRoles>} />
              <Route path="renewal-finance/:cycleId/:action" element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyFinanceEntry /></RequireRoles>} />
              <Route path="renewal-finance/:cycleId"   element={<RequireRoles roles={MGMT_ROLES} permissions={['comply.manage']}><ComplyPermitCosts /></RequireRoles>} />
            </Route>
          </Routes>
          </div>
        </div>
        <GoogleWorkspaceRightSidebar />
      </div>
    </WorkspaceApp>
  );
}
