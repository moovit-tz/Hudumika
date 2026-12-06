import { db } from "@/lib/db"
import { companies, users, customers, vehicles, jobCards, parts } from "@/db/schema"
import bcrypt from "bcryptjs"

async function main() {
  console.log("Seeding database…")

  const [company] = await db.insert(companies).values({
    name: "Demo Garage Ltd",
    slug: "demo-garage",
    email: "info@demogarge.co.ke",
    phone: "+254 700 000 000",
    country: "Kenya",
    currency: "KES",
    taxRate: 16,
  }).returning()

  const hashed = await bcrypt.hash("password123", 12)
  const [owner] = await db.insert(users).values({
    name: "Admin User",
    email: "admin@demogarge.co.ke",
    password: hashed,
    role: "owner",
    companyId: company.id,
  }).returning()

  const [customer] = await db.insert(customers).values({
    name: "John Kamau",
    email: "john@example.com",
    phone: "+254 722 111 222",
    companyId: company.id,
  }).returning()

  const [vehicle] = await db.insert(vehicles).values({
    plate: "KCA 123A",
    make: "Toyota",
    model: "Hilux",
    year: 2020,
    color: "White",
    fuelType: "diesel",
    mileage: 85000,
    customerId: customer.id,
    companyId: company.id,
  }).returning()

  await db.insert(jobCards).values({
    number: "JC-0001",
    status: "in_progress",
    priority: "normal",
    description: "Full service + brake pad replacement",
    vehicleId: vehicle.id,
    companyId: company.id,
  })

  await db.insert(parts).values([
    { name: "Engine Oil 5W30 (1L)", sku: "OIL-5W30", brand: "Castrol", quantity: 48, minStock: 10, buyPrice: 850, sellPrice: 1200, unit: "bottle", companyId: company.id },
    { name: "Oil Filter", sku: "FILTER-OIL", brand: "Denso", quantity: 15, minStock: 5, buyPrice: 450, sellPrice: 750, unit: "pcs", companyId: company.id },
    { name: "Brake Pads (Front)", sku: "BRAKE-FRONT", brand: "Brembo", quantity: 3, minStock: 4, buyPrice: 2200, sellPrice: 3500, unit: "set", companyId: company.id },
    { name: "Air Filter", sku: "FILTER-AIR", brand: "Mann", quantity: 8, minStock: 5, buyPrice: 650, sellPrice: 1100, unit: "pcs", companyId: company.id },
  ])

  console.log("✓ Seeded successfully")
  console.log("  Login: admin@demogarge.co.ke / password123")
  process.exit(0)
}

main().catch((e) => { console.error(e); process.exit(1) })
