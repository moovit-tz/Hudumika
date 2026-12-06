CREATE TABLE `account` (
	`userId` text NOT NULL,
	`type` text NOT NULL,
	`provider` text NOT NULL,
	`providerAccountId` text NOT NULL,
	`refresh_token` text,
	`access_token` text,
	`expires_at` integer,
	`token_type` text,
	`scope` text,
	`id_token` text,
	`session_state` text,
	PRIMARY KEY(`provider`, `providerAccountId`)
);
--> statement-breakpoint
CREATE TABLE `anga_audit_event` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`actorUserId` text,
	`entityType` text NOT NULL,
	`entityId` text NOT NULL,
	`action` text NOT NULL,
	`before` text,
	`after` text,
	`reason` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `anga_audit_company_idx` ON `anga_audit_event` (`companyId`);--> statement-breakpoint
CREATE INDEX `anga_audit_entity_idx` ON `anga_audit_event` (`entityType`,`entityId`);--> statement-breakpoint
CREATE TABLE `anga_part_alternate` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`partId` text NOT NULL,
	`alternatePartId` text NOT NULL,
	`relation` text DEFAULT 'alternate_two_way' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `anga_alt_part_idx` ON `anga_part_alternate` (`partId`);--> statement-breakpoint
CREATE TABLE `anga_part` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`pn` text NOT NULL,
	`pnNormalized` text NOT NULL,
	`description` text,
	`manufacturer` text,
	`cageCode` text,
	`ataChapter` text,
	`uom` text DEFAULT 'EA' NOT NULL,
	`serialised` integer DEFAULT false NOT NULL,
	`rotable` integer DEFAULT false NOT NULL,
	`shelfLifeControlled` integer DEFAULT false NOT NULL,
	`hazmatClass` text,
	`exportControlled` integer DEFAULT false NOT NULL,
	`prohibited` integer DEFAULT false NOT NULL,
	`hsCode` text,
	`dutySuspensionEligible` integer DEFAULT false NOT NULL,
	`leadTimeDays` integer,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `anga_part_company_pn` ON `anga_part` (`companyId`,`pn`);--> statement-breakpoint
CREATE INDEX `anga_part_normalized_idx` ON `anga_part` (`companyId`,`pnNormalized`);--> statement-breakpoint
CREATE TABLE `company` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`email` text,
	`phone` text,
	`website` text,
	`address` text,
	`city` text,
	`state` text,
	`zip` text,
	`country` text DEFAULT 'Kenya' NOT NULL,
	`logo` text,
	`currency` text DEFAULT 'TZS' NOT NULL,
	`taxRate` real DEFAULT 16 NOT NULL,
	`planId` text,
	`planExpiry` integer,
	`meta` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `company_slug_unique` ON `company` (`slug`);--> statement-breakpoint
