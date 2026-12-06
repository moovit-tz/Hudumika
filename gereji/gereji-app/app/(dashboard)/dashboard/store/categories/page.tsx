"use client"

import { useState, useEffect } from "react"
import { Header } from "@/components/layout/header"
import { Plus, Edit, Trash2, Tag, X } from "lucide-react"
import { createPortal } from "react-dom"
import { Glyph } from "@/components/ui/glyph"

type Category = { id: string; name: string; slug: string; description: string | null; icon: string; color: string; isActive: boolean; createdAt: string }

const ICONS = ["Package", "Wrench", "Shield", "Car", "Zap", "Droplets", "Gauge", "Settings", "Star", "Tag"]
const COLORS = ["#ff9900", "#44bf81", "#f6b727", "#e0705c", "#9b7bc4", "#4fa3b5", "#ef8a4c", "#d36b8f", "#3fa58f", "#6f8fa5"]

type FormState = { name: string; description: string; icon: string; color: string }
const DEFAULT_FORM: FormState = { name: "", description: "", icon: "Package", color: "#ff9900" }

function CategoryModal({ initial, onSave, onClose }: {
  initial?: Partial<FormState>; onSave: (data: FormState) => Promise<void>; onClose: () => void
}) {
  const [form, setForm] = useState<FormState>({ ...DEFAULT_FORM, ...initial })
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) return
    setSaving(true)
    await onSave(form)
    setSaving(false)
  }

  if (typeof document === "undefined") return null
  return createPortal(
    <div className="ec-modal-overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ec-modal">
        <div className="ec-modal-head">
          <span className="ec-modal-title">{initial ? "Edit Category" : "New Category"}</span>
          <button type="button" className="ec-modal-close" onClick={onClose}><X size={14} /></button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="ec-modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="g-form-group">
              <label className="g-label">Category Name *</label>
              <input className="g-input" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Engine Parts" required />
            </div>
            <div className="g-form-group">
              <label className="g-label">Description</label>
              <input className="g-input" value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} placeholder="Optional short description" />
            </div>
            <div>
              <label className="g-label" style={{ marginBottom: 8, display: "block" }}>Icon</label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {ICONS.map(icon => (
                  <button
                    key={icon} type="button"
                    onClick={() => setForm(p => ({ ...p, icon }))}
                    style={{
                      width: 40, height: 40, borderRadius: 8, border: `2px solid ${form.icon === icon ? form.color : "var(--g-border)"}`,
                      background: form.icon === icon ? form.color + "22" : "var(--g-bg)",
                      fontSize: 20, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
                    }}
                    aria-label={icon}
                  >
                    <Glyph name={icon} size={18} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="g-label" style={{ marginBottom: 8, display: "block" }}>Color</label>
              <div className="ec-color-picker">
                {COLORS.map(c => (
                  <button
                    key={c} type="button"
                    className={`ec-color-swatch${form.color === c ? " selected" : ""}`}
                    style={{ background: c }}
                    onClick={() => setForm(p => ({ ...p, color: c }))}
                    aria-label={`Color ${c}`}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="ec-modal-foot">
            <button type="button" className="g-btn g-btn-outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
              {saving ? "Saving…" : initial ? "Save Changes" : "Create Category"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

export default function CategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading]       = useState(true)
  const [modal, setModal]           = useState<"new" | Category | null>(null)

  function load() {
    setLoading(true)
    fetch("/api/ec/categories").then(r => r.json()).then(d => { setCategories(d.categories ?? []); setLoading(false) })
  }
  useEffect(() => { load() }, [])

  async function handleCreate(data: FormState) {
    await fetch("/api/ec/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
    setModal(null); load()
  }

  async function handleUpdate(id: string, data: FormState) {
    await fetch(`/api/ec/categories/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
    setModal(null); load()
  }

  async function handleDelete(id: string, name: string) {
    if (!confirm(`Delete category "${name}"? Products in this category will become uncategorized.`)) return
    await fetch(`/api/ec/categories/${id}`, { method: "DELETE" })
    load()
  }

  return (
    <>
      <Header title="Categories" />
      <main className="g-main">
        <div className="g-page-header">
          <div>
            <div className="g-page-title">Categories</div>
            <div className="g-page-sub">{categories.length} categories</div>
          </div>
          <button type="button" className="g-btn g-btn-primary" onClick={() => setModal("new")}>
            <Plus size={15} /> New Category
          </button>
        </div>

        {loading ? (
          <div style={{ textAlign: "center", padding: 48, color: "var(--g-text-muted)", fontSize: 13 }}>Loading…</div>
        ) : categories.length === 0 ? (
          <div className="g-card">
            <div className="g-empty">
              <Tag size={40} style={{ opacity: 0.25, display: "block", margin: "0 auto 10px" }} />
              <div className="g-empty-title">No categories yet</div>
              <div className="g-empty-desc">Organise your products with categories</div>
              <button type="button" className="g-btn g-btn-primary g-btn-sm" style={{ marginTop: 12 }} onClick={() => setModal("new")}>
                <Plus size={13} /> New Category
              </button>
            </div>
          </div>
        ) : (
          <div className="ec-cat-grid">
            {categories.map(cat => (
              <div key={cat.id} className="ec-cat-card" style={{ borderTopColor: cat.color }}>
                <div className="ec-cat-card-icon"><Glyph name={cat.icon} size={22} /></div>
                <div className="ec-cat-card-name">{cat.name}</div>
                {cat.description && <div className="ec-cat-card-count">{cat.description}</div>}
                <div className="ec-cat-card-foot">
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setModal(cat)}>
                    <Edit size={12} /> Edit
                  </button>
                  <button type="button" className="g-btn g-btn-sm" style={{ background: "rgba(239,68,68,0.1)", color: "var(--st-red)", border: "none" }} onClick={() => handleDelete(cat.id, cat.name)}>
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {modal === "new" && (
        <CategoryModal onSave={handleCreate} onClose={() => setModal(null)} />
      )}
      {modal && modal !== "new" && (
        <CategoryModal
          initial={{ name: modal.name, description: modal.description ?? "", icon: modal.icon, color: modal.color }}
          onSave={data => handleUpdate(modal.id, data)}
          onClose={() => setModal(null)}
        />
      )}
    </>
  )
}
