/**
 * The seeded data-product catalogue (Gereji brief §8). Seeding creates
 * proposals only: each still needs rights approval by a second person, a
 * saved commercial definition, passing checks, review and publication.
 * Prices are list prices in USD per 12-month entitlement; a publisher can
 * change them per buyer.
 */
export interface DemoProduct {
  product_key: string; name: string; source: string; audience: string; question: string; methodology: string; limitations: string;
  permitted_use: string; refresh_cadence: string; delivery_formats: string[]; price_usd: number; pricing_note: string;
  definition: { measures: string[]; dimensions: string[]; grain: 'month' | 'quarter' | 'year'; months: number; schedule: 'monthly' | 'weekly' | 'none' };
}

export const DEMO_PRODUCTS: DemoProduct[] = [
  {
    product_key: 'parts-demand-index',
    name: 'Regional spare-parts demand and availability index',
    source: 'parts_demand',
    audience: 'Parts distributors, importers and manufacturers’ regional offices planning stock and allocation.',
    question: 'Which part groups are selling, being returned or going unfilled in each country, and how often are workshops and suppliers out of stock?',
    methodology: 'Monthly cells by country and part group from store order lines (sold, returned, cancelled; value in USD at the month’s rate) and aviation RFQ lines that closed without a sale (recorded unmet demand). Availability is the stock-out share and in-stock supplier listings at the time of each refresh. Only workspaces that opted in contribute.',
    limitations: 'Covers sales made through Gulax’s store and RFQ desk only, not walk-in or off-platform sales. Unmet demand is only what was recorded on RFQs. Availability has no history before the first refresh. Cells below the cohort threshold are suppressed and rare part groups and countries are grouped as "other".',
    permitted_use: 'Internal planning, forecasting and market sizing by the entitled organisation. No resale, no attempt to identify contributing workspaces, no combination with other data to re-identify them.',
    refresh_cadence: 'Monthly',
    delivery_formats: ['dashboard', 'download', 'api'],
    price_usd: 1200,
    pricing_note: 'Per 12 months; summary detail at half price.',
    definition: { measures: ['order_lines', 'sold_qty', 'returned_qty', 'cancelled_qty', 'sales_value_usd', 'median_unit_price_usd', 'unmet_qty', 'stockout_share', 'listings_in_stock'], dimensions: ['country', 'part_group'], grain: 'month', months: 12, schedule: 'monthly' },
  },
  {
    product_key: 'maintenance-benchmark',
    name: 'Maintenance and component-replacement benchmark by machine class',
    source: 'maintenance',
    audience: 'Fleet operators, equipment owners, OEM service networks and warranty teams.',
    question: 'For each machine class, how long do workshop jobs take, how much labour and parts do they use, and how often and at what life are components replaced?',
    methodology: 'Quarterly cells by machine class and country from completed job cards (median turnaround, average recorded labour hours, median parts cost per job in USD) and component removals (count, median hours since new at removal). Machine class comes from the asset register; jobs on unregistered vehicles appear as "road_vehicle_unclassified" and unknown classes stay visible.',
    limitations: 'Reflects workshops that run their jobs in Gulax and opted in. Labour hours are as recorded by the workshop. Parts cost is the workshop’s cost, not the customer price. Component life is only reported where the workshop recorded hours since new.',
    permitted_use: 'Benchmarking, maintenance planning and warranty analysis by the entitled organisation. No resale, no re-identification of workshops or asset owners.',
    refresh_cadence: 'Monthly',
    delivery_formats: ['dashboard', 'download', 'api'],
    price_usd: 1500,
    pricing_note: 'Per 12 months.',
    definition: { measures: ['jobs_completed', 'median_turnaround_hours', 'avg_labour_hours', 'median_parts_cost_usd', 'components_replaced', 'median_component_hours_at_removal'], dimensions: ['machine_class', 'country'], grain: 'quarter', months: 12, schedule: 'monthly' },
  },
  {
    product_key: 'rental-benchmark',
    name: 'Rental utilisation and pricing benchmark',
    source: 'rental',
    audience: 'Equipment and vehicle rental operators, lessors and investors in rental fleets.',
    question: 'How heavily is each machine class rented, and how do advertised rates compare with agreed rates and with what is actually charged per hire day?',
    methodology: 'Monthly cells by machine class, country and rate basis. Utilisation is days on hire ÷ days rate-carded assets were held. Advertised rate is the active rate card; agreed rate is the contract rate; realised charge is the settled charge ÷ days on hire. All prices in USD; rates are never converted between bases (day, elapsed hour, meter hour).',
    limitations: 'Only assets with an active rate card in Gulax count as available. Off-platform hires are not seen. Realised charge covers settled contracts only, so recent months are thinner until contracts settle.',
    permitted_use: 'Pricing and fleet planning by the entitled organisation. No resale, no re-identification of rental operators or customers.',
    refresh_cadence: 'Monthly',
    delivery_formats: ['dashboard', 'download', 'api'],
    price_usd: 1500,
    pricing_note: 'Per 12 months.',
    definition: { measures: ['contracts', 'cancelled_contracts', 'hire_days', 'available_days', 'utilisation', 'median_advertised_rate_usd', 'median_agreed_rate_usd', 'median_realised_daily_usd'], dimensions: ['machine_class', 'country', 'basis'], grain: 'month', months: 12, schedule: 'monthly' },
  },
  {
    product_key: 'insurance-portfolio-benchmark',
    name: 'Motor and asset insurance portfolio benchmark (restricted)',
    source: 'insurance_portfolio',
    audience: 'Insurers and reinsurers already participating in the Gulax insurance marketplace.',
    question: 'What premium rates, claim frequencies and settled loss ratios are participating insurers seeing by asset class and cover type?',
    methodology: 'Quarterly cells by asset class, cover type and country from policies issued through the marketplace and claims against them. Rates are total payable ÷ sum insured; loss ratio is insurer-settled claims ÷ premium due, in USD. Contributors are insurers that opted in and hold a recorded contractual right for this source; cells need the higher restricted cohort size.',
    limitations: 'Restricted: published only where enough insurers have granted rights. Recent quarters understate losses because claims settle late. No individual policy, claim or underwriting decision is ever included.',
    permitted_use: 'Portfolio benchmarking by participating insurers only. No pricing collusion: figures are historical aggregates and must not be used to agree prices. No resale; no re-identification.',
    refresh_cadence: 'Quarterly',
    delivery_formats: ['dashboard', 'download'],
    price_usd: 0,
    pricing_note: 'Included for contributing insurers; granted with a reason.',
    definition: { measures: ['policies', 'median_rate_pct', 'claim_frequency', 'loss_ratio'], dimensions: ['asset_class', 'cover_type'], grain: 'quarter', months: 12, schedule: 'monthly' },
  },
];
