import type { UserRole } from '@hudumika/types';
import React from 'react';
import { Routes, Route, Navigate, useLocation } from '../lib/router.js';
import { lazyPage } from '../lib/lazyPage.js';
import '../pages/OnePi.css';
import { WorkspaceApp } from './WorkspaceApp.js';
import { GoogleWorkspaceRightSidebar } from '../components/GoogleWorkspaceRightSidebar.js';
import { AppSidebar } from '../components/AppSidebar.js';
import type { SidebarSection } from '../components/AppSidebar.js';
import { AppHeader } from '../components/AppHeader.js';
import { RequireRoles } from '../components/RequireRoles.js';
import { RequireSelfOrRoles } from '../components/RequireSelfOrRoles.js';
import { PageLayout } from '../components/PageLayout.js';
import { Icon } from '../components/Icon.js';
import { useAuth } from '../hooks/useAuth.js';
import { MGMT_ROLES } from '../lib/permissions.js';


// Each page loads when its route is opened (perf audit 2026-11-16).
const OrgChart = lazyPage(() => import('../pages/OrgChart.js'), 'OrgChart');
const Performance = lazyPage(() => import('../pages/Performance.js'), 'Performance');
const HrDocuments = lazyPage(() => import('../pages/HrDocuments.js'), 'HrDocuments');
const HrVisitors = lazyPage(() => import('../pages/HrVisitors.js'), 'HrVisitors');
const HrAssets = lazyPage(() => import('../pages/HrAssets.js'), 'HrAssets');
const ClockInPage = lazyPage(() => import('../pages/ClockInPage.js'), 'ClockInPage');
const MyHubPage = lazyPage(() => import('../pages/MyHub.js'), 'MyHubPage');
const SuperAdminAttendanceDevices = lazyPage(() => import('../pages/SuperAdminAttendanceDevices.js'), 'SuperAdminAttendanceDevices');
const StaffDetail = lazyPage(() => import('../pages/StaffDetail.js'), 'StaffDetail');
const EmploymentRecords = lazyPage(() => import('../pages/EmploymentRecords.js'), 'EmploymentRecords');
const OvertimePage = lazyPage(() => import('../pages/Overtime.js'), 'OvertimePage');
const RecruitmentPage = lazyPage(() => import('../pages/Recruitment.js'), 'RecruitmentPage');
const WorkforcePlanning = lazyPage(() => import('../pages/WorkforcePlanning.js'), 'WorkforcePlanning');
const Training = lazyPage(() => import('../pages/Training.js'), 'Training');
const Surveys = lazyPage(() => import('../pages/Surveys.js'), 'Surveys');
const CaseManagement = lazyPage(() => import('../pages/CaseManagement.js'), 'CaseManagement');
const HrChecklists = lazyPage(() => import('../pages/HrChecklists.js'), 'HrChecklists');
const HrBenefits = lazyPage(() => import('../pages/HrBenefits.js'), 'HrBenefits');
const OndiGroups = lazyPage(() => import('../pages/OndiGroups.js'), 'OndiGroups');
const AxisJobChangePage = lazyPage(() => import('../pages/hrm/AxisJobHistory.js'), 'AxisJobChangePage');
const AxisNewWorkerPage = lazyPage(() => import('../pages/hrm/AxisJobHistory.js'), 'AxisNewWorkerPage');
const AxisPendingChangesPage = lazyPage(() => import('../pages/hrm/AxisJobHistory.js'), 'AxisPendingChangesPage');
const AxisTimeCorrectionsPage = lazyPage(() => import('../pages/hrm/AxisTimeCorrections.js'), 'AxisTimeCorrectionsPage');
const DPODashboard = lazyPage(() => import('../pages/DPODashboard.js'), 'DPODashboard');
const HrmDashboard = lazyPage(() => import('../pages/hrm/HrmDashboard.js'), 'HrmDashboard');
const EmployeesPage = lazyPage(() => import('../pages/hrm/People.js'), 'EmployeesPage');
const DepartmentsPage = lazyPage(() => import('../pages/hrm/People.js'), 'DepartmentsPage');
const DesignationsPage = lazyPage(() => import('../pages/hrm/PayrollAdmin.js'), 'DesignationsPage');
const TeamsPage = lazyPage(() => import('../pages/hrm/People.js'), 'TeamsPage');
const AttendancePage = lazyPage(() => import('../pages/hrm/TimeAttendance.js'), 'AttendancePage');
const LeavesPage = lazyPage(() => import('../pages/hrm/TimeAttendance.js'), 'LeavesPage');
const ShiftsPage = lazyPage(() => import('../pages/hrm/DevicesShiftsHolidays.js'), 'ShiftsPage');
const HolidaysPage = lazyPage(() => import('../pages/hrm/DevicesShiftsHolidays.js'), 'HolidaysPage');
const DevicesPage = lazyPage(() => import('../pages/hrm/DevicesShiftsHolidays.js'), 'DevicesPage');
const PayrollPage = lazyPage(() => import('../pages/hrm/PayrollAdmin.js'), 'PayrollPage');
const MyPayslipsPage = lazyPage(() => import('../pages/hrm/PayrollAdmin.js'), 'MyPayslipsPage');
const ActivityLogsPage = lazyPage(() => import('../pages/hrm/People.js'), 'ActivityLogsPage');
const DeleteRequestsPage = lazyPage(() => import('../pages/hrm/People.js'), 'DeleteRequestsPage');
const AnnouncementsPage = lazyPage(() => import('../pages/hrm/PayrollAdmin.js'), 'AnnouncementsPage');
// Calls (1:1 + group meetings) moved to Bliss, matching Team Chat's own
// precedent — see BlissShell.tsx. The nav item below now just links out.

