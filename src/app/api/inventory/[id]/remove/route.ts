import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { REMOVAL_REASONS, REMOVED } from "@/lib/inventory-adjustments"
import { TX_OPTIONS } from "@/lib/doc-numbers"
import { memoHolds } from "@/lib/memo-holds"

// POST /api/inventory/[id]/remove — admin-only: take whatever is left of an
// item out of inventory (lost, stolen, not real, logged twice …). On-hand
// weight, pieces and remaining cost all go to zero, so it drops off the
// inventory list; the item, its history and a logged record of the removal
// (who, when, why, how much weight and cost) are kept.
//
// Body: { reason: code, note?: string }
const round = (n: number) => Math.round(n * 100000) / 100000

class RemoveError extends Error {}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Only an admin can remove an item from inventory" }, { status: 403 })
  }

  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const reason = REMOVAL_REASONS.find(r => r.code === String(body.reason ?? ""))
  const extra = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 900) : ""
  if (!reason) return NextResponse.json({ error: "Choose a reason for removing the item" }, { status: 400 })
  if (reason.code === "OTHER" && !extra) {
    return NextResponse.json({ error: 'Add a note explaining the "Other" reason' }, { status: 400 })
  }
  const note = reason.code === "OTHER" ? extra : extra ? `${reason.label} — ${extra}` : reason.label

  try {
    const result = await prisma.$transaction(async (tx) => {
      const item = await tx.inventoryItem.findUnique({ where: { id } })
      if (!item) throw new RemoveError("Item not found")

      const onHand = round(item.totalWeight - item.soldWeight)
      const onMemo = (await memoHolds([id], tx)).get(id)
      if ((onMemo?.lines ?? 0) > 0 || round(onHand - item.availableWeight) > 0.0005) {
        throw new RemoveError("Part of this item is out on memo. Return or convert the memo first, then remove it.")
      }
      if (onHand <= 0.0005 && item.quantity === 0 && item.totalCost <= 0.005) {
        throw new RemoveError("There is nothing left of this item to remove")
      }

      await tx.inventoryItem.update({
        where: { id },
        data: {
          totalWeight: item.soldWeight, // on hand = total − sold → 0
          availableWeight: 0,
          quantity: 0,
          totalCost: 0,
        },
      })
      return tx.inventoryAdjustment.create({
        data: {
          inventoryItemId: id,
          userId: session.user.id,
          reason: REMOVED,
          note,
          weightBefore: onHand,
          weightAfter: 0,
          quantityBefore: item.quantity,
          quantityAfter: 0,
          totalCost: item.totalCost, // the cost written off
        },
      })
    }, TX_OPTIONS)

    return NextResponse.json(result)
  } catch (error) {
    if (error instanceof RemoveError) return NextResponse.json({ error: error.message }, { status: 400 })
    console.error("Inventory removal error:", error)
    return NextResponse.json({ error: "Couldn't remove the item — nothing was changed" }, { status: 500 })
  }
}
