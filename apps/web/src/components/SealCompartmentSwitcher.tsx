import { useEffect, useState } from 'react';
import { Icon } from './Icon.js';
import { CompanyAvatar } from './PersonAvatar.js';
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover.js';
import { apiFetch } from '../lib/api.js';
import { useSealCompartmentId } from '../hooks/useSealCompartment.js';

interface Compartment {
  id: string;
  code: string;
  name: string;
  warehouse_type?: string;
  logo_url?: string | null;
}

interface Props {
  collapsed?: boolean;
}

// "All facilities" is not a real entity, so it has no logo to show; it keeps
// a grid icon. A real facility goes through CompanyAvatar like every other logo.
function CompartmentAvatar({ compartment, size = 26 }: { compartment: Compartment | null; size?: number }) {
  if (!compartment) return <span className="seal-switcher-all" data-size={size} aria-hidden="true"><Icon name="grid" size={size * 0.5} /></span>;
  return <CompanyAvatar name={compartment.name} logoUrl={compartment.logo_url} size={size} shape="circle" />;
}

// Persistent "which warehouse am I viewing" context for SEAL — every
// multi-compartment list page (Lots, Dashboard, Stock Account, Yard Slots)
// reads useSealCompartmentId() and scopes its own fetch to it. Pages that
// are already single-compartment via their own route param (Heat Grid,
// Warehouse Layout) don't need this; they're unaffected.
export function SealCompartmentSwitcher({ collapsed }: Props) {
  const [compartments, setCompartments] = useState<Compartment[]>([]);
  const [compartmentId, setCompartmentId] = useSealCompartmentId();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () => {
      apiFetch('/v1/seal/compartments')
        .then(data => {
          if (!active) return;
          const list = Array.isArray(data) ? data : [];
          setCompartments(list);
          if (compartmentId && !list.some((r: Compartment) => r.id === compartmentId)) {
            setCompartmentId(null);
          }
        })
        .catch(() => {
          if (active) setCompartments([]);
        });
    };
    load();
    window.addEventListener('seal-warehouses-updated', load);
    return () => {
      active = false;
      window.removeEventListener('seal-warehouses-updated', load);
    };
  }, [compartmentId, setCompartmentId]);

  if (compartments.length === 0) return null;

  const currentCompartment = compartments.find(c => c.id === compartmentId) ?? null;

  const dropdownList = (
    <div className="seal-switcher-list" role="listbox" aria-label="Facility">
      <button type="button" role="option" aria-selected={compartmentId === null} onClick={() => { setCompartmentId(null); setIsOpen(false); }}
        className="seal-switcher-item" data-selected={compartmentId === null} data-ui-native-button="">
        <CompartmentAvatar compartment={null} />
        <span className="seal-switcher-name">All facilities</span>
        {compartmentId === null && <Icon name="check" size={14} className="seal-switcher-check" />}
      </button>
      {compartments.map(c => {
        const selected = compartmentId === c.id;
        return (
          <button type="button" role="option" aria-selected={selected} key={c.id} onClick={() => { setCompartmentId(c.id); setIsOpen(false); }}
            className="seal-switcher-item" data-selected={selected} data-ui-native-button="">
            <CompartmentAvatar compartment={c} />
            <span className="seal-switcher-name">{c.name}</span>
            {c.code && <span className="seal-switcher-code">{c.code}</span>}
            {selected && <Icon name="check" size={14} className="seal-switcher-check" />}
          </button>
        );
      })}
    </div>
  );

  if (collapsed) {
    return (
      <div className="seal-switcher-collapsed">
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <button type="button" className="seal-switcher-icon" aria-label={`Facility: ${currentCompartment?.name ?? 'All facilities'}`} data-ui-native-button="">
              <Icon name="warehouse" size={18} />
            </button>
          </PopoverTrigger>
          <PopoverContent side="right" align="start" className="w-60 p-2">
            <div className="seal-switcher-popover-title">Facility</div>
            {dropdownList}
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  return (
    <div className="seal-switcher">
      <div className="seal-switcher-head">
        <span className="seal-switcher-label" id="seal-switcher-label">Facility</span>
        <span className="seal-switcher-count">{compartments.length}</span>
      </div>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="seal-switcher-trigger" aria-labelledby="seal-switcher-label seal-switcher-current" data-ui-native-button="">
            <span className="sk-row">
              <CompartmentAvatar compartment={currentCompartment} size={24} />
              <span className="seal-switcher-name" id="seal-switcher-current">{currentCompartment ? currentCompartment.name : 'All facilities'}</span>
            </span>
            <Icon name="chevronDown" size={14} className="seal-switcher-chev" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="p-2 seal-switcher-pop">
          {dropdownList}
        </PopoverContent>
      </Popover>
    </div>
  );
}
