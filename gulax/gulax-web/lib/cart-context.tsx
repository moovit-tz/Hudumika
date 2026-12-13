"use client"

import "./legacy-storage"

import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react"

export type CartItem = {
  id: string
  name: string
  brand: string | null
  sku: string | null
  price: number
  thumbnail: string | null
  unit: string
  stock: number | null
  supplierName: string | null
  category: string | null
  qty: number
}

type CartCtx = {
  cart: CartItem[]
  add: (product: Omit<CartItem, "qty">) => void
  remove: (id: string) => void
  updateQty: (id: string, qty: number) => void
  clear: () => void
  count: number
  total: number
}

const KEY = "gulax_gms_cart_v1"
const EVT = "gulax_cart_update"

function readStorage(): CartItem[] {
  if (typeof window === "undefined") return []
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as CartItem[] } catch { return [] }
}

function writeStorage(items: CartItem[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items))
    window.dispatchEvent(new Event(EVT))
  } catch {}
}

const CartContext = createContext<CartCtx | null>(null)

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>([])

  useEffect(() => {
    setCart(readStorage())
    const onUpdate = () => setCart(readStorage())
    window.addEventListener(EVT, onUpdate)
    window.addEventListener("storage", onUpdate)
    return () => {
      window.removeEventListener(EVT, onUpdate)
      window.removeEventListener("storage", onUpdate)
    }
  }, [])

  const add = useCallback((product: Omit<CartItem, "qty">) => {
    setCart(prev => {
      const exists = prev.find(c => c.id === product.id)
      const next = exists
        ? prev.map(c => c.id === product.id ? { ...c, qty: c.qty + 1 } : c)
        : [...prev, { ...product, qty: 1 }]
      writeStorage(next)
      return next
    })
  }, [])

  const remove = useCallback((id: string) => {
    setCart(prev => { const next = prev.filter(c => c.id !== id); writeStorage(next); return next })
  }, [])

  const updateQty = useCallback((id: string, qty: number) => {
    setCart(prev => {
      const next = qty <= 0 ? prev.filter(c => c.id !== id) : prev.map(c => c.id === id ? { ...c, qty } : c)
      writeStorage(next)
      return next
    })
  }, [])

  const clear = useCallback(() => {
    setCart([])
    try { localStorage.removeItem(KEY); window.dispatchEvent(new Event(EVT)) } catch {}
  }, [])

  const count = cart.reduce((s, c) => s + c.qty, 0)
  const total = cart.reduce((s, c) => s + c.price * c.qty, 0)

  return (
    <CartContext.Provider value={{ cart, add, remove, updateQty, clear, count, total }}>
      {children}
    </CartContext.Provider>
  )
}

export function useCart(): CartCtx {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error("useCart must be used inside <CartProvider>")
  return ctx
}
