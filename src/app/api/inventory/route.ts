import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import { memoHolds, withMemoHold } from "@/lib/memo-holds"

export async function GET() {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const items = await prisma.inventoryItem.findMany({
    include: {
      purchases: {
        select: { id: true },
      },
      diamondDetails: true,
      jewelryDetails: true,
      watchDetails: true,
    },
    orderBy: { updatedAt: "desc" },
  })

  // Add what's out on memo, and the status that follows from it
  const holds = await memoHolds()
  return NextResponse.json(items.map(i => withMemoHold(i, holds)))
}
