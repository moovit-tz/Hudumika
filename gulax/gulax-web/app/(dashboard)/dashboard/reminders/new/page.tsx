import { redirect } from "next/navigation"

/** Sending a reminder is a popup on the Reminders card now. */
export default function NewReminderPage() {
  redirect("/dashboard/reminders?send=1")
}
