import { sql } from "drizzle-orm"
import {
  text, integer, real, sqliteTable, primaryKey, uniqueIndex, index,
} from "drizzle-orm/sqlite-core"

// ─── NextAuth ─────────────────────────────────────────────────────────────────

export const accounts = sqliteTable("account", {
  userId:            text("userId").notNull(),
  type:              text("type").notNull(),
  provider:          text("provider").notNull(),
  providerAccountId: text("providerAccountId").notNull(),
  refresh_token:     text("refresh_token"),
  access_token:      text("access_token"),
  expires_at:        integer("expires_at"),
  token_type:        text("token_type"),
  scope:             text("scope"),
  id_token:          text("id_token"),
  session_state:     text("session_state"),
}, (t) => ({
  pk: primaryKey({ columns: [t.provider, t.providerAccountId] }),
}))

export const sessions = sqliteTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId:       text("userId").notNull(),
  expires:      integer("expires", { mode: "timestamp" }).notNull(),
})

export const verificationTokens = sqliteTable("verificationToken", {
  identifier: text("identifier").notNull(),
  token:      text("token").notNull(),
  expires:    integer("expires", { mode: "timestamp" }).notNull(),
}, (t) => ({
  pk: primaryKey({ columns: [t.identifier, t.token] }),
}))

// ─── Plans ────────────────────────────────────────────────────────────────────

export const plans = sqliteTable("plan", {
  id:                 text("id").primaryKey(),
  name:               text("name").notNull(),
  price:              real("price").notNull().default(0),
  annualPrice:        real("annualPrice"),
  cycle:              text("cycle").notNull().default("monthly"),
  maxUsers:           integer("maxUsers").notNull().default(3),
  maxVehicles:        integer("maxVehicles").notNull().default(50),
  features:           text("features").notNull().default("[]"),
  includeMarketplace: integer("includeMarketplace", { mode: "boolean" }).notNull().default(false),
  includeInsurance:   integer("includeInsurance",   { mode: "boolean" }).notNull().default(false),
  includeFinance:     integer("includeFinance",     { mode: "boolean" }).notNull().default(false),
  includeAnga:        integer("includeAnga",        { mode: "boolean" }).notNull().default(false),
  sortOrder:          integer("sortOrder").notNull().default(0),
  isActive:           integer("isActive", { mode: "boolean" }).notNull().default(true),
})

// ─── Locations ────────────────────────────────────────────────────────────────

export const locations = sqliteTable("location", {
  id:        text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull(),
  name:      text("name").notNull(),
  address:   text("address"),
  phone:     text("phone"),
  isDefault: integer("isDefault", { mode: "boolean" }).notNull().default(false),
  isActive:  integer("isActive",  { mode: "boolean" }).notNull().default(true),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("location_company_idx").on(t.companyId),
}))

// ─── Companies ────────────────────────────────────────────────────────────────

