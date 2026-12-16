// Average cost per unit of the stock still on hand for a pooled inventory item.
//
// Sales remove their cost basis from totalCost and add their weight to
// soldWeight, but leave totalWeight alone. So the weight that totalCost still
// pays for is totalWeight − soldWeight (this includes weight out on memo, which
// is still ours). Dividing by totalWeight instead would understate the cost of
// every sale after the first one and overstate its profit.
export function avgCostPerUnit(item: { totalCost: number; totalWeight: number; soldWeight: number }): number {
  const onHand = item.totalWeight - item.soldWeight
  return onHand > 0 ? item.totalCost / onHand : 0
}

// The per-gram cost on a jewelry piece and the per-carat cost on a diamond are
// just "total cost ÷ weight on hand" written down. Call this after anything
// changes an item's cost or weight so the written-down figure stays true.
type CostDb = Pick<import("@/generated/prisma/client").Prisma.TransactionClient, "inventoryItem" | "jewelryDetails" | "diamondDetails">

export async function syncUnitCost(db: CostDb, inventoryItemId: string): Promise<void> {
  const item = await db.inventoryItem.findUnique({
    where: { id: inventoryItemId },
    select: { totalCost: true, totalWeight: true, soldWeight: true },
  })
  if (!item) return
  const onHand = item.totalWeight - item.soldWeight
  // Nothing on hand (e.g. sold): keep the figure it was sold at
  if (!(onHand > 0.0005)) return
  const perUnit = Math.round((item.totalCost / onHand) * 10000) / 10000
  await db.jewelryDetails.updateMany({ where: { inventoryItemId }, data: { costPerGram: perUnit } })
  await db.diamondDetails.updateMany({ where: { inventoryItemId }, data: { costPerCarat: perUnit } })
}
