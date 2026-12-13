import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Locale and decimal rules per currency code
const CURRENCY_LOCALE: Record<string, string> = {
  TZS: "en-TZ", KES: "en-KE", UGX: "en-UG", RWF: "en-RW", ETB: "am-ET",
  USD: "en-US", EUR: "de-DE", GBP: "en-GB", ZAR: "en-ZA",
  NGN: "en-NG", GHS: "en-GH",
}
// Currencies that carry no fractional units
const WHOLE_UNIT = new Set(["TZS", "KES", "UGX", "RWF", "NGN"])

export function formatCurrency(amount: number, currency = "TZS") {
  const locale = CURRENCY_LOCALE[currency] ?? "en-TZ"
  const decimals = WHOLE_UNIT.has(currency) ? 0 : 2
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount)
}

export function formatDate(date: Date | string) {
  return new Date(date).toLocaleDateString("en-TZ", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

export function slugify(text: string) {
  return text.toLowerCase().replace(/\s+/g, "-").replace(/[^\w-]+/g, "")
}

export function generateNumber(prefix: string, count: number) {
  return `${prefix}-${String(count + 1).padStart(4, "0")}`
}
