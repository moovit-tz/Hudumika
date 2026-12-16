import { redirect } from "next/navigation"

export const metadata = { title: "Send Reminder", robots: { index: false } }

/** Sending a reminder is a popup on the Reminders card now. */
export default function NewReminderPage() {
  redirect("/dashboard/reminders?send=1")
}