// Paths whose data is cross-tenant (dbPlatform, SUPER_ADMIN-only) rather than
// the viewer's own workspace — same set the "PLATFORM · SUPER ADMIN" nav
// section links to, and the same shape HuduBIShell.tsx already established
// for this exact situation (a mostly tenant-facing shell with a handful of
// SUPER_ADMIN-only cross-tenant routes). Used to decide when the
// platform-wide banner shows.
const PLATFORM_PATHS = new Set([
  '/nexushr/platform-devices',
]);

// Groups (moved from Ondi — see OndiShell.tsx's redirect) kept its original,
// narrower gate: SUPER_ADMIN/ADMIN/TENANT_ADMIN plus an explicit
// groups.manage permission override, not the broader MGMT_ROLES (which also
// includes MANAGER) most other routes in this shell use.
const ADMIN_ROLES = ['SUPER_ADMIN', 'ADMIN', 'TENANT_ADMIN'] as const;
/** The API's own PAYROLL_ROLES (payroll.routes.ts): finance prepares payroll, a manager may not see it. */
const PAYROLL_ROLES: UserRole[] = [...ADMIN_ROLES, 'FINANCE'];

function buildNav(isSuperAdmin: boolean, canCases: boolean, canDocuments: boolean): SidebarSection[] {
  const sections: SidebarSection[] = [
  {
    items: [
      { label: 'Dashboard', icon: 'home', path: '/nexushr', exact: true },
      { label: 'My HR', icon: 'user', path: '/nexushr/me' },
      { label: 'Call Center', icon: 'camera', path: '/bliss/calls' },
      { label: 'Clock-in', icon: 'clock', path: '/nexushr/clock-in' },
    ],
  },
  {
    items: [{
      label: 'People', icon: 'users', path: '/nexushr/employees', children: [
      { label: 'Manage Staff',    icon: 'users',    path: '/nexushr/employees'       },
      { label: 'Departments',     icon: 'building', path: '/nexushr/departments'     },
      { label: 'Designations',    icon: 'award',    path: '/nexushr/designations'    },
      { label: 'Teams',           icon: 'users',    path: '/nexushr/teams'           },
      { label: 'Groups',          icon: 'users',    path: '/nexushr/groups'          },
      { label: 'Org Chart',       icon: 'layers',   path: '/nexushr/org-chart'       },
      { label: 'Employment',      icon: 'fileText', path: '/nexushr/employment'      },
      { label: 'Job changes',     icon: 'gitBranch', path: '/nexushr/job-changes'    },
      { label: 'Add worker without sign-in', icon: 'userPlus', path: '/nexushr/workers/new' },
      { label: 'Workforce Planning', icon: 'target', path: '/nexushr/workforce-planning' },
      { label: 'Recruitment',     icon: 'userPlus', path: '/nexushr/recruitment'     },
      ],
    }],
  },
  {
    items: [{
      label: 'Time & Leave', icon: 'clock', path: '/nexushr/attendance', children: [
      { label: 'Clock-in & Timesheets', icon: 'clock', path: '/nexushr/clock-in' },
      { label: 'Attendance',     icon: 'check',    path: '/nexushr/attendance' },
      { label: 'Time corrections', icon: 'edit', path: '/nexushr/time-corrections' },
      { label: 'Attendance Devices', icon: 'fingerprint', path: '/nexushr/devices' },
      { label: 'Leave Requests', icon: 'calendar', path: '/nexushr/leaves'     },
      { label: 'Shift Roster',   icon: 'timer',    path: '/nexushr/shifts'     },
      { label: 'Overtime',       icon: 'zap',      path: '/nexushr/overtime'   },
      { label: 'Holidays',       icon: 'sun',      path: '/nexushr/holidays'   },
      ],
    }],
  },
  {
    items: [{
      label: 'Performance', icon: 'target', path: '/nexushr/performance', children: [
      { label: 'Goals & Reviews', icon: 'target', path: '/nexushr/performance' },
      { label: 'Training & Development', icon: 'bookOpen', path: '/nexushr/training' },
      ],
    }],
  },
  {
    items: [{
      label: 'Records', icon: 'fileText', path: '/nexushr/documents', children: [
      ...(canDocuments ? [{ label: 'Documents', icon: 'fileText' as const, path: '/nexushr/documents' }] : []),
      { label: 'Assets',    icon: 'package',  path: '/nexushr/assets'    },
      { label: 'Visitors',  icon: 'userPlus', path: '/nexushr/visitors'  },
      ],
    }],
  },
  {
    items: [{
      label: 'Finance', icon: 'dollarSign', path: '/nexushr/payroll', children: [
      { label: 'Payroll', icon: 'dollarSign', path: '/nexushr/payroll' },
      { label: 'My Payslips', icon: 'fileText', path: '/nexushr/my-payslips' },
      // Confirmed absent in the audit — no health/retirement enrollment
      // tracking anywhere. Real self-service, everyone sees it (not
      // MGMT-gated like the nav items above).
      { label: 'Benefits', icon: 'award', path: '/nexushr/benefits' },
      ],
    }],
  },
  {
    items: [{
      label: 'Access & Security', icon: 'shield', path: '/nexushr/activity-logs', children: [
      // Roles & Permissions used to be its own resource×action editor here
      // (org_permissions, via /v1/permissions) — discovered to be pure
      // decoration: nothing in the API actually reads that table to gate a
      // route (see org-rbac.ts's own header comment). Ondi's Roles & Access
      // is the real, enforced system; this now just points there.
      { label: 'Roles & Permissions', icon: 'shield',     path: '/ondi/roles'                },
      { label: 'Activity Logs',       icon: 'activity',   path: '/nexushr/activity-logs'     },
      // These three are the same users/hr_invitations/hr_login_history/hr_devices
      // records Ondi Business already manages under Users/Login Activity/
      // Sessions & Security — kept as two live, drifting copies before. Now
      // one home (Ondi) and this nav just points there instead of rendering
      // a second copy of the same screen.
      { label: 'Login History',       icon: 'lock',       path: '/ondi/login-activity'       },
      { label: 'Devices',             icon: 'smartphone', path: '/ondi/sessions'             },
      { label: 'Delete Requests',     icon: 'userMinus',  path: '/nexushr/delete-requests'   },
      { label: 'Data Protection',     icon: 'shield',     path: '/nexushr/privacy'            },
      { label: 'Invitations',         icon: 'userPlus',   path: '/ondi?tab=invites'          },
      // Confirmed entirely absent in the platform-wide audit — warnings,
      // PIPs, suspensions, grievances. MGMT-only, same as the routes
      // themselves gate.
      ...(canCases ? [{ label: 'Cases', icon: 'alertTriangle' as const, path: '/nexushr/cases' }] : []),
      // Confirmed absent in the audit — just an invite email and a
      // deactivation queue, no real "day-1 tasks" workflow. Real
      // checklists generate automatically on join/deactivate (see
      // subscribers/hr-checklists.subscribers.ts).
      { label: 'Checklists',           icon: 'check',          path: '/nexushr/checklists'   },
      ],
    }],
  },
  {
    items: [{
      label: 'Communications', icon: 'volume2', path: '/nexushr/announcements', children: [
      { label: 'Announcements', icon: 'volume2', path: '/nexushr/announcements' },
      // Real backend (hr_survey_templates/instances/responses) existed with
      // no way to ever create one and no page — this is the first way to
      // reach it.
      { label: 'Surveys',       icon: 'clipboard', path: '/nexushr/surveys' },
      ],
    }],
  },
  ];

  if (isSuperAdmin) {
    sections.push({
      title: 'PLATFORM · SUPER ADMIN',
      items: [
        { label: 'Devices — All Tenants', icon: 'fingerprint', path: '/nexushr/platform-devices' },
      ],
    });
  }

  return sections;
}

