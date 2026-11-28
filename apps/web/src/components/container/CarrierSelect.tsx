import React, { useEffect, useId, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover.js';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '../ui/command.js';
import { cn } from '@/lib/utils';
import { SHIPPING_LINES, detectShippingLine, ShippingLine } from './shippingLines.js';
import { CarrierLogo } from './CarrierLogo.js';
import '../ui/search-results.css';
import './CarrierSelect.css';

interface CarrierSelectProps {
  value?: string;
  onChange: (carrierName: string, shippingLine?: ShippingLine | null) => void;
  /** When given, the equipment owner is detected from the BIC prefix and offered as a one-click choice. */
  containerNumber?: string;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  autoDetectNotice?: boolean;
}

const searchText = (l: ShippingLine) =>
  [l.shortName, l.name, l.code, l.country, l.headquarters, l.alliance, ...l.bicPrefixes].filter(Boolean).join(' ');

/** Substring ranking (same idea as ui/combobox): only genuine matches show, best first. */
function carrierFilter(value: string, search: string): number {
  const v = value.toLowerCase();
  const q = search.trim().toLowerCase();
  if (!q) return 1;
  if (v.startsWith(q)) return 1;
  if (new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(v)) return 0.7;
  return v.includes(q) ? 0.4 : 0;
}

/**
 * Shipping-line picker. Built on Popover + Command like ui/combobox, so the
 * list renders in a portal (never clipped by a card's overflow), flips when
 * there is no room below, and is keyboard navigable. Lines outside the
 * catalogue can still be entered as a custom carrier.
 */
export const CarrierSelect: React.FC<CarrierSelectProps> = ({
  value = '', onChange, containerNumber, label, placeholder = 'Select a shipping line',
  disabled = false, required = false, size = 'md', className = '', autoDetectNotice = true,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const id = useId();

  const detected = useMemo(
    () => (containerNumber && containerNumber.trim().length >= 3 ? detectShippingLine(containerNumber) : null),
    [containerNumber],
  );
  const selectedLine = useMemo(() => {
    const v = value.toLowerCase();
    return v ? SHIPPING_LINES.find(l => [l.shortName, l.name, l.code, l.id].some(x => x.toLowerCase() === v)) ?? null : null;
  }, [value]);

  useEffect(() => { if (!open) setSearch(''); }, [open]);

  const choose = (line: ShippingLine) => { onChange(line.shortName, line); setOpen(false); };
  const chooseCustom = (text: string) => { const t = text.trim(); if (!t) return; onChange(t, detectShippingLine(t)); setOpen(false); };
  const typed = search.trim();
  const exact = typed && SHIPPING_LINES.some(l => [l.shortName, l.name].some(x => x.toLowerCase() === typed.toLowerCase()));
  const showDetected = autoDetectNotice && detected && selectedLine?.id !== detected.id;

  return (
    <div className={cn('carrier-select', className)} data-size={size}>
      {label && (
        <label className="carrier-select-label" id={`${id}-label`} htmlFor={`${id}-trigger`}>
          {label}{required && <span className="carrier-select-req" aria-hidden="true"> *</span>}
        </label>
      )}

      <Popover open={open} onOpenChange={setOpen}>
        <div className="carrier-select-control">
          <PopoverTrigger asChild>
            <button
              id={`${id}-trigger`}
              type="button"
              data-ui-field="combobox"
              data-slot="combobox-trigger"
              aria-labelledby={label ? `${id}-label ${id}-trigger` : undefined}
              aria-label={label ? undefined : 'Shipping line'}
              aria-required={required || undefined}
              disabled={disabled}
              className="carrier-select-trigger flex min-h-(--ctl-h) w-full items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-input bg-transparent px-3 py-(--ds-input-py,8px) text-sm font-medium shadow-sm transition-colors hover:border-primary/40 focus:outline-none focus:border-foreground/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="carrier-select-value">
                {selectedLine ? (
                  <><CarrierLogo carrier={selectedLine} size={20} variant="mark" /><span className="truncate">{selectedLine.shortName}</span></>
                ) : value ? (
                  <><CarrierLogo carrier={value} size={20} variant="mark" /><span className="truncate">{value}</span></>
                ) : (
                  <span className="truncate text-muted-foreground">{placeholder}</span>
                )}
              </span>
              <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          {value && !disabled && (
            <button type="button" className="carrier-select-clear" aria-label="Clear shipping line" onClick={() => onChange('', null)} data-ui-native-button="">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <PopoverContent align="start" collisionPadding={16} className="search-results-panel carrier-select-panel">
          <Command filter={carrierFilter}>
            <CommandInput placeholder="Search by name, code or prefix (MSC, MAEU…)" value={search} onValueChange={setSearch} />
            <CommandList className="search-results-list">
              <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
                No shipping line matches “{typed}”.
              </CommandEmpty>
              <CommandGroup>
                {SHIPPING_LINES.map(line => {
                  const isSelected = selectedLine?.id === line.id;
                  const sub = [line.name !== line.shortName ? line.name : null, line.country, line.alliance && line.alliance !== 'Standalone' ? line.alliance : null].filter(Boolean).join(' · ');
                  return (
                    <CommandItem
                      key={line.id}
                      value={`${line.id} ${searchText(line)}`}
                      data-is-selected={isSelected ? 'true' : undefined}
                      onSelect={() => choose(line)}
                      className={cn('carrier-select-item flex items-center gap-2.5 px-3 py-2 cursor-pointer rounded-md text-[13px] font-medium', isSelected && 'is-selected font-semibold text-(--teal)')}
                    >
                      <CarrierLogo carrier={line} size={24} variant="mark" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="carrier-select-name">
                          <span className="truncate">{line.shortName}</span>
                          <span className="carrier-select-code">{line.bicPrefixes.slice(0, 3).join(', ')}</span>
                        </span>
                        {sub && <span className="truncate text-[11.5px] text-muted-foreground font-normal">{sub}</span>}
                      </span>
                      {isSelected && <Check className="h-4 w-4 shrink-0 text-(--teal)" aria-hidden="true" />}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
              {typed && !exact && (
                <CommandGroup heading="Not in the list">
                  {/* cmdk filters this item too; its value always contains the typed text, so it stays visible. */}
                  <CommandItem value={`custom ${typed}`} onSelect={() => chooseCustom(typed)} className="carrier-select-item flex items-center gap-2.5 px-3 py-2 cursor-pointer rounded-md text-[13px] font-medium">
                    <span className="carrier-select-custom" aria-hidden="true">+</span>
                    <span className="truncate">Use “{typed}” as the carrier</span>
                  </CommandItem>
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {/* Below the field, so it never pushes the control out of line with its neighbours. */}
      {showDetected && (
        <button type="button" className="carrier-select-detected" onClick={() => choose(detected!)} data-ui-native-button="">
          <CarrierLogo carrier={detected!} size="xs" variant="mark" />
          <span>Owner from prefix: <strong>{detected!.shortName}</strong></span>
          <span className="carrier-select-apply">Use</span>
        </button>
      )}
    </div>
  );
};
