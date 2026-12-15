import { prisma } from "@/lib/prisma"
import type { Prisma } from "@/generated/prisma/client"

// What is currently out on memo for each inventory item, worked out from the
// memo lines that are still ACTIVE (not returned, not sold). Nothing is stored
// on the item for this, so it can never drift out of step with the memos.

type Db = Pick<Prisma.TransactionClient, "memoItem">

export interface MemoHold { weight: number; quantity: number; lines: number }
const NONE: MemoHold = { weight: 0, quantity: 0, lines: 0 }

export async function memoHolds(inventoryItemIds?: string[], db: Db = prisma): Promise<Map<string, MemoHold>> {
  const rows = await db.memoItem.groupBy({
    by: ["inventoryItemId"],
    where: { status: "ACTIVE", ...(inventoryItemIds && { inventoryItemId: { in: inventoryItemIds } }) },
    _sum: { weight: true, quantity: true },
    _count: { _all: true },
  })
  return new Map(rows.map(r => [r.inventoryItemId, {
    weight: r._sum.weight ?? 0, quantity: r._sum.quantity ?? 0, lines: r._count._all,
  }]))
}

// "Out on memo" = something of it is on an active memo and nothing is left
// here to sell. Part out → still on stock (the amounts out are shown beside it).
export function withMemoHold<T extends { id: string; totalWeight: number; soldWeight: number; availableWeight: number; quantity: number }>(
  item: T, holds: Map<string, MemoHold>
) {
  const h = holds.get(item.id) ?? NONE
  // Items with weight go by weight; weightless ones (e.g. watches) by pieces
  const hasWeight = item.totalWeight - item.soldWeight > 0.0005
  const nothingLeft = hasWeight
    ? item.availableWeight <= 0.0005
    : item.quantity === 0 || item.quantity - h.quantity <= 0
  return {
    ...item,
    memoWeight: h.weight,
    memoQuantity: h.quantity,
    status: (h.lines > 0 && nothingLeft ? "OUT_ON_MEMO" : "ON_STOCK") as "OUT_ON_MEMO" | "ON_STOCK",
  }
}

/** Pieces of an item that can still go out on a memo (null = the item doesn't track pieces). */
export async function piecesAvailable(db: Db, item: { id: string; quantity: number }): Promise<number | null> {
  if (item.quantity <= 0) return null
  const h = (await memoHolds([item.id], db)).get(item.id) ?? NONE
  return item.quantity - h.quantity
}