function PlatformBanner() {
  const location = useLocation();
  if (!PLATFORM_PATHS.has(location.pathname)) return null;
  return (
    <div className="nhr-platform-banner">
      <Icon name="shield" size={13} color="var(--red)" />
      <span className="nhr-platform-banner-label">Super Admin</span>
      <span className="nhr-platform-banner-desc">— Cross-tenant data, aggregated across every workspace on the platform, not just yours.</span>
    </div>
  );
}

export function NexusHRShell() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  return (
    <WorkspaceApp appId="nexushr">
      <div className="app-shell" data-onepi="true">
        <AppSidebar appId="nexushr" sections={buildNav(isSuperAdmin, ADMIN_ROLES.includes(user?.role as any) || !!user?.org_permissions?.includes('hr.cases.manage'), ADMIN_ROLES.includes(user?.role as any) || !!user?.org_permissions?.includes('hr.documents.manage'))} />
        <div className="app-main">
          <AppHeader />
          <div className="app-shell-content">
          <PlatformBanner />
          <Routes>
            <Route element={<PageLayout />}>
              <Route index element={<RequireRoles roles={MGMT_ROLES}><HrmDashboard /></RequireRoles>} />
              <Route path="employees"         element={<RequireRoles roles={MGMT_ROLES}><EmployeesPage /></RequireRoles>} />
              {/* Was a live resource×action editor (org_permissions) that no
                  route ever actually checked — decorative, not just
                  duplicated. Ondi's Roles & Access (a real, enforced system)
                  is the one place this now lives. */}
              <Route path="roles"             element={<Navigate to="/ondi/roles" replace />} />
              <Route path="delete-requests"   element={<RequireRoles roles={MGMT_ROLES}><DeleteRequestsPage /></RequireRoles>} />
              <Route path="cases"             element={<RequireRoles roles={[...ADMIN_ROLES]} permissions={['hr.cases.manage']}><CaseManagement /></RequireRoles>} />
              <Route path="checklists"        element={<RequireRoles roles={MGMT_ROLES}><HrChecklists /></RequireRoles>} />
              <Route path="benefits"          element={<HrBenefits />} />
              <Route path="departments"       element={<RequireRoles roles={MGMT_ROLES}><DepartmentsPage /></RequireRoles>} />
              <Route path="teams"             element={<RequireRoles roles={MGMT_ROLES}><TeamsPage /></RequireRoles>} />
              {/* Moved from Ondi (/ondi/groups, which now redirects here) —
                  grouping staff is a people-management task. */}
              <Route path="groups"            element={<RequireRoles roles={[...ADMIN_ROLES]} permissions={['groups.manage']}><OndiGroups /></RequireRoles>} />
              {/* Invitations/Login History/Devices moved to Ondi Business (same
                  underlying records) — these three routes stay only as
                  redirects so old links/bookmarks still land somewhere real. */}
              <Route path="invitations"       element={<Navigate to="/ondi?tab=invites" replace />} />
              <Route path="staff-directory"   element={<Navigate to="/nexushr/employees" replace />} />
              {/* StaffDetail and its API deliberately support a directory-only
                  projection for colleagues; sensitive HR/pay data remains
                  server-gated to the employee and authorised managers. */}
              <Route path="staff/:id"         element={<StaffDetail />} />
              <Route path="staff/:id/job/:action" element={<AxisJobChangePage />} />
              <Route path="workers/new"       element={<AxisNewWorkerPage />} />
              <Route path="job-changes"       element={<AxisPendingChangesPage />} />
              <Route path="time-corrections"  element={<AxisTimeCorrectionsPage />} />
              {/* Moved to Ondi Business (same devices/login-history data Ondi
                  already owns — see OndiItAdmin.tsx's own header comment). */}
              <Route path="it-admin"          element={<Navigate to="/ondi/it-admin" replace />} />
              <Route path="activity-logs"     element={<RequireRoles roles={MGMT_ROLES}><ActivityLogsPage /></RequireRoles>} />
              <Route path="login-history"     element={<Navigate to="/ondi/login-activity" replace />} />
              <Route path="device-management" element={<Navigate to="/ondi/sessions" replace />} />
              <Route path="me"                element={<MyHubPage />} />
              <Route path="clock-in"          element={<ClockInPage />} />
              <Route path="leaves"            element={<RequireRoles roles={MGMT_ROLES}><LeavesPage /></RequireRoles>} />
              <Route path="attendance"        element={<RequireRoles roles={MGMT_ROLES}><AttendancePage /></RequireRoles>} />
              <Route path="devices"           element={<RequireRoles roles={MGMT_ROLES}><DevicesPage /></RequireRoles>} />
              <Route path="platform-devices"  element={<RequireRoles roles={['SUPER_ADMIN']}><SuperAdminAttendanceDevices /></RequireRoles>} />
              <Route path="shifts"            element={<RequireRoles roles={MGMT_ROLES}><ShiftsPage /></RequireRoles>} />
              <Route path="overtime"          element={<RequireRoles roles={MGMT_ROLES}><OvertimePage /></RequireRoles>} />
              <Route path="holidays"          element={<RequireRoles roles={MGMT_ROLES}><HolidaysPage /></RequireRoles>} />
              <Route path="designations"      element={<RequireRoles roles={MGMT_ROLES}><DesignationsPage /></RequireRoles>} />
              <Route path="payroll"           element={<RequireRoles roles={PAYROLL_ROLES}><PayrollPage /></RequireRoles>} />
              <Route path="my-payslips"       element={<MyPayslipsPage />} />
              <Route path="announcements"     element={<RequireRoles roles={MGMT_ROLES}><AnnouncementsPage /></RequireRoles>} />
              {/* Everyone, not just MGMT_ROLES — a survey is only worth
                  having if the people it's asking about can actually answer
                  it; admin-only actions (create/close/results) are gated
                  inside the page itself. */}
              <Route path="surveys"           element={<Surveys />} />
              <Route path="org-chart"         element={<RequireRoles roles={MGMT_ROLES} permissions={['org_chart.manage']}><OrgChart /></RequireRoles>} />
              <Route path="employment"        element={<RequireRoles roles={MGMT_ROLES}><EmploymentRecords /></RequireRoles>} />
              <Route path="workforce-planning" element={<RequireRoles roles={MGMT_ROLES}><WorkforcePlanning /></RequireRoles>} />
              <Route path="recruitment"       element={<RequireRoles roles={MGMT_ROLES}><RecruitmentPage /></RequireRoles>} />
              <Route path="performance"       element={<RequireRoles roles={MGMT_ROLES}><Performance /></RequireRoles>} />
              {/* Everyone, not MGMT-only — enrollment is real self-service
                  (same precedent as Benefits); course management is gated
                  inside the page itself. */}
              <Route path="training"          element={<Training />} />
              <Route path="documents"         element={<RequireRoles roles={[...ADMIN_ROLES]} permissions={['hr.documents.manage']}><HrDocuments /></RequireRoles>} />
              <Route path="visitors"          element={<RequireRoles roles={MGMT_ROLES}><HrVisitors /></RequireRoles>} />
              <Route path="assets"            element={<RequireRoles roles={MGMT_ROLES}><HrAssets /></RequireRoles>} />
              {/* Permission Matrix merged into the Roles & Permissions page itself (a view toggle there now). */}
              <Route path="permissions"       element={<Navigate to="/nexushr/roles" replace />} />
              <Route path="privacy"           element={<RequireRoles roles={[...ADMIN_ROLES]}><DPODashboard /></RequireRoles>} />
            </Route>

            <Route path="*" element={<Navigate to="/nexushr" replace />} />
          </Routes>
          </div>
        </div>
        <GoogleWorkspaceRightSidebar />
      </div>
    </WorkspaceApp>
  );
}
