const CATEGORY_ACCOUNT: Record<string, string> = {
  FREIGHT: '5001',
  CUSTOMS: '5000',
  PORT: '5000',
  TRANSPORT: '5002',
  WAREHOUSE: '5003',
  UTILITIES: '5102',
  PROFESSIONAL: '5100', // Closest expense account in the standard chart.
  INSURANCE: '5000',
  // Goods already counted into stock: the receipt credited 2050, and the bill clears it.
  STOCK: '2050',
  OTHER: '5000',
};

export function accountForBillCategory(category: string | null | undefined): string {
  return CATEGORY_ACCOUNT[String(category ?? '').toUpperCase()] ?? '5000';
}

/** Adds one bill line to the cost per account. Tax that can't be claimed is a cost of sales for stock, never part of the receipt being cleared. */
export function addBillCost(byAccount: Map<string, number>, category: string | null | undefined, net: number, nonRecoverable: number) {
  const add = (code: string, amount: number) => { if (amount) byAccount.set(code, (byAccount.get(code) ?? 0) + amount); };
  const account = accountForBillCategory(category);
  add(account, net);
  add(account === '2050' ? '5010' : account, nonRecoverable);
}
