import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** The signed-in user's Hudumika in-app notifications (own + workspace-wide). */
type ApiN = { id: string; type: string | null; title: string | null; message: string | null; link: string | null; read: boolean; created_at: string }
export async function listNotifications() {
  const { notifications } = await hudumika.get<{ notifications: ApiN[] }>("/v1/gereji/notifications")
  return notifications.map(n => ({ id: n.id, type: n.type ?? "info", title: n.title ?? "Notification", body: n.message ?? "", link: n.link, isRead: n.read, createdAt: n.created_at }))
}
export const markRead = (id: string) => hudumika.patch<{ ok: true }>(`/v1/gereji/notifications/${id}`, {})
export const markAllRead = () => hudumika.patch<{ ok: true }>("/v1/gereji/notifications", {})
export const clearRead = () => hudumika.delete<{ ok: true }>("/v1/gereji/notifications")