export const companies = sqliteTable("company", {
  id:         text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name:       text("name").notNull(),
  slug:       text("slug").notNull().unique(),
  email:      text("email"),
  phone:      text("phone"),
  website:    text("website"),
  address:    text("address"),
  city:       text("city"),
  state:      text("state"),
  zip:        text("zip"),
  country:    text("country").notNull().default("Kenya"),
  logo:       text("logo"),
  currency:   text("currency").notNull().default("TZS"),
  taxRate:    real("taxRate").notNull().default(16),
  planId:     text("planId"),
  planExpiry: integer("planExpiry", { mode: "timestamp" }),
  meta:       text("meta"),
  createdAt:  integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:  integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Users ────────────────────────────────────────────────────────────────────

export const users = sqliteTable("user", {
  id:            text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name:          text("name"),
  email:         text("email").notNull().unique(),
  emailVerified: integer("emailVerified", { mode: "timestamp" }),
  image:         text("image"),
  password:      text("password"),
  role:          text("role").notNull().default("mechanic"),
  companyId:     text("companyId"),
  createdAt:     integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:     integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Customers ────────────────────────────────────────────────────────────────

export const customers = sqliteTable("customer", {
  id:        text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull(),
  name:      text("name").notNull(),
  email:     text("email"),
  phone:     text("phone"),
  address:   text("address"),
  notes:     text("notes"),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Vehicles ─────────────────────────────────────────────────────────────────

export const vehicles = sqliteTable("vehicle", {
  id:         text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:  text("companyId").notNull(),
  customerId: text("customerId"),
  plate:      text("plate").notNull(),
  make:       text("make").notNull(),
  model:      text("model").notNull(),
  year:       integer("year"),
  color:      text("color"),
  vin:        text("vin"),
  engineSize: text("engineSize"),
  fuelType:   text("fuelType").notNull().default("Petrol"),
  mileage:    integer("mileage"),
  notes:      text("notes"),
  createdAt:  integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:  integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq: uniqueIndex("vehicle_company_plate").on(t.companyId, t.plate),
}))

// ─── Job Cards ────────────────────────────────────────────────────────────────

export const jobCards = sqliteTable("job_card", {
  id:            text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  number:        text("number").notNull(),
  companyId:     text("companyId").notNull(),
  vehicleId:     text("vehicleId").notNull(),
  customerId:    text("customerId"),
  assignedToId:  text("assignedToId"),
  locationId:    text("locationId"),
  status:        text("status").notNull().default("pending"),
  priority:      text("priority").notNull().default("normal"),
  description:   text("description"),
  diagnosis:     text("diagnosis"),
  mileageIn:     integer("mileageIn"),
  mileageOut:    integer("mileageOut"),
  estimatedCost: real("estimatedCost"),
  insuranceCompany:  text("insuranceCompany"),
  insurancePolicyNo: text("insurancePolicyNo"),
  insuranceCover:    text("insuranceCover"),
  insuranceExpiry:   integer("insuranceExpiry", { mode: "timestamp" }),
  checkinItems:  text("checkinItems"),
  scratchMap:    text("scratchMap"),
  fuelLevel:     integer("fuelLevel").default(50),
  inspection:    text("inspection"),
  checkinAt:     integer("checkinAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  checkoutAt:    integer("checkoutAt", { mode: "timestamp" }),
  createdAt:     integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:     integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq: uniqueIndex("jobcard_company_num").on(t.companyId, t.number),
}))

export const jobItems = sqliteTable("job_item", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  jobCardId:   text("jobCardId").notNull(),
  type:        text("type").notNull().default("labour"),
  description: text("description").notNull(),
  quantity:    real("quantity").notNull().default(1),
  unitPrice:   real("unitPrice").notNull(),
  partId:      text("partId"),
})

// ─── Invoices ─────────────────────────────────────────────────────────────────

export const invoices = sqliteTable("invoice", {
  id:        text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  number:    text("number").notNull(),
  companyId: text("companyId").notNull(),
  jobCardId: text("jobCardId"),
  status:    text("status").notNull().default("draft"),
  subtotal:  real("subtotal").notNull().default(0),
  taxAmount: real("taxAmount").notNull().default(0),
  total:     real("total").notNull().default(0),
  dueDate:   integer("dueDate", { mode: "timestamp" }),
  paidAt:    integer("paidAt", { mode: "timestamp" }),
  notes:     text("notes"),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq: uniqueIndex("invoice_company_num").on(t.companyId, t.number),
}))

export const invoiceItems = sqliteTable("invoice_item", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  invoiceId:   text("invoiceId").notNull(),
  description: text("description").notNull(),
  quantity:    real("quantity").notNull().default(1),
  unitPrice:   real("unitPrice").notNull(),
  total:       real("total").notNull(),
})

// ─── Insurance ───────────────────────────────────────────────────────────────

export const insurancePolicies = sqliteTable("insurance_policy", {
  id:           text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:    text("companyId").notNull(),
  vehicleId:    text("vehicleId"),
  customerId:   text("customerId"),
  policyNo:     text("policyNo").notNull(),
  insurer:      text("insurer").notNull(),
  coverType:    text("coverType").notNull().default("comprehensive"),
  sumInsured:   real("sumInsured"),
  premium:      real("premium"),
  startDate:    integer("startDate", { mode: "timestamp" }),
  expiryDate:   integer("expiryDate", { mode: "timestamp" }),
  status:       text("status").notNull().default("active"),
  addons:       text("addons").default("[]"),
  notes:        text("notes"),
  meta:         text("meta"),
  createdAt:    integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:    integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

export const insuranceClaims = sqliteTable("insurance_claim", {
  id:             text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:      text("companyId").notNull(),
  claimNo:        text("claimNo").notNull(),
  policyId:       text("policyId"),
  vehicleId:      text("vehicleId"),
  customerId:     text("customerId"),
  jobCardId:      text("jobCardId"),
  incidentDate:   integer("incidentDate", { mode: "timestamp" }),
  incidentType:   text("incidentType").notNull().default("accident"),
  description:    text("description"),
  estimatedCost:  real("estimatedCost"),
  approvedAmount: real("approvedAmount"),
  status:         text("status").notNull().default("lodged"),
  inspectedAt:    integer("inspectedAt", { mode: "timestamp" }),
  settledAt:      integer("settledAt", { mode: "timestamp" }),
  adjustorName:   text("adjustorName"),
  notes:          text("notes"),
  createdAt:      integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:      integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Parts ────────────────────────────────────────────────────────────────────

export const parts = sqliteTable("part", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:   text("companyId").notNull(),
  sku:         text("sku"),
  name:        text("name").notNull(),
  description: text("description"),
  category:    text("category"),
  brand:       text("brand"),
  quantity:    integer("quantity").notNull().default(0),
  minStock:    integer("minStock").notNull().default(5),
  buyPrice:    real("buyPrice").notNull().default(0),
  sellPrice:   real("sellPrice").notNull().default(0),
  unit:        text("unit").notNull().default("piece"),
  createdAt:   integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:   integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Suppliers ────────────────────────────────────────────────────────────────

export const suppliers = sqliteTable("supplier", {
  id:        text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name:      text("name").notNull(),
  email:     text("email").notNull().unique(),
  password:  text("password").notNull(),
  phone:     text("phone"),
  address:   text("address"),
  city:      text("city"),
  country:   text("country").notNull().default("Kenya"),
  logo:      text("logo"),
  status:    text("status").notNull().default("pending"),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

export const supplierListings = sqliteTable("supplier_listing", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  supplierId:  text("supplierId").notNull(),
  name:        text("name").notNull(),
  description: text("description"),
  sku:         text("sku"),
  brand:       text("brand"),
  category:    text("category"),
  price:       real("price").notNull(),
  stock:       integer("stock").notNull().default(0),
  images:      text("images").notNull().default("[]"),
  isActive:    integer("isActive", { mode: "boolean" }).notNull().default(true),
  createdAt:   integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:   integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Quotes ───────────────────────────────────────────────────────────────────

export const quotes = sqliteTable("quote", {
  id:        text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  number:    text("number").notNull(),
  companyId: text("companyId").notNull(),
  jobCardId: text("jobCardId"),
  customerId: text("customerId"),
  status:    text("status").notNull().default("draft"),
  subtotal:  real("subtotal").notNull().default(0),
  taxAmount: real("taxAmount").notNull().default(0),
  total:     real("total").notNull().default(0),
  validUntil: integer("validUntil", { mode: "timestamp" }),
  notes:     text("notes"),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq: uniqueIndex("quote_company_num").on(t.companyId, t.number),
}))

export const quoteItems = sqliteTable("quote_item", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  quoteId:     text("quoteId").notNull(),
  description: text("description").notNull(),
  quantity:    real("quantity").notNull().default(1),
  unitPrice:   real("unitPrice").notNull(),
  total:       real("total").notNull(),
})

// ─── Payments ─────────────────────────────────────────────────────────────────

export const payments = sqliteTable("payment", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:   text("companyId").notNull(),
  invoiceId:   text("invoiceId"),
  amount:      real("amount").notNull(),
  method:      text("method").notNull().default("cash"),
  reference:   text("reference"),
  note:        text("note"),
  paidAt:      integer("paidAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  createdAt:   integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Subscription Payments ────────────────────────────────────────────────────

export const subscriptionPayments = sqliteTable("subscription_payment", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:   text("companyId").notNull(),
  planId:      text("planId"),
  planName:    text("planName").notNull(),
  amount:      real("amount").notNull(),
  cycle:       text("cycle").notNull().default("monthly"),
  method:      text("method").notNull().default("pending"),
  reference:   text("reference"),
  status:      text("status").notNull().default("pending"),
  periodStart: integer("periodStart", { mode: "timestamp" }),
  periodEnd:   integer("periodEnd",   { mode: "timestamp" }),
  paidAt:      integer("paidAt",      { mode: "timestamp" }),
  createdAt:   integer("createdAt",   { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── Notifications ───────────────────────────────────────────────────────────

export const notifications = sqliteTable("notification", {
  id:        text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull(),
  userId:    text("userId"),
  type:      text("type").notNull().default("info"),
  title:     text("title").notNull(),
  body:      text("body"),
  link:      text("link"),
  isRead:    integer("isRead", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("notif_company_idx").on(t.companyId),
}))

// ─── Tasks ────────────────────────────────────────────────────────────────────

export const tasks = sqliteTable("task", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:   text("companyId").notNull(),
  userId:      text("userId"),
  title:       text("title").notNull(),
  description: text("description"),
  status:      text("status").notNull().default("pending"),
  priority:    text("priority").notNull().default("normal"),
  dueDate:     integer("dueDate", { mode: "timestamp" }),
  createdAt:   integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:   integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

// ─── E-commerce / Store ───────────────────────────────────────────────────────

export const ecCategories = sqliteTable("ec_category", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:   text("companyId").notNull(),
  name:        text("name").notNull(),
  slug:        text("slug").notNull(),
  description: text("description"),
  icon:        text("icon").notNull().default("Package"),
  color:       text("color").notNull().default("#0971FE"),
  parentId:    text("parentId"),
  sortOrder:   integer("sortOrder").notNull().default(0),
  isActive:    integer("isActive", { mode: "boolean" }).notNull().default(true),
  createdAt:   integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

export const ecProducts = sqliteTable("ec_product", {
  id:           text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:    text("companyId").notNull(),
  categoryId:   text("categoryId"),
  type:         text("type").notNull().default("product"),
  productType:  text("productType").notNull().default("spare_part"),
  name:         text("name").notNull(),
  slug:         text("slug").notNull(),
  description:  text("description"),
  shortDesc:    text("shortDesc"),
  sku:          text("sku"),
  brand:        text("brand"),
  price:        real("price").notNull().default(0),
  comparePrice: real("comparePrice"),
  cost:         real("cost"),
  stock:        integer("stock"),
  minStock:     integer("minStock").notNull().default(0),
  unit:         text("unit").notNull().default("piece"),
  weight:       real("weight"),
  images:       text("images").notNull().default("[]"),
  thumbnail:    text("thumbnail"),
  status:       text("status").notNull().default("draft"),
  isFeatured:   integer("isFeatured", { mode: "boolean" }).notNull().default(false),
  tags:         text("tags").notNull().default("[]"),
  meta:         text("meta").notNull().default("{}"),
  totalSold:    integer("totalSold").notNull().default(0),
  totalRevenue: real("totalRevenue").notNull().default(0),
  createdAt:    integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:    integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

export const ecOrders = sqliteTable("ec_order", {
  id:              text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:       text("companyId").notNull(),
  orderNumber:     text("orderNumber").notNull(),
  customerId:      text("customerId"),
  customerName:    text("customerName").notNull(),
  customerEmail:   text("customerEmail"),
  customerPhone:   text("customerPhone"),
  status:          text("status").notNull().default("pending"),
  paymentStatus:   text("paymentStatus").notNull().default("unpaid"),
  paymentMethod:   text("paymentMethod"),
  subtotal:        real("subtotal").notNull().default(0),
  discountAmount:  real("discountAmount").notNull().default(0),
  taxAmount:       real("taxAmount").notNull().default(0),
  shippingAmount:  real("shippingAmount").notNull().default(0),
  total:           real("total").notNull().default(0),
  shippingAddress: text("shippingAddress"),
  notes:           text("notes"),
  source:          text("source").notNull().default("manual"),
  createdAt:       integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:       integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
})

export const ecOrderItems = sqliteTable("ec_order_item", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orderId:     text("orderId").notNull(),
  productId:   text("productId"),
  productName: text("productName").notNull(),
  productSku:  text("productSku"),
  price:       real("price").notNull(),
  quantity:    integer("quantity").notNull().default(1),
  total:       real("total").notNull(),
})

// ─── ANGA PartsOS (aviation parts module) ─────────────────────────────────────
// See docs/prd/ANGA-PartsOS-PRD.md, docs/adr/0001-anga-tenancy-and-money.md.
// Phase 0: Platform audit hook + Catalogue (M1) only.

export const angaAuditEvents = sqliteTable("anga_audit_event", {
  id:           text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:    text("companyId").notNull(),
  actorUserId:  text("actorUserId"),
  entityType:   text("entityType").notNull(),
  entityId:     text("entityId").notNull(),
  action:       text("action").notNull(),
  before:       text("before"),
  after:        text("after"),
  reason:       text("reason"),
  createdAt:    integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx:   index("anga_audit_company_idx").on(t.companyId),
  entityIdx: index("anga_audit_entity_idx").on(t.entityType, t.entityId),
}))

export const angaParts = sqliteTable("anga_part", {
  id:                     text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:              text("companyId").notNull(),
  pn:                     text("pn").notNull(),
  pnNormalized:           text("pnNormalized").notNull(),
  description:            text("description"),
  manufacturer:           text("manufacturer"),
  cageCode:               text("cageCode"),
  ataChapter:             text("ataChapter"),
  uom:                    text("uom").notNull().default("EA"),
  serialised:             integer("serialised",             { mode: "boolean" }).notNull().default(false),
  rotable:                integer("rotable",                { mode: "boolean" }).notNull().default(false),
  shelfLifeControlled:    integer("shelfLifeControlled",    { mode: "boolean" }).notNull().default(false),
  hazmatClass:            text("hazmatClass"),
  exportControlled:       integer("exportControlled",       { mode: "boolean" }).notNull().default(false),
  prohibited:             integer("prohibited",             { mode: "boolean" }).notNull().default(false),
  hsCode:                 text("hsCode"),
  dutySuspensionEligible: integer("dutySuspensionEligible", { mode: "boolean" }).notNull().default(false),
  certificateRequired:    integer("certificateRequired",    { mode: "boolean" }).notNull().default(false),
  leadTimeDays:           integer("leadTimeDays"),
  createdAt:              integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:              integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq:      uniqueIndex("anga_part_company_pn").on(t.companyId, t.pn),
  searchIdx: index("anga_part_normalized_idx").on(t.companyId, t.pnNormalized),
}))

export const angaPartAlternates = sqliteTable("anga_part_alternate", {
  id:              text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:       text("companyId").notNull(),
  partId:          text("partId").notNull(),
  alternatePartId: text("alternatePartId").notNull(),
  relation:        text("relation").notNull().default("alternate_two_way"),
  createdAt:       integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  partIdx: index("anga_alt_part_idx").on(t.partId),
}))

// ─── ANGA Parties (M4: customers/fleet, suppliers/AVL) ────────────────────────

export const angaCustomers = sqliteTable("anga_customer", {
  id:                       text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:                text("companyId").notNull(),
  name:                     text("name").notNull(),
  email:                    text("email"),
  phone:                    text("phone"),
  address:                  text("address"),
  currency:                 text("currency").notNull().default("USD"),
  creditLimitMinor:         integer("creditLimitMinor"),
  paymentTermsDays:         integer("paymentTermsDays"),
  taxId:                    text("taxId"),
  escalationContactName:    text("escalationContactName"),
  escalationContactPhone:   text("escalationContactPhone"),
  escalationContactEmail:   text("escalationContactEmail"),
  notes:                    text("notes"),
  createdAt:                integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:                integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("anga_customer_company_idx").on(t.companyId),
}))

export const angaAircraft = sqliteTable("anga_aircraft", {
  id:           text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:    text("companyId").notNull(),
  customerId:   text("customerId").notNull(),
  registration: text("registration").notNull(),
  aircraftType: text("aircraftType"),
  msn:          text("msn"),
  base:         text("base"),
  createdAt:    integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:    integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq:          uniqueIndex("anga_aircraft_company_reg").on(t.companyId, t.registration),
  customerIdx:   index("anga_aircraft_customer_idx").on(t.customerId),
}))

export const angaSuppliers = sqliteTable("anga_supplier", {
  id:              text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:       text("companyId").notNull(),
  name:            text("name").notNull(),
  contactEmail:    text("contactEmail"),
  contactPhone:    text("contactPhone"),
  approvalStatus:  text("approvalStatus").notNull().default("pending"),
  approvalScope:   text("approvalScope"),
  approvalExpiry:  integer("approvalExpiry", { mode: "timestamp" }),
  notes:           text("notes"),
  createdAt:       integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:       integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("anga_supplier_company_idx").on(t.companyId),
}))

export const angaSupplierCertifications = sqliteTable("anga_supplier_certification", {
  id:         text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:  text("companyId").notNull(),
  supplierId: text("supplierId").notNull(),
  type:       text("type").notNull(),
  reference:  text("reference"),
  expiry:     integer("expiry", { mode: "timestamp" }),
  createdAt:  integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  supplierIdx: index("anga_supplier_cert_supplier_idx").on(t.supplierId),
}))

// ─── ANGA RFQ intake (M5.1–M5.3) ───────────────────────────────────────────────

export const angaRfqs = sqliteTable("anga_rfq", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:   text("companyId").notNull(),
  number:      text("number").notNull(),
  customerId:  text("customerId"),
  source:      text("source").notNull().default("phone"),
  status:      text("status").notNull().default("new"),
  aircraftReg: text("aircraftReg"),
  requiredBy:  integer("requiredBy", { mode: "timestamp" }),
  aogFlag:     integer("aogFlag", { mode: "boolean" }).notNull().default(false),
  notes:       text("notes"),
  createdAt:   integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:   integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq:    uniqueIndex("anga_rfq_company_num").on(t.companyId, t.number),
  compIdx: index("anga_rfq_company_idx").on(t.companyId),
}))

export const angaRfqItems = sqliteTable("anga_rfq_item", {
  id:                  text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:           text("companyId").notNull(),
  rfqId:               text("rfqId").notNull(),
  partId:              text("partId"),
  pnFreeText:          text("pnFreeText"),
  quantity:            integer("quantity").notNull().default(1),
  conditionAcceptable: text("conditionAcceptable"),
  createdAt:           integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  rfqIdx: index("anga_rfq_item_rfq_idx").on(t.rfqId),
}))

// ─── ANGA Quote engine (M5.4–M5.6) ─────────────────────────────────────────────
// Money here is INTEGER MINOR UNITS per docs/adr/0001-anga-tenancy-and-money.md
// decision 3 — the first ANGA table to actually carry money.

export const angaQuotes = sqliteTable("anga_quote", {
  id:                 text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:          text("companyId").notNull(),
  number:             text("number").notNull(),
  rfqId:              text("rfqId"),
  customerId:         text("customerId"),
  version:            integer("version").notNull().default(1),
  previousVersionId:  text("previousVersionId"),
  status:             text("status").notNull().default("draft"),
  currency:           text("currency").notNull().default("USD"),
  fxRate:             real("fxRate"),
  fxBufferPercent:    real("fxBufferPercent").notNull().default(0),
  validUntil:         integer("validUntil", { mode: "timestamp" }),
  subtotalMinor:      integer("subtotalMinor").notNull().default(0),
  marginTotalMinor:   integer("marginTotalMinor").notNull().default(0),
  totalMinor:         integer("totalMinor").notNull().default(0),
  notes:              text("notes"),
  createdAt:          integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:          integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq:    uniqueIndex("anga_quote_company_num").on(t.companyId, t.number),
  compIdx: index("anga_quote_company_idx").on(t.companyId),
}))

export const angaQuoteItems = sqliteTable("anga_quote_item", {
  id:                 text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:          text("companyId").notNull(),
  quoteId:            text("quoteId").notNull(),
  partId:             text("partId"),
  pnFreeText:         text("pnFreeText"),
  description:        text("description"),
  quantity:           integer("quantity").notNull().default(1),
  partCostMinor:      integer("partCostMinor").notNull().default(0),
  freightMinor:       integer("freightMinor").notNull().default(0),
  dutyVatMinor:       integer("dutyVatMinor").notNull().default(0),
  clearanceFeeMinor:  integer("clearanceFeeMinor").notNull().default(0),
  handlingMinor:      integer("handlingMinor").notNull().default(0),
  marginPercent:      real("marginPercent").notNull().default(0),
  lineCostMinor:      integer("lineCostMinor").notNull().default(0),
  marginMinor:        integer("marginMinor").notNull().default(0),
  sellPriceMinor:     integer("sellPriceMinor").notNull().default(0),
  createdAt:          integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  quoteIdx: index("anga_quote_item_quote_idx").on(t.quoteId),
}))

// ─── ANGA AOG case & SLA engine (M9) ───────────────────────────────────────────

export const angaAogCases = sqliteTable("anga_aog_case", {
  id:                 text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:          text("companyId").notNull(),
  rfqId:              text("rfqId"),
  customerId:         text("customerId"),
  aircraftReg:        text("aircraftReg"),
  aircraftType:       text("aircraftType"),
  operator:           text("operator"),
  station:            text("station"),
  pnRequired:         text("pnRequired"),
  criticality:        text("criticality").notNull().default("high"),
  assignedOfficerId:  text("assignedOfficerId"),
  currentMilestone:   text("currentMilestone").notNull().default("REQUEST_RECEIVED"),
  openedAt:           integer("openedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  targetResolutionAt: integer("targetResolutionAt", { mode: "timestamp" }),
  notes:              text("notes"),
  createdAt:          integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:          integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("anga_aog_case_company_idx").on(t.companyId),
}))

export const angaAogMilestoneEvents = sqliteTable("anga_aog_milestone_event", {
  id:         text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:  text("companyId").notNull(),
  caseId:     text("caseId").notNull(),
  milestone:  text("milestone").notNull(),
  reachedAt:  integer("reachedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  createdAt:  integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  caseIdx: index("anga_aog_milestone_case_idx").on(t.caseId),
}))

export const angaAogPauseEvents = sqliteTable("anga_aog_pause_event", {
  id:         text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:  text("companyId").notNull(),
  caseId:     text("caseId").notNull(),
  reason:     text("reason").notNull(),
  pausedAt:   integer("pausedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  resumedAt:  integer("resumedAt", { mode: "timestamp" }),
  createdAt:  integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  caseIdx: index("anga_aog_pause_case_idx").on(t.caseId),
}))

// ─── ANGA Inventory core (M2.1–M2.3) — the four-axis stock status model ───────

export const angaLocations = sqliteTable("anga_location", {
  id:          text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:   text("companyId").notNull(),
  warehouse:   text("warehouse").notNull().default("Main"),
  zone:        text("zone"),
  rack:        text("rack"),
  shelf:       text("shelf"),
  bin:         text("bin"),
  customsZone: text("customsZone").notNull().default("DUTY_PAID"),
  isActive:    integer("isActive", { mode: "boolean" }).notNull().default(true),
  createdAt:   integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:   integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  uniq: uniqueIndex("anga_location_company_addr").on(t.companyId, t.warehouse, t.zone, t.rack, t.shelf, t.bin),
}))

export const angaGoodsReceipts = sqliteTable("anga_goods_receipt", {
  id:                text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:         text("companyId").notNull(),
  supplierId:        text("supplierId"),
  poReference:       text("poReference"),
  receivedAt:        integer("receivedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  receivedByUserId:  text("receivedByUserId"),
  notes:             text("notes"),
  createdAt:         integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:         integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("anga_goods_receipt_company_idx").on(t.companyId),
}))

export const angaGoodsReceiptLines = sqliteTable("anga_goods_receipt_line", {
  id:                 text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:          text("companyId").notNull(),
  receiptId:          text("receiptId").notNull(),
  stockUnitId:        text("stockUnitId").notNull(),
  inspectionOutcome:  text("inspectionOutcome").notNull().default("pending"),
  inspectedByUserId:  text("inspectedByUserId"),
  inspectedAt:        integer("inspectedAt", { mode: "timestamp" }),
  inspectionNotes:    text("inspectionNotes"),
  putawayLocationId:  text("putawayLocationId"),
  putawayAt:          integer("putawayAt", { mode: "timestamp" }),
  createdAt:          integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:          integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  receiptIdx: index("anga_goods_receipt_line_receipt_idx").on(t.receiptId),
}))

export const angaStockUnits = sqliteTable("anga_stock_unit", {
  id:                 text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:          text("companyId").notNull(),
  partId:             text("partId").notNull(),
  serial:             text("serial"),
  lotNumber:          text("lotNumber"),
  quantity:           integer("quantity").notNull().default(1),
  shelfLifeExpiry:    integer("shelfLifeExpiry", { mode: "timestamp" }),
  locationId:         text("locationId"),
  condition:          text("condition").notNull().default("NE"),
  ownership:          text("ownership").notNull().default("OWNED"),
  customsStatus:      text("customsStatus").notNull().default("DUTY_PAID"),
  availability:       text("availability").notNull().default("QUARANTINE"),
  tsnHours:           real("tsnHours"),
  csnCycles:          integer("csnCycles"),
  tsoHours:           real("tsoHours"),
  csoCycles:          integer("csoCycles"),
  lastShopVisitAt:    integer("lastShopVisitAt", { mode: "timestamp" }),
  warrantyExpiresAt:  integer("warrantyExpiresAt", { mode: "timestamp" }),
  notes:              text("notes"),
  createdAt:          integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:          integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("anga_stock_unit_company_idx").on(t.companyId),
  uniq:    uniqueIndex("anga_stock_unit_company_part_serial").on(t.companyId, t.partId, t.serial),
}))

// ─── ANGA Certificate & traceability vault (M3) ────────────────────────────────

export const angaCertificates = sqliteTable("anga_certificate", {
  id:                     text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:              text("companyId").notNull(),
  stockUnitId:            text("stockUnitId").notNull(),
  type:                   text("type").notNull(),
  issuingAuthority:       text("issuingAuthority"),
  issuingOrgApprovalRef:  text("issuingOrgApprovalRef"),
  formNumber:             text("formNumber"),
  issueDate:              integer("issueDate", { mode: "timestamp" }),
  tagDate:                integer("tagDate", { mode: "timestamp" }),
  expiryDate:             integer("expiryDate", { mode: "timestamp" }),
  documentUrl:            text("documentUrl"),
  createdAt:              integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:              integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  unitIdx: index("anga_certificate_unit_idx").on(t.stockUnitId),
}))

