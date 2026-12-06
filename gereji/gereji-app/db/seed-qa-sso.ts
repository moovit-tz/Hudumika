/**
 * Local-only QA test seed for Ondi SSO — Gereji side.
 *
 * Reuses Hudumika's own demo identities (Login.tsx's DEMO_ACCOUNTS) as the
 * Ondi identities under test, per the user's direction — not fabricated QA
 * accounts. Gereji's NextAuth signIn callback (lib/auth.ts) only lets an
 * Ondi sign-in through when an `accounts` row already exists with
 * provider='ondi' and providerAccountId = the Ondi `sub` — otherwise it's
 * "/access-denied?reason=unmapped". This script links Super Admin only.
 *
 * Manager (manager@msomi.co) is DELIBERATELY left out of this file — Gereji
 * is the one standalone app the rollout plan asked to leave unlinked for
 * that identity, so Manager's Ondi sign-in here must hit the real
 * "unmapped" denial path. There is also no admin-linking UI in Gereji yet
 * (a known, already-flagged gap), so this is also the only way any account
 * ever gets linked today.
 *
 * The id below is Hudumika's real users.id for viden@optin.co.tz —
 * verified against the live DB via `npm run db:seed:qa-sso -w apps/api`
 * (that script is read-only).
 *
 * Usage:
 *   tsx db/seed-qa-sso.ts            seed (safe to re-run)
 *   tsx db/seed-qa-sso.ts --clean    remove only this one link
 */
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { companies, users, accounts } from "@/db/schema"

// Hudumika users.id for viden@optin.co.tz — this IS the Ondi `sub` claim.
const SUPER_ADMIN_SUB = "f7c30a8f-b30f-47a1-9fe7-3b0340eb34d7"
const SUPER_ADMIN_EMAIL = "viden@optin.co.tz"
const QA_COMPANY_SLUG = "qa-suite-gereji"

function assertNotProduction() {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to seed: NODE_ENV=production.")
    process.exit(1)
  }
  // Gereji's destination is a local SQLite file resolved from process.cwd()
  // (see lib/db.ts) — inherently local, no host to check.
}

async function main() {
  assertNotProduction()

  if (process.argv.includes("--clean")) {
    console.log("Removing QA SSO link from Gereji...")
    await db.delete(accounts).where(eq(accounts.providerAccountId, SUPER_ADMIN_SUB))
    await db.delete(users).where(eq(users.email, SUPER_ADMIN_EMAIL))
    await db.delete(companies).where(eq(companies.slug, QA_COMPANY_SLUG))
    console.log("Done.")
    return
  }

  let [company] = await db.select().from(companies).where(eq(companies.slug, QA_COMPANY_SLUG)).limit(1)
  if (!company) {
    ;[company] = await db
      .insert(companies)
      .values({ name: "Hudumika QA Suite", slug: QA_COMPANY_SLUG, country: "Tanzania", currency: "TZS" })
      .returning()
  }
  console.log(`Company: ${company.name} (${company.id})`)

  const [already] = await db.select().from(users).where(eq(users.email, SUPER_ADMIN_EMAIL)).limit(1)
  let userId: string
  if (already) {
    userId = already.id
    await db.update(users).set({ role: "super_admin", companyId: company.id }).where(eq(users.id, userId))
  } else {
    const [created] = await db.insert(users).values({ name: "Super Admin", email: SUPER_ADMIN_EMAIL, role: "super_admin", companyId: company.id }).returning()
    userId = created.id
  }

  const [linkedElsewhere] = await db.select().from(accounts).where(eq(accounts.providerAccountId, SUPER_ADMIN_SUB)).limit(1)
  if (linkedElsewhere && linkedElsewhere.userId !== userId) {
    console.error(`Refusing to seed: Ondi subject ${SUPER_ADMIN_SUB} is already linked to a different Gereji user (${linkedElsewhere.userId}).`)
    process.exit(1)
  }
  if (!linkedElsewhere) {
    await db.insert(accounts).values({ userId, type: "oidc", provider: "ondi", providerAccountId: SUPER_ADMIN_SUB })
  }

  console.log("Gereji: Super Admin (super_admin) — linked. Manager intentionally NOT linked (tests the 'unmapped' denial path).")
  console.log("Done. Re-run this script any time; it will not create duplicates.")
}

main().catch((e) => { console.error(e); process.exit(1) })
