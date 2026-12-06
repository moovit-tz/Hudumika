import {
  Car, CarFront, Cable, Circle, CircleDot, ClipboardList, Cog, Disc3, Droplet, Droplets, Flame, FolderKanban, Gauge,
  Hammer, Lightbulb, LockOpen, MailCheck, Nut, Package, Plane, Search, Settings, ShieldCheck, ShoppingBag,
  ShoppingCart, Snowflake, Sparkles, Star, Store, Tag, Wallet, Waves, Wind, Wrench, Zap, Filter, Shield,
  type LucideIcon,
} from "lucide-react"

/**
 * Gereji's flat line icons by name. Replaces emoji, which Windows renders as
 * 3D Fluent artwork that clashes with the glass UI. Unknown names fall back
 * to Package so a stale stored value never renders blank.
 */
const GLYPHS: Record<string, LucideIcon> = {
  Car, CarFront, Cable, Circle, CircleDot, ClipboardList, Cog, Disc3, Droplet, Droplets, Flame, FolderKanban, Gauge,
  Hammer, Lightbulb, LockOpen, MailCheck, Nut, Package, Plane, Search, Settings, ShieldCheck, ShoppingBag,
  ShoppingCart, Snowflake, Sparkles, Star, Store, Tag, Wallet, Waves, Wind, Wrench, Zap, Filter, Shield,
}

export type GlyphName = keyof typeof GLYPHS

export function Glyph({ name, size = 18, className, strokeWidth = 1.8 }: { name: string; size?: number; className?: string; strokeWidth?: number }) {
  const Icon = GLYPHS[name] ?? Package
  return <Icon size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />
}

/** Marketplace part category → icon name. */
export const CATEGORY_GLYPH: Record<string, string> = {
  engine: "Cog", transmission: "Cog", brakes: "Disc3", suspension: "Nut", electrical: "Zap",
  filters: "Filter", oils: "Droplet", tyres: "CircleDot", wheels: "Circle", body: "Car",
  lighting: "Lightbulb", exhaust: "Wind", cooling: "Snowflake", belts: "Cable", accessories: "Sparkles",
  default: "Package",
}
