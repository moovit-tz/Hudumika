import { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Line } from '@react-three/drei';
import { Button } from './ui/button.js';
import { Icon } from './Icon.js';
import { SealEmpty } from '../pages/seal/SealKit.js';

// 3D warehouse view: floors stacked as decks, racks placed from the same
// grid_row/grid_col/floor_level/max_stack_tiers the 2D plan uses, and the
// aisles between rack rows. Same react-three-fiber + drei stack as Tracking's
// cargo-loading view.

interface Tier3D { tier: number; lotCount: number; occupancyPct: number }
interface Location3D {
  id: string; code: string; gridRow: number | null; gridCol: number | null;
  maxStackTiers: number; occupancyPct: number; flagged: boolean; tiers: Tier3D[];
  lengthM?: number | null; widthM?: number | null; heightM?: number | null;
  volumeCbm?: number | null; lotVolumeCbm?: number;
}
interface Floor3D { floorLevel: number; label: string; locations: Location3D[] }
interface Palette { low: string; mid: string; high: string; accent: string; route: string; aisle: string; deck: string; deckUpper: string }

const FLOOR_HEIGHT = 3.2;
const TIER_HEIGHT = 0.6;
const CELL_SIZE = 1.4;
const FALLBACK: Palette = { low: '#22c55e', mid: '#eab308', high: '#ef4444', accent: '#0f766e', route: '#f59e0b', aisle: '#94a3b8', deck: '#e2e8f0', deckUpper: '#cbd5e1' };

