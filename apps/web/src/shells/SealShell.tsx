import { SealLotEditPage } from '../pages/SealLotEditPage.js';
import { InventoryWarehouses } from '../pages/InventoryWarehouses.js';
import { SealCompartmentSwitcher } from '../components/SealCompartmentSwitcher.js';
import { SealStockOverview } from '../pages/SealStockOverview.js';
import { SealCountDetailPage } from '../pages/SealCountDetailPage.js';
import { SealMovementHistory } from '../pages/SealMovementHistory.js';
import { Routes, Route, Navigate, useParams } from '../lib/router.js';
import '../pages/Seal.css';
import { WorkspaceApp } from './WorkspaceApp.js';
import { GoogleWorkspaceRightSidebar } from '../components/GoogleWorkspaceRightSidebar.js';
import { AppSidebar } from '../components/AppSidebar.js';
import type { SidebarSection } from '../components/AppSidebar.js';
import { AppHeader } from '../components/AppHeader.js';
import { PageLayout } from '../components/PageLayout.js';
import { SealDashboard } from '../pages/SealDashboard.js';
import { SealLots } from '../pages/SealLots.js';
import { SealLotDetail } from '../pages/SealLotDetail.js';
import { SealReceiveLot } from '../pages/SealReceiveLot.js';
import { SealCompartments } from '../pages/SealCompartments.js';
import { SealCompartmentDetail } from '../pages/SealCompartmentDetail.js';
import { SealCompartmentEdit } from '../pages/SealCompartmentEdit.js';
import { SealZoneHeatGrid } from '../pages/SealZoneHeatGrid.js';
import { SealGuarantees } from '../pages/SealGuarantees.js';
import { SealConsignmentNew } from '../pages/SealConsignmentNew.js';
import { SealConsignmentDetail } from '../pages/SealConsignmentDetail.js';
import { SealExaminations } from '../pages/SealExaminations.js';
import { SealStockAccount } from '../pages/SealStockAccount.js';
import { SealYardSlots } from '../pages/SealYardSlots.js';
import { SealYardMoves } from '../pages/SealYardMoves.js';
import { SealTariffs } from '../pages/SealTariffs.js';
import { SealWarehouseLayout } from '../pages/SealWarehouseLayout.js';
import { SealTasks } from '../pages/SealTasks.js';
import { SealMetrics } from '../pages/SealMetrics.js';
import { SealEquipment } from '../pages/SealEquipment.js';
import { SealAutomation } from '../pages/SealAutomation.js';
import { SealFulfillment } from '../pages/SealFulfillment.js';
import { SealFulfillmentDetail } from '../pages/SealFulfillmentDetail.js';
import { SealDispatchRequests } from '../pages/SealDispatchRequests.js';
import { SealSortingDashboard } from '../pages/SealSortingDashboard.js';
import { SealAppointmentPage } from '../pages/SealAppointments.js';
import { SealStorageInvoices } from '../pages/SealStorageInvoices.js';
import { SealAgedStorage } from '../pages/SealAgedStorage.js';
import { SealStockTransfers } from '../pages/SealStockTransfers.js';
import { SealStockTransferDetail, SealStockTransferNew } from '../pages/SealStockTransferDetail.js';
import { SealAdjustments } from '../pages/SealAdjustments.js';
import { SealExWarehouseEntries } from '../pages/seal/SealExWarehouseEntries.js';
import { SealExWarehouseEntryNew } from '../pages/seal/SealExWarehouseEntryNew.js';
import { SealExWarehouseEntryDetail } from '../pages/seal/SealExWarehouseEntryDetail.js';
import { SealTerminalOperations } from '../pages/seal/SealTerminalOperations.js';
import { SealGateReceiving } from '../pages/seal/SealGateReceiving.js';
import { SealGateVisit } from '../pages/seal/SealGateVisit.js';
import { SealPickWaves } from '../pages/seal/SealPickWaves.js';
// Inventory pages — these moved from the standalone Inventory app into SEAL.
// base `seal` plan: Items, Stock Levels, Stock Counts, Warehouses (= Compartments).
// Routes redirect /inventory/* here so existing bookmarks keep working.
import { InventoryItems } from '../pages/InventoryItems.js';
import { InventoryStock } from '../pages/InventoryStock.js';
import { InventoryCounts } from '../pages/InventoryCounts.js';
import { InventoryCountDetail } from '../pages/InventoryCountDetail.js';
import { useSealCapabilities } from '../hooks/useSealCapabilities.js';
import { SealCompliance } from '../pages/seal/SealCompliance.js';