export const angaTraceChainLinks = sqliteTable("anga_trace_chain_link", {
  id:           text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:    text("companyId").notNull(),
  stockUnitId:  text("stockUnitId").notNull(),
  sequence:     integer("sequence").notNull().default(0),
  fromParty:    text("fromParty"),
  toParty:      text("toParty"),
  hopType:      text("hopType"),
  occurredAt:   integer("occurredAt", { mode: "timestamp" }),
  documentUrl:  text("documentUrl"),
  notes:        text("notes"),
  createdAt:    integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  unitIdx: index("anga_trace_chain_unit_idx").on(t.stockUnitId),
}))

// ─── ANGA Rental / exchange / loan engine (M7) — Phase 3 ───────────────────────

export const angaRateCards = sqliteTable("anga_rate_card", {
  id:                     text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:              text("companyId").notNull(),
  name:                   text("name").notNull(),
  partId:                 text("partId"),
  partClass:              text("partClass"),
  currency:               text("currency").notNull().default("USD"),
  dailyRateMinor:         integer("dailyRateMinor").notNull().default(0),
  weeklyRateMinor:        integer("weeklyRateMinor"),
  monthlyRateMinor:       integer("monthlyRateMinor"),
  minRentalDays:          integer("minRentalDays").notNull().default(1),
  minChargeMinor:         integer("minChargeMinor").notNull().default(0),
  tier7DiscountPercent:   real("tier7DiscountPercent").notNull().default(0),
  tier30DiscountPercent:  real("tier30DiscountPercent").notNull().default(0),
  tier90DiscountPercent:  real("tier90DiscountPercent").notNull().default(0),
  isActive:               integer("isActive", { mode: "boolean" }).notNull().default(true),
  createdAt:              integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:              integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  compIdx: index("anga_rate_card_company_idx").on(t.companyId),
}))

