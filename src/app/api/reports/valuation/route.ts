import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"

// GET /api/reports/valuation?asOf=2026-03-10
// Reconstructs inventory state as of a given date by replaying transactions
export async function GET(request: Request) {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if ((session.user.role ?? "EMPLOYEE") !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 })

  const { searchParams } = new URL(request.url)
  const asOfParam = searchParams.get("asOf")
  // Dates are stored as UTC midnight (e.g. "2026-03-16" → 2026-03-16T00:00:00.000Z)
  const isPointInTime = !!asOfParam
  const asOf = asOfParam
    ? new Date(asOfParam + "T23:59:59.999Z")
    : new Date(Date.now() + 24 * 60 * 60 * 1000) // future date to include everything for "current"

  // Get all inventory items (even zeroed ones — they may have had stock at that date)
  const items = await prisma.inventoryItem.findMany({
    include: { jewelryDetails: { select: { metal: true } }, watchDetails: { select: { id: true } } },
  })

  // Build category → metalType map from StockCategory
  const stockCategories = await prisma.stockCategory.findMany({ select: { name: true, metalType: true } })
  const catMetalMap = new Map<string, string>()
  for (const sc of stockCategories) catMetalMap.set(sc.name, sc.metalType)

  // Build a map: inventoryItemId → reconstructed state
  type State = {
    id: string; name: string; category: string; subcategory: string; weightUnit: string
    metalType: string; jewelryMetal: string | null; isWatch: boolean
    totalWeight: number; availableWeight: number; totalCost: number
    soldWeight: number; soldValue: number; totalProfit: number; askingPrice: number
  }

  // Replays every recorded transaction up to a cut-off date
  async function replay(asOf: Date, isPointInTime: boolean): Promise<Map<string, State>> {
  const state = new Map<string, State>()

  for (const item of items) {
    state.set(item.id, {
      id: item.id, name: item.name, category: item.category,
      subcategory: item.subcategory, weightUnit: item.weightUnit,
      metalType: catMetalMap.get(item.category) || "OTHER",
      jewelryMetal: item.jewelryDetails?.metal || null,
      isWatch: !!item.watchDetails,
      totalWeight: 0, availableWeight: 0, totalCost: 0,
      soldWeight: 0, soldValue: 0, totalProfit: 0,
      askingPrice: item.askingPrice,
    })
  }

  // 1. Purchases up to asOf
  const purchases = await prisma.purchase.findMany({
    where: { purchaseDate: { lte: asOf }, inventoryItemId: { not: null } },
  })
  for (const p of purchases) {
    const s = state.get(p.inventoryItemId!)
    if (!s) continue
    s.totalWeight += p.weight
    s.availableWeight += p.weight
    s.totalCost += p.pricePaid
  }

  // 2. Mix/transfers up to asOf
  const mixItems = await prisma.mixTransferItem.findMany({
    include: { mixTransfer: { select: { createdAt: true, reversedAt: true } } },
  })
  for (const mi of mixItems) {
    if (mi.mixTransfer.createdAt > asOf) continue
    // A transfer that was undone by that date no longer counts
    if (mi.mixTransfer.reversedAt && mi.mixTransfer.reversedAt <= asOf) continue
    const s = state.get(mi.inventoryItemId)
    if (!s) continue
    if (mi.role === "SOURCE") {
      s.totalWeight -= mi.weight
      s.availableWeight -= mi.weight
      s.totalCost -= mi.totalCost
    } else {
      s.totalWeight += mi.weight
      s.availableWeight += mi.weight
      s.totalCost += mi.totalCost
    }
  }

  // 2b. Admin weight corrections up to asOf (cost is unchanged by these)
  const adjustments = await prisma.inventoryAdjustment.findMany({
    where: { createdAt: { lte: asOf } },
    select: { inventoryItemId: true, weightBefore: true, weightAfter: true, reason: true, totalCost: true },
  })
  for (const a of adjustments) {
    const s = state.get(a.inventoryItemId)
    if (!s) continue
    // An item removed from inventory takes its remaining cost with it
    if (a.reason === "REMOVED") s.totalCost = Math.max(0, s.totalCost - a.totalCost)
    s.totalWeight += a.weightAfter - a.weightBefore
    s.availableWeight += a.weightAfter - a.weightBefore
  }

  // 3. Invoices up to asOf
  const invoiceItems = await prisma.invoiceItem.findMany({
    include: { invoice: { select: { date: true } } },
  })
  for (const ii of invoiceItems) {
    if (ii.invoice.date > asOf) continue
    const s = state.get(ii.inventoryItemId)
    if (!s) continue
    s.soldWeight += ii.weight
    s.soldValue += ii.totalPrice
    s.totalProfit += ii.profit
    s.totalCost -= ii.costBasis
    if (!ii.memoItemId) {
      s.availableWeight -= ii.weight
    }
  }

  // 4. Memos created up to asOf
  // We don't have timestamps for when items were returned/converted, so for point-in-time
  // queries, we treat all memo items created before asOf as on-memo (availableWeight--)
  // unless the memo has no active items left (fully resolved). The invoice section already
  // handles soldWeight for converted items without touching availableWeight.
  const memoItems = await prisma.memoItem.findMany({
    include: { memo: { select: { memoDate: true } } },
  })
  for (const mi of memoItems) {
    if (mi.memo.memoDate > asOf) continue
    const s = state.get(mi.inventoryItemId)
    if (!s) continue
    // Memo creation takes weight out of available
    s.availableWeight -= mi.weight
    // For "current" valuation (no date filter / today), apply actual status
    // RETURNED: weight goes back to available
    // CONVERTED: weight stays out (it was sold via invoice, tracked in soldWeight)
    if (!isPointInTime) {
      if (mi.status === "RETURNED") {
        s.availableWeight += mi.weight
      }
    }
  }

  return state
  }

  // Not everything arrives through a recorded transaction: stock logged with
  // Insert Stock and costs entered or corrected by hand exist only on the item
  // itself. So replay everything to today, compare with what each item really
  // holds, and carry the difference from the day the item was created.
  const state = await replay(asOf, isPointInTime)
  const today = await replay(new Date(Date.now() + 24 * 60 * 60 * 1000), false)
  for (const item of items) {
    const s = state.get(item.id)
    const t = today.get(item.id)
    if (!s || !t) continue
    if (!isPointInTime) {
      // "Now" is simply what the item holds
      s.totalWeight = item.totalWeight; s.availableWeight = item.availableWeight
      s.totalCost = item.totalCost; s.soldWeight = item.soldWeight
      s.soldValue = item.soldValue; s.totalProfit = item.totalProfit
    } else if (item.createdAt <= asOf) {
      s.totalWeight += item.totalWeight - t.totalWeight
      s.availableWeight += item.availableWeight - t.availableWeight
      s.totalCost = Math.max(0, s.totalCost + (item.totalCost - t.totalCost))
    }
  }

  // Filter to items that had stock at that date
  // (items without weight, such as watches, count while they still carry cost)
  const result = Array.from(state.values()).filter(s =>
    (s.totalWeight - s.soldWeight) > 0.0005 || (s.totalWeight <= 0.0005 && s.totalCost > 0.005))

  return NextResponse.json(result)
}