/**
 * These pages read seal_customs_entries — the ex-warehouse entry that takes a
 * duty-suspended lot out of the bonded warehouse. They spent a while filed
 * under ClearOS as "Declarations", which put them next to, and made them look
 * like, the TANESW/TANSAD declaration a clearing agent lodges for an ordinary
 * import. They are a different document for a different purpose, and
 * seal_customs_entries has no shipment link at all (only lot_id), so nothing
 * on those screens could ever reach a consignment in Ops Command.
 *
 * They are back in SEAL under their real name. Both the old ClearOS paths and
 * the older /seal/declarations paths redirect here, since either could be
 * bookmarked.
 */
function ExWarehouseDetailRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/seal/ex-warehouse/${id}`} replace />;
}

export function buildSealNav(caps: ReturnType<typeof useSealCapabilities>): SidebarSection[] {
  const sections: SidebarSection[] = [
    { items: [{ label: 'Overview', icon: 'home', path: '/seal', exact: true }] },
    { title: 'RECEIVING', items: [
      { label: 'Gate & receiving', icon: 'truck', path: '/seal/gate-receiving' },
      ...(caps.containers ? [{ label: 'Gate scans', icon: 'camera' as const, path: '/seal/terminal?tab=gate-ocr' }] : []),
    ] },
    { title: 'STOCK', items: [
      { label: 'Stock balances', icon: 'layers', path: '/seal/stock' },
      { label: 'Lots & batches', icon: 'package', path: '/seal/lots' },
      { label: 'Transfers', icon: 'arrowRight', path: '/seal/stock-transfers' },
      { label: 'Stock counts', icon: 'clipboardList', path: '/seal/adjustments' },
    ] },
    { title: 'DISPATCH', items: [
      { label: 'Dispatch requests', icon: 'link', path: '/seal/dispatch-requests' },
      { label: 'Dispatch orders', icon: 'truck', path: '/seal/fulfillment' },
      { label: 'Pick waves', icon: 'layers', path: '/seal/pick-waves' },
    ] },
    { title: 'OPERATIONS', items: [
      { label: 'Tasks', icon: 'clipboardList', path: '/seal/activities' },
      { label: 'Equipment', icon: 'tool', path: '/seal/equipment' },
    ] },
  ];
  // Terminal tooling only where the selected facility (or any facility in all-facility scope) handles containers.
  if (caps.containers) sections.push(
    { title: 'YARD & TERMINAL', items: [
      { label: 'Yard moves', icon: 'truck', path: '/seal/yard-moves' },
      { label: 'Yard spaces', icon: 'grid', path: '/seal/yard-slots' },
      { label: 'Terminal', icon: 'terminal', path: '/seal/terminal' },
      { label: 'Damage & repairs', icon: 'clipboardList', path: '/seal/terminal?tab=surveys' },
      { label: 'Reefers', icon: 'activity', path: '/seal/terminal?tab=reefer' },
      { label: 'Rail', icon: 'train', path: '/seal/terminal?tab=rail' },
      { label: 'Cargo units', icon: 'package', path: '/seal/terminal?tab=handling-units' },
      { label: 'Carrier messages', icon: 'terminal', path: '/seal/terminal?tab=edi' },
    ] },
  );
  if (caps.customs) sections.push({ title: 'CUSTOMS', items: [
    { label: 'Bonded releases', icon: 'fileText', path: '/seal/ex-warehouse' },
    ...(caps.examinations ? [{ label: 'Inspections', icon: 'search' as const, path: '/seal/examinations' }] : []),
    ...(caps.guarantees ? [{ label: 'Bonds & guarantees', icon: 'shield' as const, path: '/seal/guarantees' }] : []),
    { label: 'Stock statement', icon: 'clipboard', path: '/seal/stock-account' },
  ] });
  sections.push(
    { title: 'BILLING', items: [
      { label: 'Charges & invoices', icon: 'fileText', path: '/seal/billing/invoices' },
      { label: 'Customer rates', icon: 'tag', path: '/seal/tariffs' },
      ...(caps.containers ? [{ label: 'Charge estimate', icon: 'tag' as const, path: '/seal/terminal?tab=tariffs' }] : []),
    ] },
    { title: 'REPORTS', items: [
      { label: 'Stock aging', icon: 'clock', path: '/seal/billing/aged-storage' },
      { label: 'Stock movements', icon: 'clipboard', path: '/seal/movements' },
      { label: 'Operations reports', icon: 'barChart', path: '/seal/metrics' },
    ] },
    { title: 'SETUP', items: [
      { label: 'Facilities', icon: 'warehouse', path: '/seal/compartments' },
      { label: 'Licences & deadlines', icon: 'shield', path: '/seal/compliance' },
      { label: 'Item catalogue', icon: 'tag', path: '/seal/items' },
      { label: 'Work rules', icon: 'zap', path: '/seal/automation' },
    ] },
  );
  return sections;
}

export function SealShell() {
  const caps = useSealCapabilities();
  const nav = buildSealNav(caps);

  return (
    <WorkspaceApp appId="seal">
      <div className="app-shell" data-seal="true">
        <AppSidebar
          appId="seal"
          sections={nav}
          beforeNav={({ collapsed }) => <SealCompartmentSwitcher collapsed={collapsed} />}
        />
        <div className="app-main">
          <AppHeader />
          <div className="app-shell-content">
            <Routes>
              <Route element={<PageLayout />}>
                <Route index                    element={<SealDashboard />}          />
                <Route path="metrics"           element={<SealMetrics />}            />
                <Route path="gate-receiving"    element={<SealGateReceiving />}      />
                <Route path="gate-visits/:id"   element={<SealGateVisit />}          />
                <Route path="appointments/new" element={<SealAppointmentPage />} />
                <Route path="appointments/:id/edit" element={<SealAppointmentPage />} />
                <Route path="appointments"      element={<SealGateReceiving />}      />
                <Route path="billing/invoices"  element={<SealStorageInvoices />}    />
                <Route path="billing/aged-storage" element={<SealAgedStorage />}     />
                <Route path="stock-transfers"         element={<SealStockTransfers />}     />
                <Route path="stock-transfers/new"     element={<SealStockTransferNew />}   />
                <Route path="stock-transfers/:id"     element={<SealStockTransferDetail />}/>
                <Route path="adjustments"             element={<SealAdjustments />}        />
                <Route path="lots"              element={<SealLots />}               />
                <Route path="lots/new"          element={<SealReceiveLot />}         />
                <Route path="lots/:id/edit" element={<SealLotEditPage />} />
                <Route path="lots/:id"          element={<SealLotDetail />}          />
                <Route path="compartments"      element={<SealCompartments />}       />
                <Route path="compartments/:id"  element={<SealCompartmentDetail />}   />
                <Route path="compartments/:id/edit" element={<SealCompartmentEdit />} />
                <Route path="compartments/:id/heat-grid" element={<SealZoneHeatGrid />} />
                <Route path="compartments/:id/layout"    element={<SealWarehouseLayout />} />
                <Route path="compartments/:id/sorting-dashboard" element={<SealSortingDashboard />} />
                <Route path="guarantees"        element={<SealGuarantees />}         />
                <Route path="consignments"      element={<SealGateReceiving />}      />
                <Route path="consignments/new"  element={<SealConsignmentNew />}     />
                <Route path="consignments/:id"  element={<SealConsignmentDetail />}  />
                <Route path="ex-warehouse"      element={<SealExWarehouseEntries />}     />
                <Route path="ex-warehouse/new"  element={<SealExWarehouseEntryNew />}    />
                <Route path="ex-warehouse/:id"  element={<SealExWarehouseEntryDetail />} />
                <Route path="declarations"      element={<Navigate to="/seal/ex-warehouse" replace />} />
                <Route path="declarations/new"  element={<Navigate to="/seal/ex-warehouse/new" replace />} />
                <Route path="declarations/:id"  element={<ExWarehouseDetailRedirect />} />
                <Route path="examinations"      element={<SealExaminations />}       />
                <Route path="stock-account"     element={<SealStockAccount />}       />
                <Route path="yard-slots"        element={<SealYardSlots />}          />
                <Route path="yard-moves"        element={<SealYardMoves />}          />
                <Route path="compliance"        element={<SealCompliance />}         />
                <Route path="terminal"          element={<SealTerminalOperations />} />
                <Route path="surveys"           element={<SealTerminalOperations />} />
                <Route path="reefer"            element={<SealTerminalOperations />} />
                <Route path="rail"              element={<SealTerminalOperations />} />
                <Route path="handling-units"    element={<SealTerminalOperations />} />
                <Route path="edi"               element={<SealTerminalOperations />} />
                <Route path="tariffs"           element={<SealTariffs />}            />
                <Route path="activities"        element={<SealTasks />}              />
                <Route path="equipment"         element={<SealEquipment />}          />
                <Route path="automation"         element={<SealAutomation />}         />
                <Route path="fulfillment"       element={<SealFulfillment />}        />
                <Route path="pick-waves"        element={<SealPickWaves />}          />
                <Route path="fulfillment/:id"   element={<SealFulfillmentDetail />}  />
                <Route path="dispatch-requests" element={<SealDispatchRequests />}   />
                {/* Inventory routes (formerly /inventory/*) */}
                <Route path="items"             element={<InventoryItems />}         />
                <Route path="stock"             element={<SealStockOverview />}         />
                <Route path="stock/item-ledger" element={<InventoryStock />} />
                <Route path="item-warehouses" element={<InventoryWarehouses />} />
                <Route path="adjustments/:id" element={<SealCountDetailPage />} />
                <Route path="movements" element={<SealMovementHistory />} />
                <Route path="counts"            element={<InventoryCounts />}        />
                <Route path="counts/:id"        element={<InventoryCountDetail />}   />
              </Route>
            </Routes>
          </div>
        </div>
        <GoogleWorkspaceRightSidebar />
      </div>
    </WorkspaceApp>
  );
}