export const angaRateCardCharges = sqliteTable("anga_rate_card_charge", {
  id:            text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:     text("companyId").notNull(),
  rateCardId:    text("rateCardId").notNull(),
  componentType: text("componentType").notNull(),
  amountMinor:   integer("amountMinor").notNull().default(0),
  isPerDay:      integer("isPerDay", { mode: "boolean" }).notNull().default(false),
  createdAt:     integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  cardIdx: index("anga_rate_card_charge_card_idx").on(t.rateCardId),
}))

export const angaHireReservations = sqliteTable("anga_hire_reservation", {
  id:             text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId:      text("companyId").notNull(),
  stockUnitId:    text("stockUnitId").notNull(),
  customerId:     text("customerId"),
  status:         text("status").notNull().default("held"),
  startDate:      integer("startDate", { mode: "timestamp" }).notNull(),
  endDate:        integer("endDate", { mode: "timestamp" }).notNull(),
  holdExpiresAt:  integer("holdExpiresAt", { mode: "timestamp" }),
  notes:          text("notes"),
  createdAt:      integer("createdAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt:      integer("updatedAt", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
}, (t) => ({
  unitIdx: index("anga_hire_reservation_unit_idx").on(t.stockUnitId),
  compIdx: index("anga_hire_reservation_company_idx").on(t.companyId),
}))