function readPalette(): Palette {
  if (typeof document === 'undefined') return FALLBACK;
  const probe = document.createElement('span');
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const resolve = (token: string, fallback: string) => {
    probe.style.color = '';
    probe.style.color = `var(${token})`;
    const c = getComputedStyle(probe).color;
    return /^(rgb|#)/.test(c) ? c : fallback;
  };
  const p: Palette = {
    low: resolve('--green', FALLBACK.low), mid: resolve('--gold', FALLBACK.mid), high: resolve('--red', FALLBACK.high),
    accent: resolve('--seal', FALLBACK.accent), route: resolve('--gold', FALLBACK.route), aisle: resolve('--ink3', FALLBACK.aisle),
    deck: resolve('--border', FALLBACK.deck), deckUpper: resolve('--ink3', FALLBACK.deckUpper),
  };
  probe.remove();
  return p;
}

/**
 * WebGL cannot read CSS variables, so the design tokens are resolved to concrete
 * colours, and resolved again when the theme changes. Anything the 3D library
 * cannot parse keeps its fallback.
 */
function useTokenPalette(): Palette {
  const [palette, setPalette] = useState<Palette>(readPalette);
  useEffect(() => {
    const refresh = () => setPalette(readPalette());
    const obs = new MutationObserver(refresh);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', refresh);
    return () => { obs.disconnect(); mq.removeEventListener('change', refresh); };
  }, []);
  return palette;
}

const band = (p: Palette, pct: number) => pct >= 86 ? p.high : pct >= 61 ? p.mid : p.low;

function RackStack({ loc, offsetX, offsetZ, baseY, palette, onSelect }: { loc: Location3D; offsetX: number; offsetZ: number; baseY: number; palette: Palette; onSelect: (loc: Location3D) => void }) {
  const [hovered, setHovered] = useState(false);
  const x = (loc.gridCol! - offsetX) * CELL_SIZE;
  const z = (loc.gridRow! - offsetZ) * CELL_SIZE;
  return (
    <group position={[x, baseY, z]}>
      {loc.tiers.map((t, i) => (
        <mesh key={t.tier} position={[0, i * TIER_HEIGHT + TIER_HEIGHT / 2, 0]}
          onPointerOver={e => { e.stopPropagation(); setHovered(true); }} onPointerOut={() => setHovered(false)}
          onClick={e => { e.stopPropagation(); onSelect(loc); }}>
          <boxGeometry args={[CELL_SIZE * 0.8, TIER_HEIGHT * 0.85, CELL_SIZE * 0.8]} />
          <meshStandardMaterial color={band(palette, t.occupancyPct)} transparent opacity={t.lotCount > 0 ? (hovered ? 1 : 0.88) : 0.18}
            emissive={loc.flagged ? palette.high : hovered ? palette.accent : '#000000'} emissiveIntensity={loc.flagged ? 0.4 : hovered ? 0.25 : 0} />
        </mesh>
      ))}
    </group>
  );
}

function AisleLines({ locations, offsetX, offsetZ, y, palette }: { locations: Location3D[]; offsetX: number; offsetZ: number; y: number; palette: Palette }) {
  const rows = [...new Set(locations.map(l => l.gridRow!))].sort((a, b) => a - b);
  const cols = [...new Set(locations.map(l => l.gridCol!))].sort((a, b) => a - b);
  if (cols.length === 0 || rows.length === 0) return null;
  const minCol = cols[0], maxCol = cols[cols.length - 1];
  const minRow = rows[0], maxRow = rows[rows.length - 1];
  const lines: [number, number, number][][] = [];
  for (let r = minRow; r <= maxRow; r++) {
    lines.push([[(minCol - offsetX - 0.5) * CELL_SIZE, y, (r - offsetZ) * CELL_SIZE], [(maxCol - offsetX + 0.5) * CELL_SIZE, y, (r - offsetZ) * CELL_SIZE]]);
  }
  // One cross-aisle at the entry column so every row aisle connects to a route out.
  lines.push([[(minCol - offsetX - 0.5) * CELL_SIZE, y, (minRow - offsetZ - 0.5) * CELL_SIZE], [(minCol - offsetX - 0.5) * CELL_SIZE, y, (maxRow - offsetZ + 0.5) * CELL_SIZE]]);
  return <>{lines.map((pts, i) => {
    const main = i === lines.length - 1;
    return <Line key={i} points={pts} color={main ? palette.route : palette.aisle} lineWidth={main ? 2.5 : 1} dashed={!main} dashSize={0.15} gapSize={0.1} />;
  })}</>;
}

function FloorDeck({ floor, offsetX, offsetZ, minRow, maxRow, minCol, maxCol, palette, onSelect }: {
  floor: Floor3D; offsetX: number; offsetZ: number; minRow: number; maxRow: number; minCol: number; maxCol: number; palette: Palette; onSelect: (loc: Location3D) => void;
}) {
  const placed = floor.locations.filter(l => l.gridRow != null && l.gridCol != null);
  const y = floor.floorLevel * FLOOR_HEIGHT;
  const width = (maxCol - minCol + 2) * CELL_SIZE;
  const depth = (maxRow - minRow + 2) * CELL_SIZE;
  const centerX = ((minCol + maxCol) / 2 - offsetX) * CELL_SIZE;
  const centerZ = ((minRow + maxRow) / 2 - offsetZ) * CELL_SIZE;
  return (
    <group>
      <mesh position={[centerX, y - 0.05, centerZ]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial color={floor.floorLevel === 0 ? palette.deck : palette.deckUpper} transparent opacity={0.35} />
      </mesh>
      {placed.length > 0 && <AisleLines locations={placed} offsetX={offsetX} offsetZ={offsetZ} y={y + 0.01} palette={palette} />}
      {placed.map(loc => <RackStack key={loc.id} loc={loc} offsetX={offsetX} offsetZ={offsetZ} baseY={y} palette={palette} onSelect={onSelect} />)}
    </group>
  );
}

export function SealWarehouse3D({ floors }: { floors: Floor3D[] }) {
  const [selected, setSelected] = useState<Location3D | null>(null);
  const palette = useTokenPalette();
  const allPlaced = useMemo(() => floors.flatMap(f => f.locations.filter(l => l.gridRow != null && l.gridCol != null)), [floors]);
  const rows = allPlaced.map(l => l.gridRow!);
  const cols = allPlaced.map(l => l.gridCol!);
  const minRow = rows.length ? Math.min(...rows) : 0, maxRow = rows.length ? Math.max(...rows) : 0;
  const minCol = cols.length ? Math.min(...cols) : 0, maxCol = cols.length ? Math.max(...cols) : 0;
  const offsetX = (minCol + maxCol) / 2, offsetZ = (minRow + maxRow) / 2;
  const span = Math.max(maxCol - minCol, maxRow - minRow, 4) * CELL_SIZE;
  const topY = (Math.max(...floors.map(f => f.floorLevel), 0) + 1) * FLOOR_HEIGHT;

  if (allPlaced.length === 0) {
    return <SealEmpty icon="layers" title="Nothing placed yet" message="Place locations on the grid in the 2D plan, then come back to 3D." compact />;
  }

  return (
    <div className="sk-3d">
      <Canvas className="sk-3d-canvas" camera={{ position: [span * 1.3, topY * 1.6, span * 1.3], fov: 45 }} aria-label="3D view of the facility. Drag to rotate, scroll to zoom.">
        <ambientLight intensity={0.75} />
        <directionalLight position={[10, 16, 8]} intensity={0.9} />
        {floors.map(f => <FloorDeck key={f.floorLevel} floor={f} offsetX={offsetX} offsetZ={offsetZ} minRow={minRow} maxRow={maxRow} minCol={minCol} maxCol={maxCol} palette={palette} onSelect={setSelected} />)}
        <OrbitControls enablePan enableZoom enableRotate target={[0, topY / 2, 0]} />
      </Canvas>
      <ul className="sk-legend sk-3d-overlay sk-3d-legend" aria-label="Key">
        <li data-band="low">Up to 60%</li><li data-band="mid">61 to 85%</li><li data-band="high">86% or more</li>
        <li data-line="route">Main route</li><li data-line="aisle">Aisle</li>
      </ul>
      {selected && (
        <div className="sk-3d-overlay sk-3d-pick" role="status">
          <div className="sk-3d-pick-head">
            <strong className="sk-mono">{selected.code}</strong>
            <Button variant="ghost" size="icon" aria-label="Close" onClick={() => setSelected(null)}><Icon name="x" size={14} /></Button>
          </div>
          {selected.lengthM != null && selected.widthM != null && selected.heightM != null && (
            <span className="sk-sub">{selected.lengthM} × {selected.widthM} × {selected.heightM} m{selected.volumeCbm != null ? ` (${selected.volumeCbm.toFixed(2)} m³)` : ''}</span>
          )}
          {selected.tiers.map(t => <span key={t.tier}>Tier {t.tier}: {t.lotCount > 0 ? `${t.occupancyPct}% full` : 'empty'}</span>)}
        </div>
      )}
    </div>
  );
}
