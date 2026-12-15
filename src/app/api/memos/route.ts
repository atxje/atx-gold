import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { WeightUnit } from "@/generated/prisma/client"
import { nextMemoNumber, TX_OPTIONS } from "@/lib/doc-numbers"
import { parsePurchaseDate } from "@/lib/purchase-date"
import { piecesAvailable } from "@/lib/memo-holds"

class MemoError extends Error {}

export async function GET() {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const memos = await prisma.memo.findMany({
    include: { items: { include: { inventoryItem: { select: { name: true } } } } },
    orderBy: { memoDate: "desc" },
  })

  return NextResponse.json(memos)
}

export async function POST(request: Request) {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await request.json()
    const { customerId, customerName, customerEmail, customerPhone, memoDate, returnDate, notes, items } = body

    if (!customerName || !returnDate || !items?.length) {
      return NextResponse.json({ error: "Customer name, return date, and items are required" }, { status: 400 })
    }

    for (const i of items as { inventoryItemId?: unknown; weight?: unknown; totalValue?: unknown }[]) {
      if (typeof i.inventoryItemId !== "string" || !i.inventoryItemId) {
        return NextResponse.json({ error: "Every line needs an inventory item" }, { status: 400 })
      }
      if (typeof i.weight !== "number" || !Number.isFinite(i.weight) || i.weight < 0) {
        return NextResponse.json({ error: "Every line needs a valid weight" }, { status: 400 })
      }
      if (typeof i.totalValue !== "number" || !Number.isFinite(i.totalValue) || i.totalValue < 0) {
        return NextResponse.json({ error: "Every line needs a memo value" }, { status: 400 })
      }
    }

    const totalValue = items.reduce((sum: number, i: { totalValue: number }) => sum + i.totalValue, 0)

    // Number, inventory hold and memo are saved together: all or nothing
    const memo = await prisma.$transaction(async (tx) => {
      const memoNumber = await nextMemoNumber(tx)

      // Deduct availableWeight from each inventory item — never more than is there
      for (const item of items) {
        const inv = await tx.inventoryItem.findUnique({ where: { id: item.inventoryItemId } })
        if (!inv) throw new MemoError("One of the items is no longer in inventory")
        if (item.weight > inv.availableWeight + 0.0001) {
          throw new MemoError(`"${inv.name}" only has ${Math.round(inv.availableWeight * 1000) / 1000} available`)
        }
        // Pieces: everything this memo asks for of the item, against what isn't already out
        const free = await piecesAvailable(tx, inv)
        const asked = (items as { inventoryItemId: string; quantity?: number }[])
          .filter(i => i.inventoryItemId === inv.id).reduce((s, i) => s + (i.quantity ?? 0), 0)
        if (free !== null && asked > free) {
          throw new MemoError(`"${inv.name}" only has ${Math.max(0, free)} piece(s) available`)
        }
        await tx.inventoryItem.update({
          where: { id: item.inventoryItemId },
          data: { availableWeight: { decrement: item.weight } },
        })
      }

      return tx.memo.create({
        data: {
          memoNumber,
          customerId: customerId || null,
          customerName,
          customerEmail: customerEmail || null,
          customerPhone: customerPhone || null,
          memoDate: memoDate ? parsePurchaseDate(memoDate) : new Date(),
          returnDate: parsePurchaseDate(returnDate),
          totalValue,
          notes: notes || null,
          items: {
            create: items.map((item: {
              inventoryItemId: string
              description: string
              quantity?: number
              weight: number
              weightUnit: string
              pricePerUnit: number
              totalValue: number
            }) => ({
              inventoryItemId: item.inventoryItemId,
              description: item.description,
              quantity: item.quantity ?? 0,
              weight: item.weight,
              weightUnit: item.weightUnit as WeightUnit,
              pricePerUnit: item.pricePerUnit,
              totalValue: item.totalValue,
            })),
          },
        },
        include: { items: { include: { inventoryItem: { select: { name: true } } } } },
      })
    }, TX_OPTIONS)

    return NextResponse.json(memo)
  } catch (error) {
    if (error instanceof MemoError) return NextResponse.json({ error: error.message }, { status: 400 })
    console.error("Error creating memo:", error)
    return NextResponse.json({ error: "Failed to create memo — nothing was saved. Please try again." }, { status: 500 })
  }
}
