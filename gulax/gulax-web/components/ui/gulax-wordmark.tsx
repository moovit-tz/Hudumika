/**
 * The Gulax wordmark: the brand mark plus the name set in Geist. Text rather
 * than a traced image, so it stays sharp and needs no redraw when renamed.
 */
export function GulaxWordmark({ height = 34, color = "#0971FE", className, style }: {
  height?: number
  color?: string
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <span
      className={className}
      role="img"
      aria-label="Gulax"
      style={{ display: "inline-flex", alignItems: "center", gap: height * 0.22, color, ...style }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/gulax-icon.svg" alt="" width={height} height={height} style={{ display: "block" }} />
      <span
        aria-hidden="true"
        style={{
          fontFamily: "var(--font-geist-sans), system-ui, sans-serif",
          fontWeight: 700,
          fontSize: height * 0.82,
          letterSpacing: "-0.03em",
          lineHeight: 1,
        }}
      >
        Gulax
      </span>
    </span>
  )
}
