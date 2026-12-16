import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { memoHolds, withMemoHold } from "@/lib/memo-holds"
import { COST_CHANGE } from "@/lib/inventory-adjustments"
import { syncUnitCost } from "@/lib/inventory-cost"
import { InventoryStatus } from "@/generated/prisma/client"
import { recalcGrossProfitForInventoryItem } from "@/lib/compensation"
import { applyOverpayFlagForInventoryItem, stripOverpay } from "@/lib/overpay"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { id } = await params
  const isAdmin = session.user.role === "ADMIN"

  const item = await prisma.inventoryItem.findUnique({
    where: { id },
    include: {
      // Weight/quantity corrections and their reasons — admins only
      ...(isAdmin && {
        adjustments: {
          include: { user: { select: { name: true } } },
          orderBy: { createdAt: "desc" as const },
        },
      }),
      diamondDetails: true,
      jewelryDetails: true,
      watchDetails: true,
      purchases: {
        include: { lead: { select: { id: true, name: true, phone: true } } },
        orderBy: { purchaseDate: "desc" },
      },
      invoiceItems: {
        include: {
          invoice: {
            select: { id: true, invoiceNumber: true, buyerName: true, date: true },
          },
        },
      },
      memoItems: {
        include: {
          memo: {
            select: { id: true, memoNumber: true, customerName: true, memoDate: true, status: true },
          },
        },
      },
      mixTransferItems: {
        where: { mixTransfer: { reversedAt: null } },
        include: {
          mixTransfer: {
            include: {
              items: {
                include: { inventoryItem: { select: { id: true, name: true } } },
              },
            },
          },
        },
      },
    },
  })

  if (!item) {
    return NextResponse.json({ error: "Not found" }, { status: 404 })
  }

  // What's out on memo right now, and the status that follows from it
  const held = withMemoHold(item, await memoHolds([id]))

  // Overpay flags on purchases are admin-only — strip them for everyone else
  if (session.user.role !== "ADMIN") {
    return NextResponse.json({ ...held, purchases: item.purchases.map(stripOverpay) })
  }
  return NextResponse.json(held)
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { id } = await params
  const body = await request.json()
  const { status, askingPrice, diamondData, jewelryData, watchData } = body
  // Changing an item's weight or cost is an admin action
  const canEditTotals = session.user.role === "ADMIN"
  const totalWeight = canEditTotals ? body.totalWeight : undefined
  const totalCost = canEditTotals ? body.totalCost : undefined

  const current = await prisma.inventoryItem.findUnique({ where: { id } })
  if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })

  if (totalCost !== undefined && totalCost !== null && totalCost !== "") {
    const c = Number(totalCost)
    if (!Number.isFinite(c) || c < 0) return NextResponse.json({ error: "Enter a valid total cost (0 or more)" }, { status: 400 })
  }
  if (totalWeight !== undefined && totalWeight !== null && totalWeight !== "") {
    const w = Number(totalWeight)
    if (!Number.isFinite(w) || w < current.soldWeight) {
      return NextResponse.json({ error: "Total weight can't be less than what was already sold" }, { status: 400 })
    }
  }
  // Cost per gram / per carat always follow the item's total cost (see below),
  // so whatever the form sent for them is ignored
  if (jewelryData) delete jewelryData.costPerGram
  if (diamondData) delete diamondData.costPerCarat

  const data: Record<string, unknown> = {}
  if (status !== undefined) data.status = status as InventoryStatus
  if (askingPrice !== undefined) data.askingPrice = askingPrice
  if (totalWeight !== undefined) {
    const newWeight = parseFloat(totalWeight) || 0
    const delta = newWeight - current.totalWeight
    data.totalWeight = newWeight
    // Keep the unsold/available portion in step with the total change
    data.availableWeight = Math.max(0, current.availableWeight + delta)
  }
  if (totalCost !== undefined) {
    data.totalCost = Math.round((parseFloat(totalCost) || 0) * 100) / 100
  }
  const newCost = typeof data.totalCost === "number" ? data.totalCost : current.totalCost
  const costChanged = Math.abs(newCost - current.totalCost) > 0.004

  // Change what a coded jewelry piece is (Ring → Bracelet …). The type lives in
  // the item's name ("J1003 – Ring") and on the purchase line it came from.
  const itemType = typeof body.itemType === "string" ? body.itemType.trim().slice(0, 60) : ""
  const retype = !!itemType && !!current.itemCode && current.itemCode.startsWith("J")
  if (retype) data.name = `${current.itemCode} – ${itemType}`

  await prisma.inventoryItem.update({ where: { id }, data })

  // Log a cost change (who, when, old → new) with the item's other adjustments
  if (costChanged) {
    const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    const why = typeof body.costNote === "string" && body.costNote.trim() ? ` — ${body.costNote.trim().slice(0, 500)}` : ""
    const onHandNow = Math.round((current.totalWeight - current.soldWeight) * 100000) / 100000
    await prisma.inventoryAdjustment.create({
      data: {
        inventoryItemId: id, userId: session.user.id, reason: COST_CHANGE,
        note: `${money(current.totalCost)} → ${money(newCost)}${why}`,
        weightBefore: onHandNow, weightAfter: onHandNow,
        quantityBefore: current.quantity, quantityAfter: current.quantity,
        totalCost: newCost,
      },
    })
  }
  if (retype) {
    await prisma.purchase.updateMany({ where: { inventoryItemId: id }, data: { subcategory: itemType } })
  }

  // Upsert detail records (client sends already-typed values: numbers or null)
  if (diamondData) {
    await prisma.diamondDetails.upsert({
      where: { inventoryItemId: id },
      update: diamondData,
      create: { inventoryItemId: id, ...diamondData },
    })
  }
  if (jewelryData) {
    await prisma.jewelryDetails.upsert({
      where: { inventoryItemId: id },
      update: jewelryData,
      create: { inventoryItemId: id, ...jewelryData },
    })
  }
  if (watchData) {
    await prisma.watchDetails.upsert({
      where: { inventoryItemId: id },
      update: watchData,
      create: { inventoryItemId: id, ...watchData },
    })
  }

  // Keep the per-gram / per-carat cost on the detail record equal to
  // total cost ÷ weight on hand, so the two can never disagree
  await syncUnitCost(prisma, id)

  // Weight/cost/jewelry-metal may have changed → refresh linked purchases' gross profit
  if (totalWeight !== undefined || totalCost !== undefined || jewelryData) {
    await recalcGrossProfitForInventoryItem(id)
    await applyOverpayFlagForInventoryItem(id)
  }

  const item = await prisma.inventoryItem.findUnique({
    where: { id },
    include: { diamondDetails: true, jewelryDetails: true, watchDetails: true },
  })

  return NextResponse.json(item)
}