CREATE TABLE `customer` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`phone` text,
	`address` text,
	`notes` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ec_category` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`icon` text DEFAULT 'Package' NOT NULL,
	`color` text DEFAULT '#0971FE' NOT NULL,
	`parentId` text,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`isActive` integer DEFAULT true NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ec_order_item` (
	`id` text PRIMARY KEY NOT NULL,
	`orderId` text NOT NULL,
	`productId` text,
	`productName` text NOT NULL,
	`productSku` text,
	`price` real NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`total` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ec_order` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`orderNumber` text NOT NULL,
	`customerId` text,
	`customerName` text NOT NULL,
	`customerEmail` text,
	`customerPhone` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`paymentStatus` text DEFAULT 'unpaid' NOT NULL,
	`paymentMethod` text,
	`subtotal` real DEFAULT 0 NOT NULL,
	`discountAmount` real DEFAULT 0 NOT NULL,
	`taxAmount` real DEFAULT 0 NOT NULL,
	`shippingAmount` real DEFAULT 0 NOT NULL,
	`total` real DEFAULT 0 NOT NULL,
	`shippingAddress` text,
	`notes` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ec_product` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`categoryId` text,
	`type` text DEFAULT 'product' NOT NULL,
	`productType` text DEFAULT 'spare_part' NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`shortDesc` text,
	`sku` text,
	`brand` text,
	`price` real DEFAULT 0 NOT NULL,
	`comparePrice` real,
	`cost` real,
	`stock` integer,
	`minStock` integer DEFAULT 0 NOT NULL,
	`unit` text DEFAULT 'piece' NOT NULL,
	`weight` real,
	`images` text DEFAULT '[]' NOT NULL,
	`thumbnail` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`isFeatured` integer DEFAULT false NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`meta` text DEFAULT '{}' NOT NULL,
	`totalSold` integer DEFAULT 0 NOT NULL,
	`totalRevenue` real DEFAULT 0 NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `insurance_claim` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`claimNo` text NOT NULL,
	`policyId` text,
	`vehicleId` text,
	`customerId` text,
	`jobCardId` text,
	`incidentDate` integer,
	`incidentType` text DEFAULT 'accident' NOT NULL,
	`description` text,
	`estimatedCost` real,
	`approvedAmount` real,
	`status` text DEFAULT 'lodged' NOT NULL,
	`inspectedAt` integer,
	`settledAt` integer,
	`adjustorName` text,
	`notes` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `insurance_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`vehicleId` text,
	`customerId` text,
	`policyNo` text NOT NULL,
	`insurer` text NOT NULL,
	`coverType` text DEFAULT 'comprehensive' NOT NULL,
	`sumInsured` real,
	`premium` real,
	`startDate` integer,
	`expiryDate` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`addons` text DEFAULT '[]',
	`notes` text,
	`meta` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invoice_item` (
	`id` text PRIMARY KEY NOT NULL,
	`invoiceId` text NOT NULL,
	`description` text NOT NULL,
	`quantity` real DEFAULT 1 NOT NULL,
	`unitPrice` real NOT NULL,
	`total` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invoice` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`companyId` text NOT NULL,
	`jobCardId` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`subtotal` real DEFAULT 0 NOT NULL,
	`taxAmount` real DEFAULT 0 NOT NULL,
	`total` real DEFAULT 0 NOT NULL,
	`dueDate` integer,
	`paidAt` integer,
	`notes` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_company_num` ON `invoice` (`companyId`,`number`);--> statement-breakpoint
CREATE TABLE `job_card` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`companyId` text NOT NULL,
	`vehicleId` text NOT NULL,
	`customerId` text,
	`assignedToId` text,
	`locationId` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`description` text,
	`diagnosis` text,
	`mileageIn` integer,
	`mileageOut` integer,
	`estimatedCost` real,
	`insuranceCompany` text,
	`insurancePolicyNo` text,
	`insuranceCover` text,
	`insuranceExpiry` integer,
	`checkinItems` text,
	`scratchMap` text,
	`fuelLevel` integer DEFAULT 50,
	`inspection` text,
	`checkinAt` integer DEFAULT (unixepoch()) NOT NULL,
	`checkoutAt` integer,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobcard_company_num` ON `job_card` (`companyId`,`number`);--> statement-breakpoint
CREATE TABLE `job_item` (
	`id` text PRIMARY KEY NOT NULL,
	`jobCardId` text NOT NULL,
	`type` text DEFAULT 'labour' NOT NULL,
	`description` text NOT NULL,
	`quantity` real DEFAULT 1 NOT NULL,
	`unitPrice` real NOT NULL,
	`partId` text
);
--> statement-breakpoint
CREATE TABLE `location` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`phone` text,
	`isDefault` integer DEFAULT false NOT NULL,
	`isActive` integer DEFAULT true NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `location_company_idx` ON `location` (`companyId`);--> statement-breakpoint
CREATE TABLE `notification` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`userId` text,
	`type` text DEFAULT 'info' NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`link` text,
	`isRead` integer DEFAULT false NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `notif_company_idx` ON `notification` (`companyId`);--> statement-breakpoint
CREATE TABLE `part` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`sku` text,
	`name` text NOT NULL,
	`description` text,
	`category` text,
	`brand` text,
	`quantity` integer DEFAULT 0 NOT NULL,
	`minStock` integer DEFAULT 5 NOT NULL,
	`buyPrice` real DEFAULT 0 NOT NULL,
	`sellPrice` real DEFAULT 0 NOT NULL,
	`unit` text DEFAULT 'piece' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `payment` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`invoiceId` text,
	`amount` real NOT NULL,
	`method` text DEFAULT 'cash' NOT NULL,
	`reference` text,
	`note` text,
	`paidAt` integer DEFAULT (unixepoch()) NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `plan` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`price` real DEFAULT 0 NOT NULL,
	`annualPrice` real,
	`cycle` text DEFAULT 'monthly' NOT NULL,
	`maxUsers` integer DEFAULT 3 NOT NULL,
	`maxVehicles` integer DEFAULT 50 NOT NULL,
	`features` text DEFAULT '[]' NOT NULL,
	`includeMarketplace` integer DEFAULT false NOT NULL,
	`includeInsurance` integer DEFAULT false NOT NULL,
	`includeFinance` integer DEFAULT false NOT NULL,
	`includeAnga` integer DEFAULT false NOT NULL,
	`sortOrder` integer DEFAULT 0 NOT NULL,
	`isActive` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `quote_item` (
	`id` text PRIMARY KEY NOT NULL,
	`quoteId` text NOT NULL,
	`description` text NOT NULL,
	`quantity` real DEFAULT 1 NOT NULL,
	`unitPrice` real NOT NULL,
	`total` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `quote` (
	`id` text PRIMARY KEY NOT NULL,
	`number` text NOT NULL,
	`companyId` text NOT NULL,
	`jobCardId` text,
	`customerId` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`subtotal` real DEFAULT 0 NOT NULL,
	`taxAmount` real DEFAULT 0 NOT NULL,
	`total` real DEFAULT 0 NOT NULL,
	`validUntil` integer,
	`notes` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quote_company_num` ON `quote` (`companyId`,`number`);--> statement-breakpoint
CREATE TABLE `session` (
	`sessionToken` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `subscription_payment` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`planId` text,
	`planName` text NOT NULL,
	`amount` real NOT NULL,
	`cycle` text DEFAULT 'monthly' NOT NULL,
	`method` text DEFAULT 'pending' NOT NULL,
	`reference` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`periodStart` integer,
	`periodEnd` integer,
	`paidAt` integer,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `supplier_listing` (
	`id` text PRIMARY KEY NOT NULL,
	`supplierId` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`sku` text,
	`brand` text,
	`category` text,
	`price` real NOT NULL,
	`stock` integer DEFAULT 0 NOT NULL,
	`images` text DEFAULT '[]' NOT NULL,
	`isActive` integer DEFAULT true NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `supplier` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`password` text NOT NULL,
	`phone` text,
	`address` text,
	`city` text,
	`country` text DEFAULT 'Kenya' NOT NULL,
	`logo` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `supplier_email_unique` ON `supplier` (`email`);--> statement-breakpoint
CREATE TABLE `task` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`userId` text,
	`title` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`dueDate` integer,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`email` text NOT NULL,
	`emailVerified` integer,
	`image` text,
	`password` text,
	`role` text DEFAULT 'mechanic' NOT NULL,
	`companyId` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `vehicle` (
	`id` text PRIMARY KEY NOT NULL,
	`companyId` text NOT NULL,
	`customerId` text,
	`plate` text NOT NULL,
	`make` text NOT NULL,
	`model` text NOT NULL,
	`year` integer,
	`color` text,
	`vin` text,
	`engineSize` text,
	`fuelType` text DEFAULT 'Petrol' NOT NULL,
	`mileage` integer,
	`notes` text,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vehicle_company_plate` ON `vehicle` (`companyId`,`plate`);--> statement-breakpoint
CREATE TABLE `verificationToken` (
	`identifier` text NOT NULL,
	`token` text NOT NULL,
	`expires` integer NOT NULL,
	PRIMARY KEY(`identifier`, `token`)
);
