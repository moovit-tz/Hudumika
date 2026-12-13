import { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from '../lib/router.js';
import { gulaxAppUrl } from '../lib/gulax-app.js';
import { WorkspaceApp } from './WorkspaceApp.js';
import { GoogleWorkspaceRightSidebar } from '../components/GoogleWorkspaceRightSidebar.js';
import { AppSidebar } from '../components/AppSidebar.js';
import type { SidebarSection } from '../components/AppSidebar.js';
import { AppHeader } from '../components/AppHeader.js';
import { PageLayout } from '../components/PageLayout.js';
import '../pages/gulax/gulax.css';

import { GulaxOverview } from '../pages/gulax/GulaxOverview.js';
import { GulaxJobCards } from '../pages/gulax/GulaxJobCards.js';
import { GulaxVehicles } from '../pages/gulax/GulaxVehicles.js';
import { GulaxEstimates } from '../pages/gulax/GulaxEstimates.js';
import { GulaxWarranty } from '../pages/gulax/GulaxWarranty.js';
import { GulaxInsurance } from '../pages/gulax/GulaxInsurance.js';
import { GulaxAngaParts } from '../pages/gulax/GulaxAngaParts.js';
import { GulaxAngaCustomers } from '../pages/gulax/GulaxAngaCustomers.js';
import { GulaxAngaSuppliers } from '../pages/gulax/GulaxAngaSuppliers.js';
import { GulaxAngaLocations } from '../pages/gulax/GulaxAngaLocations.js';
import { GulaxAngaRfqs } from '../pages/gulax/GulaxAngaRfqs.js';
import { GulaxAngaQuotes } from '../pages/gulax/GulaxAngaQuotes.js';
import { GulaxAngaAog } from '../pages/gulax/GulaxAngaAog.js';
import { GulaxAngaGoodsReceipts } from '../pages/gulax/GulaxAngaGoodsReceipts.js';
import { GulaxAngaStockUnits } from '../pages/gulax/GulaxAngaStockUnits.js';
import { GulaxAngaRental } from '../pages/gulax/GulaxAngaRental.js';

const NAV: SidebarSection[] = [
  {
    items: [
      { label: 'Overview',   icon: 'grid',       path: '/gulax',            exact: true },
      { label: 'Job Cards',  icon: 'clipboard',   path: '/gulax/job-cards'   },
      { label: 'Vehicles',   icon: 'truck',       path: '/gulax/vehicles'    },
      { label: 'Estimates',  icon: 'fileText',    path: '/gulax/estimates'   },
    ],
  },
  {
    title: 'After-Sales',
    items: [
      { label: 'Warranty',   icon: 'shield', path: '/gulax/warranty'   },
      { label: 'Insurance',  icon: 'shield', path: '/gulax/insurance'  },
    ],
  },
  {
    title: 'ANGA PartsOS',
    items: [
      { label: 'AOG Desk',   icon: 'alertTriangle', path: '/gulax/anga/aog'  },
      { label: 'RFQs',       icon: 'fileText', path: '/gulax/anga/rfqs'      },
      { label: 'Quotes',     icon: 'invoice',  path: '/gulax/anga/quotes'    },
      { label: 'Parts',      icon: 'package',  path: '/gulax/anga/parts'     },
      { label: 'Customers',  icon: 'users',    path: '/gulax/anga/customers' },
      { label: 'Suppliers',  icon: 'truck',    path: '/gulax/anga/suppliers' },
      { label: 'Locations',  icon: 'mapPin',   path: '/gulax/anga/locations' },
      { label: 'Goods Receipts', icon: 'package', path: '/gulax/anga/goods-receipts' },
      { label: 'Stock Units',    icon: 'layers',   path: '/gulax/anga/stock-units'    },
      { label: 'Rental',         icon: 'calendar', path: '/gulax/anga/rental'        },
    ],
  },
];

/**
 * Gulax lives in its own app (gulax/gulax-app, on this API). When that app is configured,
 * any /gulax/* link hands over to the matching page there, signed in through Ondi. Without
 * it (a build with no VITE_GULAX_URL), the older pages below still serve.
 */
function GulaxHandoff({ url }: { url: string }) {
  useEffect(() => { window.location.replace(url); }, [url]);
  return (
    <div role="status" style={{ padding: 32, color: 'var(--ink2)' }}>
      Opening Gulax… <a href={url} data-native-link>Continue</a>
    </div>
  );
}

export function GulaxShell() {
  const location = useLocation();
  const handoff = gulaxAppUrl(location.pathname);
  if (handoff) return <GulaxHandoff url={handoff} />;
  return (
    <WorkspaceApp appId="gulax">
      <div className="app-shell">
        <AppSidebar appId="gulax" sections={NAV} />
        <div className="app-main">
          <AppHeader />
          <div className="app-shell-content">
            <Routes>
              <Route element={<PageLayout />}>
                <Route index element={<GulaxOverview />} />
                <Route path="job-cards" element={<GulaxJobCards />} />
                <Route path="vehicles" element={<GulaxVehicles />} />
                <Route path="estimates" element={<GulaxEstimates />} />
                <Route path="warranty" element={<GulaxWarranty />} />
                <Route path="insurance" element={<GulaxInsurance />} />
                <Route path="anga/aog" element={<GulaxAngaAog />} />
                <Route path="anga/rfqs" element={<GulaxAngaRfqs />} />
                <Route path="anga/quotes" element={<GulaxAngaQuotes />} />
                <Route path="anga/parts" element={<GulaxAngaParts />} />
                <Route path="anga/customers" element={<GulaxAngaCustomers />} />
                <Route path="anga/suppliers" element={<GulaxAngaSuppliers />} />
                <Route path="anga/locations" element={<GulaxAngaLocations />} />
                <Route path="anga/goods-receipts" element={<GulaxAngaGoodsReceipts />} />
                <Route path="anga/stock-units" element={<GulaxAngaStockUnits />} />
                <Route path="anga/rental" element={<GulaxAngaRental />} />
              </Route>
              <Route path="*" element={<Navigate to="/gulax" replace />} />
            </Routes>
          </div>
        </div>
        <GoogleWorkspaceRightSidebar />
      </div>
    </WorkspaceApp>
  );
}
