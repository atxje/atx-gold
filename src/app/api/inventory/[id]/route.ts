import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { memoHolds, withMemoHold } from "@/lib/memo-holds"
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
    data.totalCost = parseFloat(totalCost) || 0
  }

  // Change what a coded jewelry piece is (Ring → Bracelet …). The type lives in
  // the item's name ("J1003 – Ring") and on the purchase line it came from.
  const itemType = typeof body.itemType === "string" ? body.itemType.trim().slice(0, 60) : ""
  const retype = !!itemType && !!current.itemCode && current.itemCode.startsWith("J")
  if (retype) data.name = `${current.itemCode} – ${itemType}`

  await prisma.inventoryItem.update({ where: { id }, data })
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
