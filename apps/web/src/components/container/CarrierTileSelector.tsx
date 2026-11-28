import React, { useMemo, useState } from 'react';
import { Icon } from '../Icon.js';
import { Input } from '../ui/input.js';
import { Badge } from '../ui/badge.js';
import { Button } from '../ui/button.js';
import { CarrierLogo } from './CarrierLogo.js';
import { SHIPPING_LINES, detectShippingLine, type ShippingLine } from './shippingLines.js';

const FEATURED_CARRIER_IDS = [
  'msc',
  'maersk',
  'cma_cgm',
  'cosco',
  'one',
  'hapag_lloyd',
  'evergreen',
  'pil',
  'oocl',
  'yang_ming',
  'zim',
  'hmm',
];

export interface CarrierTileSelectorProps {
  value: string;
  onChange: (carrierName: string, shippingLine?: ShippingLine | null) => void;
  containerNumber?: string;
  blNumber?: string;
  /** Carrier/schedule names that already have an active demurrage tariff for the chosen size */
  tariffSchedules?: string[];
}

export const CarrierTileSelector: React.FC<CarrierTileSelectorProps> = ({
  value,
  onChange,
  containerNumber,
  blNumber,
  tariffSchedules = [],
}) => {
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);

  const detected = useMemo(() => {
    const fromContainer = containerNumber && containerNumber.trim().length >= 3
      ? detectShippingLine(containerNumber)
      : null;
    if (fromContainer) return { line: fromContainer, source: 'container prefix' };
    const fromBl = blNumber && blNumber.trim().length >= 4
      ? detectShippingLine(blNumber)
      : null;
    if (fromBl) return { line: fromBl, source: 'B/L prefix' };
    return null;
  }, [containerNumber, blNumber]);

  const tariffLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const schedule of tariffSchedules) {
      if (!schedule?.trim()) continue;
      map.set(schedule.trim().toLowerCase(), schedule.trim());
      const matched = detectShippingLine(schedule);
      if (matched) map.set(matched.id, schedule.trim());
    }
    return map;
  }, [tariffSchedules]);

  const selectedLine = useMemo(() => {
    const clean = value.trim().toLowerCase();
    if (!clean) return null;
    return (
      SHIPPING_LINES.find(l =>
        [l.shortName, l.name, l.code, l.id].some(x => x.toLowerCase() === clean)
      ) ?? detectShippingLine(value)
    );
  }, [value]);

  // Custom schedules configured in tenant tariffs that don't map to a known shipping line
  const customTariffSchedules = useMemo(() => {
    return tariffSchedules.filter(name => name.trim() && !detectShippingLine(name));
  }, [tariffSchedules]);

  const trimmedQuery = query.trim();
  const lowerQuery = trimmedQuery.toLowerCase();

  const visibleLines = useMemo(() => {
    if (lowerQuery) {
      return SHIPPING_LINES.filter(line => {
        const hay = [
          line.shortName,
          line.name,
          line.code,
          line.country,
          line.alliance ?? '',
          ...line.bicPrefixes,
          ...(line.aliases ?? []),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(lowerQuery);
      });
    }

    if (showAll) return SHIPPING_LINES;

    const featuredSet = new Set(FEATURED_CARRIER_IDS);
    if (selectedLine) featuredSet.add(selectedLine.id);
    if (detected?.line) featuredSet.add(detected.line.id);
    for (const line of SHIPPING_LINES) {
      if (tariffLookup.has(line.id) || tariffLookup.has(line.shortName.toLowerCase())) {
        featuredSet.add(line.id);
      }
    }

    const orderedFeatured = FEATURED_CARRIER_IDS
      .map(id => SHIPPING_LINES.find(l => l.id === id))
      .filter((l): l is ShippingLine => Boolean(l));
    const extras = SHIPPING_LINES.filter(
      l => featuredSet.has(l.id) && !FEATURED_CARRIER_IDS.includes(l.id)
    );
    return [...orderedFeatured, ...extras];
  }, [lowerQuery, showAll, selectedLine, detected, tariffLookup]);

  const filteredCustomSchedules = useMemo(() => {
    if (!lowerQuery) return customTariffSchedules;
    return customTariffSchedules.filter(s => s.toLowerCase().includes(lowerQuery));
  }, [customTariffSchedules, lowerQuery]);

  const exactMatchExists = useMemo(() => {
    if (!trimmedQuery) return true;
    const inLines = SHIPPING_LINES.some(l =>
      [l.shortName, l.name, l.code].some(x => x.toLowerCase() === lowerQuery)
    );
    const inCustom = customTariffSchedules.some(s => s.toLowerCase() === lowerQuery);
    return inLines || inCustom;
  }, [trimmedQuery, lowerQuery, customTariffSchedules]);

  const selectLine = (line: ShippingLine) => {
    // Prefer exact tenant tariff schedule name if one exists for this shipping line so tariff lookup matches 1:1
    const preferredScheduleName =
      tariffLookup.get(line.shortName.toLowerCase()) ??
      tariffLookup.get(line.name.toLowerCase()) ??
      tariffLookup.get(line.id) ??
      line.shortName;
    onChange(preferredScheduleName, line);
  };

  const showDetectedBanner = Boolean(
    detected?.line && selectedLine?.id !== detected.line.id
  );

  return (
    <div className="dcw-carrier-selector">
      {showDetectedBanner && detected && (
        <button
          type="button"
          className="dcw-detected-banner"
          onClick={() => selectLine(detected.line)}
          data-ui-native-button=""
        >
          <span className="dcw-detected-banner-left">
            <CarrierLogo carrier={detected.line} size={24} variant="mark" />
            <span>
              Detected from {detected.source}: <strong>{detected.line.shortName}</strong>
              <span className="dcw-detected-sub"> ({detected.line.name})</span>
            </span>
          </span>
          <span className="dcw-detected-action">Use {detected.line.shortName}</span>
        </button>
      )}

      <div className="dcw-carrier-toolbar">
        <div className="dcw-search-wrap">
          <Icon name="search" size={14} color="var(--ink3)" className="dcw-search-icon" />
          <Input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Filter shipping lines by name, SCAC or prefix (e.g. COSCO, MSKU, ONEY)…"
            className="dcw-search-input"
            aria-label="Filter shipping lines"
          />
          {query && (
            <button
              type="button"
              className="dcw-search-clear"
              aria-label="Clear carrier filter"
              onClick={() => setQuery('')}
              data-ui-native-button=""
            >
              <Icon name="x" size={13} />
            </button>
          )}
        </div>

        {value && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange('', null)}
          >
            Clear selection
          </Button>
        )}
      </div>

      <div className="dcw-carrier-grid" role="radiogroup" aria-label="Shipping lines">
        {visibleLines.map(line => {
          const isSelected =
            selectedLine?.id === line.id ||
            value.trim().toLowerCase() === line.shortName.toLowerCase();
          const hasTariff =
            tariffLookup.has(line.id) ||
            tariffLookup.has(line.shortName.toLowerCase()) ||
            tariffLookup.has(line.name.toLowerCase());

          return (
            <button
              key={line.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => selectLine(line)}
              className={`dcw-carrier-tile ${isSelected ? 'is-selected' : ''}`}
              data-ui-native-button=""
            >
              <div className="dcw-carrier-tile-top">
                <CarrierLogo carrier={line} size={28} variant="mark" />
                {isSelected ? (
                  <span className="dcw-tile-check" aria-hidden="true">
                    <Icon name="check" size={11} color="#fff" strokeWidth={3} />
                  </span>
                ) : hasTariff ? (
                  <Badge variant="success">Tariff</Badge>
                ) : null}
              </div>
              <div className="dcw-carrier-tile-body">
                <span className="dcw-carrier-tile-name">{line.shortName}</span>
                <span className="dcw-carrier-tile-meta">
                  {line.bicPrefixes.slice(0, 2).join(' · ')}
                </span>
              </div>
            </button>
          );
        })}

        {filteredCustomSchedules.map(schedule => {
          const isSelected = value.trim().toLowerCase() === schedule.toLowerCase();
          return (
            <button
              key={`schedule-${schedule}`}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onChange(schedule, null)}
              className={`dcw-carrier-tile ${isSelected ? 'is-selected' : ''}`}
              data-ui-native-button=""
            >
              <div className="dcw-carrier-tile-top">
                <CarrierLogo carrier={schedule} size={28} variant="mark" />
                {isSelected ? (
                  <span className="dcw-tile-check" aria-hidden="true">
                    <Icon name="check" size={11} color="#fff" strokeWidth={3} />
                  </span>
                ) : (
                  <Badge variant="success">Tariff</Badge>
                )}
              </div>
              <div className="dcw-carrier-tile-body">
                <span className="dcw-carrier-tile-name">{schedule}</span>
                <span className="dcw-carrier-tile-meta">Facility / tariff schedule</span>
              </div>
            </button>
          );
        })}

        {trimmedQuery && !exactMatchExists && (
          <button
            type="button"
            onClick={() => {
              onChange(trimmedQuery, detectShippingLine(trimmedQuery));
              setQuery('');
            }}
            className="dcw-carrier-tile dcw-carrier-tile--custom"
            data-ui-native-button=""
          >
            <div className="dcw-carrier-tile-top">
              <span className="dcw-custom-plus" aria-hidden="true">
                <Icon name="plus" size={14} color="var(--teal)" />
              </span>
            </div>
            <div className="dcw-carrier-tile-body">
              <span className="dcw-carrier-tile-name">Use “{trimmedQuery}”</span>
              <span className="dcw-carrier-tile-meta">Custom carrier or facility</span>
            </div>
          </button>
        )}
      </div>

      {!lowerQuery && SHIPPING_LINES.length > visibleLines.length && (
        <div className="dcw-carrier-more">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowAll(true)}
          >
            Show all {SHIPPING_LINES.length} shipping lines &amp; leasing owners
          </Button>
        </div>
      )}
      {!lowerQuery && showAll && (
        <div className="dcw-carrier-more">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowAll(false)}
          >
            Show major lines only
          </Button>
        </div>
      )}
    </div>
  );
};
