"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"

/**
 * A number field that shows thousands separators while you type
 * (1280000 → 1,280,000) and still hands the page the plain number.
 *
 * Drop-in for <input type="number">:
 *  - onChange gets the event with e.target.value set to the plain number
 *    ("1280000", "12.5", "-3", or "" when empty), so existing handlers work.
 *  - `name` goes on a hidden input carrying the plain number, so server
 *    actions and FormData read "1280000", never "1,280,000".
 *  - min / max are still checked (as a validity message on the field).
 *  - Decimals are allowed unless `step` is a whole number; a minus sign only
 *    when `min` is unset or below zero.
 */
type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue"> & {
  value?: string | number | readonly string[] | null
  defaultValue?: string | number | readonly string[] | null
  ref?: React.Ref<HTMLInputElement>
}

const toRaw = (v: Props["value"]): string => {
  if (v === null || v === undefined) return ""
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : ""
  if (typeof v === "string") return v
  return v.join("")
}

/** Keep digits, one dot (if allowed) and a leading minus (if allowed). */
function clean(text: string, decimals: boolean, negative: boolean): string {
  let s = text.replace(/[\s,_]/g, "").replace(/−/g, "-")
  const neg = negative && s.startsWith("-")
  s = s.replace(/[^\d.]/g, "")
  if (!decimals) s = s.replace(/\./g, "")
  else {
    const i = s.indexOf(".")
    if (i !== -1) s = s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, "")
  }
  return (neg ? "-" : "") + s
}

/** "-1234567.50" → "-1,234,567.50"; keeps a trailing "." or "0" while typing. */
export function groupDigits(raw: string): string {
  if (raw === "" || raw === "-") return raw
  const neg = raw.startsWith("-")
  const body = neg ? raw.slice(1) : raw
  const [int, dec] = body.split(".")
  const grouped = int.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return (neg ? "-" : "") + grouped + (dec !== undefined ? `.${dec}` : "")
}

const isWholeStep = (step: Props["step"]) =>
  step !== undefined && step !== "any" && Number.isInteger(Number(step))

export function NumberInput({ value, defaultValue, onChange, name, min, max, step, inputMode, ref, ...rest }: Props) {
  const controlled = value !== undefined
  const decimals = !isWholeStep(step)
  const negative = min === undefined || min === "" || Number(min) < 0

  const propRaw = clean(toRaw(controlled ? value : defaultValue), decimals, negative)
  const [text, setText] = useState(() => groupDigits(propRaw))
  const raw = clean(text, decimals, negative)

  // The page changed the value itself (reset, clamp, loaded data): follow it.
  useEffect(() => {
    if (controlled && propRaw !== raw) setText(groupDigits(propRaw))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlled, propRaw])

  const inner = useRef<HTMLInputElement | null>(null)
  const caret = useRef<number | null>(null) // significant characters left of the caret

  useLayoutEffect(() => {
    const el = inner.current
    if (!el || caret.current === null || document.activeElement !== el) return
    let seen = 0, pos = 0
    while (pos < text.length && seen < caret.current) { if (text[pos] !== ",") seen++; pos++ }
    el.setSelectionRange(pos, pos)
    caret.current = null
  }, [text])

  // min / max as a validity message, since the field is no longer type="number".
  useEffect(() => {
    const el = inner.current
    if (!el) return
    const n = Number(raw)
    let msg = ""
    if (raw !== "" && raw !== "-" && Number.isFinite(n)) {
      if (min !== undefined && min !== "" && n < Number(min)) msg = `Enter ${groupDigits(String(min))} or more`
      else if (max !== undefined && max !== "" && n > Number(max)) msg = `Enter ${groupDigits(String(max))} or less`
    }
    el.setCustomValidity(msg)
  }, [raw, min, max])

  const setRef = (el: HTMLInputElement | null) => {
    inner.current = el
    if (typeof ref === "function") ref(el)
    else if (ref) (ref as React.RefObject<HTMLInputElement | null>).current = el
  }

  return (
    <>
      <input
        {...rest}
        ref={setRef}
        type="text"
        inputMode={inputMode ?? (decimals ? "decimal" : "numeric")}
        autoComplete={rest.autoComplete ?? "off"}
        value={text}
        onChange={e => {
          const el = e.target
          const before = el.value.slice(0, el.selectionStart ?? el.value.length)
          caret.current = clean(before, decimals, negative).length
          const next = clean(el.value, decimals, negative)
          setText(groupDigits(next))
          if (onChange) { el.value = next; onChange(e) }
        }}
      />
      {name && <input type="hidden" name={name} value={raw === "-" ? "" : raw} disabled={rest.disabled} />}
    </>
  )
}
