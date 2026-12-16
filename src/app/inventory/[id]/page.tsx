"use client"

import { useEffect, useMemo, useState } from "react"
import { useSession } from "next-auth/react"
import { useRouter, useParams } from "next/navigation"
import Link from "next/link"
import { Navbar } from "@/components/navbar"
import { PageNav } from "@/components/page-nav"
import { format } from "date-fns"
import { formatPurchaseDate } from "@/lib/purchase-date"
import { Select } from "@/components/select"
import { ADJUSTMENT_REASONS, REMOVAL_REASONS, REMOVED, adjustmentReasonLabel } from "@/lib/inventory-adjustments"

interface DiamondDetails {
  shape: string | null; caratWeight: number | null; color: string | null; clarity: string | null
  lab: string | null; certNumber: string | null; cutGrade: string | null; polish: string | null
  symmetry: string | null; fluorescence: string | null; measurements: string | null
  costPerCarat: number | null; rapPrice: number | null; rapDiscount: number | null; notes: string | null
}
interface JewelryDetails {
  metal: string | null; brand: string | null; mainStone: string | null
  size?: string | null; papers?: boolean
  costPerGram: number | null; description: string | null
}
interface WatchDetails {
  brand: string | null; referenceNumber: string | null; serialNumber: string | null
  caseMetal: string | null; caseSizeMM: string | null
  box: boolean; paperwork: boolean; description: string | null
}

interface InventoryItem {
  id: string
  name: string
  itemCode?: string | null
  category: string
  subcategory: string
  weightUnit: string
  totalWeight: number
  availableWeight: number
  totalCost: number
  soldWeight: number
  soldValue: number
  totalProfit: number
  status: "ON_STOCK" | "OUT_ON_MEMO"
  memoWeight?: number
  memoQuantity?: number
  quantity: number
  // Admin-only: weight / quantity corrections with their reasons
  adjustments?: {
    id: string
    createdAt: string
    reason: string
    note: string | null
    weightBefore: number
    weightAfter: number
    quantityBefore: number
    quantityAfter: number
    totalCost: number
    user: { name: string | null } | null
  }[]
  diamondDetails: DiamondDetails | null
  jewelryDetails: JewelryDetails | null
  watchDetails: WatchDetails | null
  purchases: {
    id: string
    purchaseDate: string
    weight: number
    pricePaid: number
    pricePerUnit: number | null
    description: string
    notes: string | null
    lead: { id: string; name: string; phone: string | null }
  }[]
  invoiceItems: {
    id: string
    weight: number
    totalPrice: number
    pricePerUnit: number
    description: string
    invoice: { id: string; invoiceNumber: string; buyerName: string; date: string }
  }[]
  memoItems: {
    id: string
    weight: number
    totalValue: number
    pricePerUnit: number
    description: string
    memo: { id: string; memoNumber: string; customerName: string; memoDate: string; status: string }
  }[]
  mixTransferItems: {
    id: string
    weight: number
    totalCost: number
    role: string
    mixTransfer: {
      id: string
      number?: string | null
      createdAt: string
      items: {
        id: string
        role: string
        inventoryItemId: string
        inventoryItem: { id: string; name: string }
      }[]
    }
  }[]
}

type TxType = "Purchase" | "Invoice" | "Memo" | "Transfer"
type Direction = "IN" | "OUT"

interface Transaction {
  id: string
  date: string
  type: TxType
  direction: Direction
  party: string
  partyId: string
  partyRoute: string
  docNumber: string
  docId: string
  docRoute: string
  weight: number
  amount: number
  costPerUnit: number
  status?: string
}

type SortKey = "date" | "type" | "party" | "weight" | "amount"
type SortDir = "asc" | "desc"

const unitLabels: Record<string, string> = { GRAM: "g", TROY_OZ: "oz", CARAT: "ct" }

const typeColors: Record<TxType, string> = {
  Purchase: "bg-amber-100 text-amber-800",
  Invoice:  "bg-green-100 text-green-800",
  Memo:     "bg-blue-100 text-blue-800",
  Transfer: "bg-purple-100 text-purple-800",
}

const memoStatusColors: Record<string, string> = {
  ACTIVE:    "text-blue-600",
  RETURNED:  "text-gray-400",
  CONVERTED: "text-green-600",
}

const JEWELRY_METALS = ["", "Sterling", "10K", "14K", "18K", "Plat", "Other"]
const WATCH_METALS = ["", "SS", "Gold", "Platinum", "Two-Tone", "Titanium", "Ceramic"]
const WATCH_SIZES = ["", "26mm", "28mm", "31mm", "34mm", "36mm", "38mm", "39mm", "40mm", "41mm", "42mm", "44mm", "45mm", "46mm"]
const DIAMOND_SHAPES = ["", "Round", "Princess", "Cushion", "Oval", "Emerald", "Pear", "Marquise", "Radiant", "Asscher", "Heart", "Other"]
const DIAMOND_COLORS = ["", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O-P", "Q-R", "S-Z", "Fancy"]
const DIAMOND_CLARITIES = ["", "FL", "IF", "VVS1", "VVS2", "VS1", "VS2", "SI1", "SI2", "I1", "I2", "I3"]
const DIAMOND_LABS = ["", "GIA", "AGS", "IGI", "EGL", "HRD", "Other"]
const DIAMOND_GRADES = ["", "Excellent", "Very Good", "Good", "Fair", "Poor"]
const DIAMOND_FLUORESCENCE = ["", "None", "Faint", "Medium", "Strong", "Very Strong"]

// Brand/stone <option> lists from the DB-managed list, preserving any legacy value.
function brandOptions(brands: string[], current: string): string[] {
  const opts = ["", ...brands, "Other"]
  if (current && !opts.includes(current)) opts.push(current)
  return opts
}
function stoneOptions(stones: string[], current: string): string[] {
  const opts = ["", "None", ...stones, "Other"]
  if (current && !opts.includes(current)) opts.push(current)
  return opts
}
const numOrNull = (s: string) => (s.trim() === "" ? null : parseFloat(s) || null)
const strOrNull = (s: string) => (s.trim() === "" ? null : s)

const labelClass = "block text-xs font-medium text-gray-600 mb-1"
const inputClass = "w-full border rounded px-3 py-2 text-sm"

type JewelryForm = { metal: string; brand: string; mainStone: string; size: string; papers: boolean; costPerGram: string; description: string }
type WatchForm = { brand: string; referenceNumber: string; serialNumber: string; caseMetal: string; caseSizeMM: string; box: boolean; paperwork: boolean; description: string }
type DiamondForm = {
  shape: string; caratWeight: string; color: string; clarity: string; lab: string; certNumber: string
  cutGrade: string; polish: string; symmetry: string; fluorescence: string; measurements: string
  costPerCarat: string; rapPrice: string; rapDiscount: string; notes: string
}

export default function InventoryItemPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const params = useParams()
  const id = params.id as string

  const [item, setItem] = useState<InventoryItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [sortKey, setSortKey] = useState<SortKey>("date")
  const [sortDir, setSortDir] = useState<SortDir>("desc")
  const [filterType, setFilterType] = useState<TxType | "All" | "Transfer">("All")

  // Edit mode
  const isAdmin = session?.user?.role === "ADMIN"
  // Admin correction of on-hand weight / piece count, with a reason
  const [adjusting, setAdjusting] = useState(false)
  const [aWeight, setAWeight] = useState("")
  const [aQty, setAQty] = useState("")
  const [aReason, setAReason] = useState("")
  const [aNote, setANote] = useState("")
  const [aError, setAError] = useState("")
  const [removing, setRemoving] = useState(false)
  const [rReason, setRReason] = useState("")
  const [rNote, setRNote] = useState("")
  const [rError, setRError] = useState("")
  const [rSaving, setRSaving] = useState(false)
  const [aSaving, setASaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [fCost, setFCost] = useState("")
  const [fCostPer, setFCostPer] = useState("")
  const [fCostNote, setFCostNote] = useState("")
  const [editError, setEditError] = useState("")
  const [fJewelry, setFJewelry] = useState<JewelryForm>({ metal: "", brand: "", mainStone: "", size: "", papers: false, costPerGram: "", description: "" })
  const [fWatch, setFWatch] = useState<WatchForm>({ brand: "", referenceNumber: "", serialNumber: "", caseMetal: "", caseSizeMM: "", box: false, paperwork: false, description: "" })
  const [fDiamond, setFDiamond] = useState<DiamondForm>({ shape: "", caratWeight: "", color: "", clarity: "", lab: "", certNumber: "", cutGrade: "", polish: "", symmetry: "", fluorescence: "", measurements: "", costPerCarat: "", rapPrice: "", rapDiscount: "", notes: "" })
  const [jewelryBrands, setJewelryBrands] = useState<string[]>([])
  const [watchBrands, setWatchBrands] = useState<string[]>([])
  const [stones, setStones] = useState<string[]>([])
  const [stockCategories, setStockCategories] = useState<{ id: string; name: string; metalType: string; subcategories: { name: string }[] }[]>([])
  const [fType, setFType] = useState("")

  useEffect(() => {
    if (status === "unauthenticated") router.push("/login")
  }, [status, router])

  useEffect(() => {
    if (session && id) {
      setLoading(true)
      fetch(`/api/inventory/${id}`)
        .then(r => r.json())
        .then(data => { setItem(data); setLoading(false) })
      fetch("/api/brands").then(r => r.ok ? r.json() : []).then((bs: { name: string; type: string }[]) => {
        setJewelryBrands(bs.filter(b => b.type === "JEWELRY").map(b => b.name))
        setWatchBrands(bs.filter(b => b.type === "WATCH").map(b => b.name))
        setStones(bs.filter(b => b.type === "STONE").map(b => b.name))
      })
      fetch("/api/categories").then(r => r.ok ? r.json() : []).then(c => setStockCategories(Array.isArray(c) ? c : []))
    }
  }, [session, id])

  // A coded jewelry piece's type (Ring, Bracelet…) is the part of its name after the code
  const currentType = item?.itemCode && item.name.startsWith(`${item.itemCode} – `)
    ? item.name.slice(item.itemCode.length + 3) : ""
  const ownCategory = stockCategories.find(c => c.name === item?.category || c.id === item?.category)
  const typeNames = (ownCategory ? [ownCategory] : stockCategories.filter(c => c.metalType === "JEWELRY"))
    .flatMap(c => c.subcategories.map(s => s.name))
  const typeOptions = [...new Set([currentType, ...typeNames])]

  function startEdit() {
    if (!item) return
    setFCost(item.totalCost.toString())
    const held = item.totalWeight - item.soldWeight
    setFCostPer(held > 0 ? (Math.round((item.totalCost / held) * 10000) / 10000).toString() : "")
    setFCostNote("")
    setEditError("")
    const j = item.jewelryDetails
    setFType(currentType)
    setFJewelry({
      metal: j?.metal ?? "", brand: j?.brand ?? "", mainStone: j?.mainStone ?? "", size: j?.size ?? "", papers: j?.papers ?? false,
      costPerGram: j?.costPerGram?.toString() ?? "", description: j?.description ?? "",
    })
    const w = item.watchDetails
    setFWatch({
      brand: w?.brand ?? "", referenceNumber: w?.referenceNumber ?? "", serialNumber: w?.serialNumber ?? "",
      caseMetal: w?.caseMetal ?? "", caseSizeMM: w?.caseSizeMM ?? "",
      box: w?.box ?? false, paperwork: w?.paperwork ?? false, description: w?.description ?? "",
    })
    const d = item.diamondDetails
    setFDiamond({
      shape: d?.shape ?? "", caratWeight: d?.caratWeight?.toString() ?? "", color: d?.color ?? "", clarity: d?.clarity ?? "",
      lab: d?.lab ?? "", certNumber: d?.certNumber ?? "", cutGrade: d?.cutGrade ?? "", polish: d?.polish ?? "",
      symmetry: d?.symmetry ?? "", fluorescence: d?.fluorescence ?? "", measurements: d?.measurements ?? "",
      costPerCarat: d?.costPerCarat?.toString() ?? "", rapPrice: d?.rapPrice?.toString() ?? "", rapDiscount: d?.rapDiscount?.toString() ?? "", notes: d?.notes ?? "",
    })
    setEditing(true)
  }

  async function saveRemove() {
    if (!item) return
    setRError("")
    if (!rReason) { setRError("Choose a reason"); return }
    if (rReason === "OTHER" && !rNote.trim()) { setRError('Add a note explaining the "Other" reason'); return }
    setRSaving(true)
    try {
      const res = await fetch(`/api/inventory/${id}/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: rReason, note: rNote }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setRError(d.error || "Couldn't remove the item"); return }
      const full = await fetch(`/api/inventory/${id}`).then(r => r.json())
      setItem(full)
      setRemoving(false)
    } finally {
      setRSaving(false)
    }
  }

  function startAdjust() {
    if (!item) return
    setRemoving(false)
    setAWeight(String(Math.round((item.totalWeight - item.soldWeight) * 100000) / 100000))
    setAQty(String(item.quantity ?? 0))
    setAReason(""); setANote(""); setAError("")
    setEditing(false)
    setAdjusting(true)
  }

  async function saveAdjust() {
    if (!item) return
    setAError("")
    if (!aReason) { setAError("Choose a reason"); return }
    if (aReason === "OTHER" && !aNote.trim()) { setAError('Add a note explaining the "Other" reason'); return }
    setASaving(true)
    try {
      const res = await fetch(`/api/inventory/${id}/adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weight: parseFloat(aWeight), quantity: parseInt(aQty) || 0, reason: aReason, note: aNote }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setAError(data.error || "Couldn't save the adjustment"); return }
      const full = await fetch(`/api/inventory/${id}`).then(r => r.json())
      setItem(full)
      setAdjusting(false)
    } finally {
      setASaving(false)
    }
  }

  // Cost per unit and total cost are one number seen two ways: typing either
  // one fills in the other, using the weight on hand
  function typeCostPer(v: string) {
    setFCostPer(v)
    if (!item) return
    const held = item.totalWeight - item.soldWeight
    const n = parseFloat(v)
    if (held > 0) setFCost(Number.isFinite(n) ? (Math.round(n * held * 100) / 100).toString() : "")
  }
  function typeCostTotal(v: string) {
    setFCost(v)
    if (!item) return
    const held = item.totalWeight - item.soldWeight
    const n = parseFloat(v)
    if (held > 0) setFCostPer(Number.isFinite(n) ? (Math.round((n / held) * 10000) / 10000).toString() : "")
  }

  async function saveEdit() {
    if (!item) return
    setEditError("")
    if (isAdmin && (fCost.trim() === "" || !(parseFloat(fCost) >= 0))) {
      setEditError("Enter the total cost (0 or more)")
      return
    }
    setSaving(true)
    try {
      // Cost is admin-only (the server ignores it from anyone else). Weight and
      // pieces are changed with "Adjust Weight / Qty", which logs a reason.
      const payload: Record<string, unknown> = isAdmin ? { totalCost: fCost, costNote: fCostNote } : {}
      if (item.jewelryDetails) {
        if (fType && fType !== currentType) payload.itemType = fType
        payload.jewelryData = {
          metal: strOrNull(fJewelry.metal), brand: strOrNull(fJewelry.brand), mainStone: strOrNull(fJewelry.mainStone),
          size: strOrNull(fJewelry.size), papers: fJewelry.papers,
          description: strOrNull(fJewelry.description),
        }
      }
      if (item.watchDetails) {
        payload.watchData = {
          brand: strOrNull(fWatch.brand), referenceNumber: strOrNull(fWatch.referenceNumber), serialNumber: strOrNull(fWatch.serialNumber),
          caseMetal: strOrNull(fWatch.caseMetal), caseSizeMM: strOrNull(fWatch.caseSizeMM),
          box: fWatch.box, paperwork: fWatch.paperwork, description: strOrNull(fWatch.description),
        }
      }
      if (item.diamondDetails) {
        payload.diamondData = {
          shape: strOrNull(fDiamond.shape), caratWeight: numOrNull(fDiamond.caratWeight), color: strOrNull(fDiamond.color), clarity: strOrNull(fDiamond.clarity),
          lab: strOrNull(fDiamond.lab), certNumber: strOrNull(fDiamond.certNumber), cutGrade: strOrNull(fDiamond.cutGrade), polish: strOrNull(fDiamond.polish),
          symmetry: strOrNull(fDiamond.symmetry), fluorescence: strOrNull(fDiamond.fluorescence), measurements: strOrNull(fDiamond.measurements),
          rapPrice: numOrNull(fDiamond.rapPrice), rapDiscount: numOrNull(fDiamond.rapDiscount), notes: strOrNull(fDiamond.notes),
        }
      }
      const res = await fetch(`/api/inventory/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (res.ok) {
        const full = await fetch(`/api/inventory/${id}`).then(r => r.json())
        setItem(full)
        setEditing(false)
      } else {
        const d = await res.json().catch(() => ({}))
        setEditError(d.error || "Couldn't save the changes — nothing was changed. Please try again.")
      }
    } catch {
      setEditError("Couldn't save the changes — check the connection and try again.")
    } finally {
      setSaving(false)
    }
  }

  const transactions = useMemo<Transaction[]>(() => {
    if (!item) return []
    const txs: Transaction[] = []

    for (const p of item.purchases) {
      const cpu = p.weight > 0 ? p.pricePaid / p.weight : (p.pricePerUnit || 0)
      txs.push({
        id: p.id, date: p.purchaseDate, type: "Purchase", direction: "IN",
        party: p.lead.name, partyId: p.lead.id, partyRoute: `/leads/${p.lead.id}`,
        docNumber: "Purchase", docId: p.id, docRoute: `/purchases/${p.id}`,
        weight: p.weight, amount: p.pricePaid, costPerUnit: cpu,
      })
    }
    for (const inv of item.invoiceItems) {
      txs.push({
        id: inv.id, date: inv.invoice.date, type: "Invoice", direction: "OUT",
        party: inv.invoice.buyerName, partyId: inv.invoice.id, partyRoute: `/documents/invoices/${inv.invoice.id}`,
        docNumber: inv.invoice.invoiceNumber, docId: inv.invoice.id, docRoute: `/documents/invoices/${inv.invoice.id}`,
        weight: inv.weight, amount: inv.totalPrice, costPerUnit: inv.pricePerUnit,
      })
    }
    for (const memo of item.memoItems) {
      txs.push({
        id: memo.id, date: memo.memo.memoDate, type: "Memo", direction: "OUT",
        party: memo.memo.customerName, partyId: memo.memo.id, partyRoute: `/documents/memos/${memo.memo.id}`,
        docNumber: memo.memo.memoNumber, docId: memo.memo.id, docRoute: `/documents/memos/${memo.memo.id}`,
        weight: memo.weight, amount: memo.totalValue, costPerUnit: memo.pricePerUnit, status: memo.memo.status,
      })
    }
    for (const mx of (item.mixTransferItems || [])) {
      const isOut = mx.role === "SOURCE"
      const otherItems = mx.mixTransfer.items.filter(i => i.role !== mx.role)
      const otherNames = otherItems.map(i => i.inventoryItem.name).join(", ") || "—"
      const otherId = otherItems[0]?.inventoryItemId || ""
      const cpu = mx.weight > 0 ? mx.totalCost / mx.weight : 0
      txs.push({
        id: mx.id, date: mx.mixTransfer.createdAt, type: "Transfer",
        direction: isOut ? "OUT" : "IN",
        party: otherNames, partyId: otherId, partyRoute: otherId ? `/inventory/${otherId}` : "/inventory",
        docNumber: mx.mixTransfer.number || "Mix / Split", docId: mx.mixTransfer.id, docRoute: `/inventory/mix/${mx.mixTransfer.id}`,
        weight: mx.weight, amount: mx.totalCost, costPerUnit: cpu,
      })
    }
    return txs
  }, [item])

  const filtered = useMemo(() =>
    filterType === "All" ? transactions : transactions.filter(t => t.type === filterType),
    [transactions, filterType]
  )

  const sorted = useMemo(() => [...filtered].sort((a, b) => {
    let cmp = 0
    if (sortKey === "date")   cmp = new Date(a.date).getTime() - new Date(b.date).getTime()
    if (sortKey === "type")   cmp = a.type.localeCompare(b.type)
    if (sortKey === "party")  cmp = a.party.localeCompare(b.party)
    if (sortKey === "weight") cmp = a.weight - b.weight
    if (sortKey === "amount") cmp = a.amount - b.amount
    return sortDir === "asc" ? cmp : -cmp
  }), [filtered, sortKey, sortDir])

  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === "asc" ? "desc" : "asc")
    else { setSortKey(key); setSortDir("desc") }
  }

  function SortIcon({ col }: { col: SortKey }) {
    if (sortKey !== col) return <span className="text-gray-300 ml-1">↕</span>
    return <span className="text-blue-500 ml-1">{sortDir === "asc" ? "↑" : "↓"}</span>
  }

  if (status === "loading" || !session) return <div className="min-h-screen flex items-center justify-center">Loading...</div>
  if (loading) return <div className="min-h-screen bg-gray-50"><Navbar /><div className="text-center py-12">Loading...</div></div>
  if (!item) return <div className="min-h-screen bg-gray-50"><Navbar /><div className="text-center py-12 text-gray-500">Item not found.</div></div>

  const unit = unitLabels[item.weightUnit] || "g"
  // Average cost of what's still on hand (sold weight has already left totalCost)
  const onHand = Math.round((item.totalWeight - item.soldWeight) * 100000) / 100000
  const avgPerUnit = onHand > 0 ? item.totalCost / onHand : 0
  const aNewWeight = parseFloat(aWeight)
  const aNewAvg = Number.isFinite(aNewWeight) && aNewWeight > 0 ? item.totalCost / aNewWeight : 0
  const totalIn = transactions.filter(t => t.direction === "IN").reduce((s, t) => s + t.weight, 0)
  const totalOut = transactions.filter(t => t.direction === "OUT").reduce((s, t) => s + t.weight, 0)

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />
      <main className="max-w-5xl mx-auto px-4 py-8">
        <div className="mb-6">
          <PageNav back links={[{ label: "Inventory", href: "/inventory" }, { label: "Purchases", href: "/purchases" }, { label: "Stock Documents", href: "/documents" }]} className="" />
        </div>

        {/* Header card */}
        <div className="bg-white rounded-lg shadow p-6 mb-6">
          <div className="flex justify-between items-start mb-6">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{item.name}</h1>
              <p className="text-sm text-gray-500 mt-1">{item.category.replace(/_/g, " ")} · {item.subcategory}</p>
            </div>
            <div className="flex items-center gap-2">
              {!adjusting && !editing && !removing && item.availableWeight > 0 && (
                <Link href={`/inventory/mix?items=${item.id}`}
                  title="Move part of this into another parcel, a new parcel, or a new individual piece"
                  className="px-4 py-2 rounded-full text-sm font-medium bg-purple-50 text-purple-700 hover:bg-purple-100">
                  Mix / Split
                </Link>
              )}
              {isAdmin && !adjusting && !editing && !removing && (
                <button onClick={startAdjust}
                  title="Correct the weight or piece count (not gold, lost, mistake) — cost stays the same"
                  className="px-4 py-2 rounded-full text-sm font-medium bg-red-50 text-red-700 hover:bg-red-100">
                  Adjust Weight / Qty
                </button>
              )}
              {isAdmin && !adjusting && !editing && !removing && (onHand > 0 || item.totalCost > 0 || (item.quantity ?? 0) > 0) && (
                <button onClick={() => { setRReason(""); setRNote(""); setRError(""); setRemoving(true) }}
                  title="Take this item out of inventory (lost, stolen, not real, logged twice…) — the reason is logged"
                  className="px-4 py-2 rounded-full text-sm font-medium border border-red-300 text-red-700 hover:bg-red-50">
                  Remove from Inventory
                </button>
              )}
              {!editing && !adjusting && (
                <button onClick={startEdit}
                  className="px-4 py-2 rounded-full text-sm font-medium bg-blue-100 text-blue-800 hover:bg-blue-200">
                  Edit
                </button>
              )}
              <span className={`px-4 py-2 rounded-full text-sm font-medium ${item.status === "ON_STOCK" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}`}>
                {item.status === "ON_STOCK" ? "On Stock" : "Out on Memo"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-gray-50 rounded-lg p-4">
              <div className="text-lg font-bold text-gray-900">{item.totalWeight.toFixed(3)} {unit}</div>
              <div className="text-xs text-gray-500 mt-1">Total Purchased</div>
            </div>
            <div className="bg-blue-50 rounded-lg p-4">
              <div className="text-lg font-bold text-blue-700">{item.availableWeight.toFixed(3)} {unit}</div>
              <div className="text-xs text-gray-500 mt-1">
                Available
                {((item.memoWeight ?? 0) > 0.0005 || (item.memoQuantity ?? 0) > 0) && (
                  <span className="text-amber-700">
                    {" · "}{[(item.memoQuantity ?? 0) > 0 ? `${item.memoQuantity} pc` : "", (item.memoWeight ?? 0) > 0.0005 ? `${Math.round((item.memoWeight ?? 0) * 1000) / 1000} ${unit}` : ""].filter(Boolean).join(", ")} on memo
                  </span>
                )}
              </div>
            </div>
            <div className="bg-amber-50 rounded-lg p-4">
              <div className="text-lg font-bold text-amber-700">${item.totalCost.toLocaleString("en-US", { minimumFractionDigits: 2 })}</div>
              <div className="text-xs text-gray-500 mt-1">Total Cost · ${avgPerUnit.toFixed(2)}/{unit} avg</div>
            </div>
            <div className={`rounded-lg p-4 ${item.totalProfit >= 0 ? "bg-green-50" : "bg-red-50"}`}>
              <div className={`text-lg font-bold ${item.totalProfit >= 0 ? "text-green-700" : "text-red-600"}`}>
                ${item.totalProfit.toLocaleString("en-US", { minimumFractionDigits: 2 })}
              </div>
              <div className="text-xs text-gray-500 mt-1">Net Profit · ${item.soldValue.toFixed(2)} sold</div>
            </div>
          </div>
        </div>

        {/* Remove panel (admin) */}
        {removing && isAdmin && (
          <div className="bg-white rounded-lg shadow p-6 mb-6 border-l-4 border-red-500">
            <h2 className="text-lg font-semibold text-gray-900">Remove from Inventory</h2>
            <p className="text-sm text-gray-500 mb-4">
              Takes everything that&apos;s left of this item off the inventory: {onHand} {unit}
              {(item.quantity ?? 0) > 0 ? `, ${item.quantity} piece(s)` : ""} and
              ${item.totalCost.toLocaleString("en-US", { minimumFractionDigits: 2 })} of cost.
              Its history stays on file and the removal is logged with your reason.
            </p>
            {rError && <div className="mb-3 bg-red-50 text-red-600 p-3 rounded text-sm">{rError}</div>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
              <div>
                <label className={labelClass}>Reason *</label>
                <Select value={rReason} onChange={e => setRReason(e.target.value)} className={inputClass}>
                  <option value="">Choose a reason…</option>
                  {REMOVAL_REASONS.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
                </Select>
              </div>
              <div>
                <label className={labelClass}>Note {rReason === "OTHER" ? "*" : "(optional)"}</label>
                <input value={rNote} onChange={e => setRNote(e.target.value)} className={inputClass}
                  placeholder="Anything worth remembering about why" />
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={saveRemove} disabled={rSaving}
                className="px-4 py-2 bg-red-600 text-white rounded text-sm font-medium hover:bg-red-700 disabled:opacity-50">
                {rSaving ? "Removing..." : "Remove Item"}
              </button>
              <button onClick={() => setRemoving(false)} disabled={rSaving}
                className="px-4 py-2 border border-gray-300 text-gray-600 rounded text-sm hover:bg-gray-50">Cancel</button>
            </div>
          </div>
        )}

        {/* Adjust panel (admin) */}
        {adjusting && isAdmin && (
          <div className="bg-white rounded-lg shadow p-6 mb-6 border-l-4 border-red-300">
            <h2 className="text-lg font-semibold text-gray-900">Adjust Weight / Quantity</h2>
            <p className="text-sm text-gray-500 mb-4">
              Enter what is actually on hand now. Total cost stays at ${item.totalCost.toLocaleString("en-US", { minimumFractionDigits: 2 })},
              so the average cost per {unit} changes. The adjustment is logged with your reason.
            </p>
            {aError && <div className="mb-3 bg-red-50 text-red-600 p-3 rounded text-sm">{aError}</div>}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
              <div>
                <label className={labelClass}>On-hand weight ({unit})</label>
                <input type="number" step="any" min="0" value={aWeight} onChange={e => setAWeight(e.target.value)} className={inputClass} />
                <p className="text-xs text-gray-400 mt-1">Now: {onHand} {unit}</p>
              </div>
              <div>
                <label className={labelClass}>Quantity (pieces)</label>
                <input type="number" step="1" min="0" value={aQty} onChange={e => setAQty(e.target.value)} className={inputClass} />
                <p className="text-xs text-gray-400 mt-1">Now: {item.quantity ?? 0}</p>
              </div>
              <div className="col-span-2">
                <label className={labelClass}>Reason *</label>
                <Select value={aReason} onChange={e => setAReason(e.target.value)} className={inputClass}>
                  <option value="">Choose a reason…</option>
                  {ADJUSTMENT_REASONS.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
                </Select>
              </div>
              <div className="col-span-2 sm:col-span-4">
                <label className={labelClass}>Note {aReason === "OTHER" ? "*" : "(optional)"}</label>
                <input value={aNote} onChange={e => setANote(e.target.value)} className={inputClass}
                  placeholder="e.g. chain tested as plated, removed from parcel" />
              </div>
            </div>
            <div className="text-sm text-gray-700 mb-4">
              Average cost: <b>${avgPerUnit.toFixed(2)}/{unit}</b> → <b>${aNewAvg.toFixed(2)}/{unit}</b>
              {Number.isFinite(aNewWeight) && (
                <span className="ml-3 text-gray-500">
                  Weight change: {aNewWeight - onHand >= 0 ? "+" : ""}{(Math.round((aNewWeight - onHand) * 100000) / 100000)} {unit}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <button onClick={saveAdjust} disabled={aSaving}
                className="px-4 py-2 bg-red-600 text-white rounded text-sm font-medium hover:bg-red-700 disabled:opacity-50">
                {aSaving ? "Saving..." : "Save Adjustment"}
              </button>
              <button onClick={() => setAdjusting(false)} disabled={aSaving}
                className="px-4 py-2 border border-gray-300 text-gray-600 rounded text-sm hover:bg-gray-50">Cancel</button>
            </div>
          </div>
        )}

        {/* Adjustment history (admin) */}
        {isAdmin && item.adjustments && item.adjustments.length > 0 && (
          <div className="bg-white rounded-lg shadow overflow-hidden mb-6">
            <div className="px-5 py-3 border-b border-gray-200 bg-gray-50 text-sm font-semibold text-gray-700">Adjustments</div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs font-medium text-gray-500 uppercase">
                <tr>
                  <th className="px-5 py-2">Date</th>
                  <th className="px-3 py-2">By</th>
                  <th className="px-3 py-2 text-right">Weight</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {item.adjustments.map(a => (
                  <tr key={a.id}>
                    <td className="px-5 py-2 whitespace-nowrap text-gray-700">{format(new Date(a.createdAt), "MMM d, yyyy h:mm a")}</td>
                    <td className="px-3 py-2 text-gray-700">{a.user?.name || "—"}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {a.weightBefore === a.weightAfter ? <span className="text-gray-400">—</span> : <>{a.weightBefore} → <b>{a.weightAfter}</b> {unit}</>}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {a.quantityBefore === a.quantityAfter ? a.quantityAfter : <>{a.quantityBefore} → <b>{a.quantityAfter}</b></>}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {adjustmentReasonLabel(a.reason).replace(" (explain in the note)", "")}
                      {a.reason === REMOVED && <span className="text-gray-500"> · ${a.totalCost.toLocaleString("en-US", { minimumFractionDigits: 2 })} cost written off</span>}
                      {a.note && <div className="text-xs text-gray-500">{a.note}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Edit panel */}
        {editing && (
          <div className="bg-white rounded-lg shadow p-6 mb-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Edit Item</h2>

            {editError && <div className="mb-4 bg-red-50 text-red-600 p-3 rounded text-sm">{editError}</div>}

            {isAdmin && (
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Cost</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {onHand > 0 && (
                    <div>
                      <label className={labelClass}>Cost per {unit} ($)</label>
                      <input type="number" step="any" min="0" value={fCostPer} onChange={e => typeCostPer(e.target.value)} className={inputClass} />
                    </div>
                  )}
                  <div>
                    <label className={labelClass}>Total Cost ($)</label>
                    <input type="number" step="any" min="0" value={fCost} onChange={e => typeCostTotal(e.target.value)} className={inputClass} />
                  </div>
                  <div className="col-span-2">
                    <label className={labelClass}>Reason for the change (optional)</label>
                    <input value={fCostNote} onChange={e => setFCostNote(e.target.value)} className={inputClass} placeholder="e.g. cost added to old stock" />
                  </div>
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  {onHand > 0
                    ? <>Type either one and the other follows: cost per {unit} × {onHand} {unit} on hand = total cost. </>
                    : <>This item has no weight, so only a total cost applies. </>}
                  To change the weight or number of pieces, use <b>Adjust Weight / Qty</b>.
                </p>
              </div>
            )}

            {item.jewelryDetails && (
              <div className="border-t border-gray-100 pt-4 mb-4">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Jewelry Details</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {item.itemCode && (
                    <div>
                      <label className={labelClass}>Type</label>
                      <Select value={fType} onChange={e => setFType(e.target.value)} className={inputClass}>
                        {typeOptions.map(t => <option key={t} value={t}>{t || "–"}</option>)}
                      </Select>
                    </div>
                  )}
                  <div>
                    <label className={labelClass}>Metal</label>
                    <Select value={fJewelry.metal} onChange={e => setFJewelry({ ...fJewelry, metal: e.target.value })} className={inputClass}>
                      {JEWELRY_METALS.map(m => <option key={m} value={m}>{m || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Brand</label>
                    <Select value={fJewelry.brand} onChange={e => setFJewelry({ ...fJewelry, brand: e.target.value })} className={inputClass}>
                      {brandOptions(jewelryBrands, fJewelry.brand).map(b => <option key={b} value={b}>{b || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Main Stone</label>
                    <Select value={fJewelry.mainStone} onChange={e => setFJewelry({ ...fJewelry, mainStone: e.target.value })} className={inputClass}>
                      {stoneOptions(stones, fJewelry.mainStone).map(s => <option key={s} value={s}>{s || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Size</label>
                    <input value={fJewelry.size} placeholder="e.g. 6.5" onChange={e => setFJewelry({ ...fJewelry, size: e.target.value })} className={inputClass} />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input type="checkbox" checked={fJewelry.papers} onChange={e => setFJewelry({ ...fJewelry, papers: e.target.checked })} /> Papers
                    </label>
                  </div>
                  <div className="col-span-2">
                    <label className={labelClass}>Description</label>
                    <input value={fJewelry.description} onChange={e => setFJewelry({ ...fJewelry, description: e.target.value })} className={inputClass} />
                  </div>
                </div>
              </div>
            )}

            {item.watchDetails && (
              <div className="border-t border-gray-100 pt-4 mb-4">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Watch Details</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  <div>
                    <label className={labelClass}>Brand</label>
                    <Select value={fWatch.brand} onChange={e => setFWatch({ ...fWatch, brand: e.target.value })} className={inputClass}>
                      {brandOptions(watchBrands, fWatch.brand).map(b => <option key={b} value={b}>{b || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Case Metal</label>
                    <Select value={fWatch.caseMetal} onChange={e => setFWatch({ ...fWatch, caseMetal: e.target.value })} className={inputClass}>
                      {WATCH_METALS.map(m => <option key={m} value={m}>{m || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Case Size</label>
                    <Select value={fWatch.caseSizeMM} onChange={e => setFWatch({ ...fWatch, caseSizeMM: e.target.value })} className={inputClass}>
                      {WATCH_SIZES.map(s => <option key={s} value={s}>{s || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Reference #</label>
                    <input value={fWatch.referenceNumber} onChange={e => setFWatch({ ...fWatch, referenceNumber: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label className={labelClass}>Serial #</label>
                    <input value={fWatch.serialNumber} onChange={e => setFWatch({ ...fWatch, serialNumber: e.target.value })} className={inputClass} />
                  </div>
                  <div className="flex items-end gap-4 pb-2">
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input type="checkbox" checked={fWatch.box} onChange={e => setFWatch({ ...fWatch, box: e.target.checked })} /> Box
                    </label>
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input type="checkbox" checked={fWatch.paperwork} onChange={e => setFWatch({ ...fWatch, paperwork: e.target.checked })} /> Papers
                    </label>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <label className={labelClass}>Description</label>
                    <input value={fWatch.description} onChange={e => setFWatch({ ...fWatch, description: e.target.value })} className={inputClass} />
                  </div>
                </div>
              </div>
            )}

            {item.diamondDetails && (
              <div className="border-t border-gray-100 pt-4 mb-4">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Diamond Details</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div>
                    <label className={labelClass}>Shape</label>
                    <Select value={fDiamond.shape} onChange={e => setFDiamond({ ...fDiamond, shape: e.target.value })} className={inputClass}>
                      {DIAMOND_SHAPES.map(s => <option key={s} value={s}>{s || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Carat</label>
                    <input type="number" step="any" value={fDiamond.caratWeight} onChange={e => setFDiamond({ ...fDiamond, caratWeight: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label className={labelClass}>Color</label>
                    <Select value={fDiamond.color} onChange={e => setFDiamond({ ...fDiamond, color: e.target.value })} className={inputClass}>
                      {DIAMOND_COLORS.map(c => <option key={c} value={c}>{c || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Clarity</label>
                    <Select value={fDiamond.clarity} onChange={e => setFDiamond({ ...fDiamond, clarity: e.target.value })} className={inputClass}>
                      {DIAMOND_CLARITIES.map(c => <option key={c} value={c}>{c || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Lab</label>
                    <Select value={fDiamond.lab} onChange={e => setFDiamond({ ...fDiamond, lab: e.target.value })} className={inputClass}>
                      {DIAMOND_LABS.map(l => <option key={l} value={l}>{l || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Cert #</label>
                    <input value={fDiamond.certNumber} onChange={e => setFDiamond({ ...fDiamond, certNumber: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label className={labelClass}>Cut</label>
                    <Select value={fDiamond.cutGrade} onChange={e => setFDiamond({ ...fDiamond, cutGrade: e.target.value })} className={inputClass}>
                      {DIAMOND_GRADES.map(g => <option key={g} value={g}>{g || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Polish</label>
                    <Select value={fDiamond.polish} onChange={e => setFDiamond({ ...fDiamond, polish: e.target.value })} className={inputClass}>
                      {DIAMOND_GRADES.map(g => <option key={g} value={g}>{g || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Symmetry</label>
                    <Select value={fDiamond.symmetry} onChange={e => setFDiamond({ ...fDiamond, symmetry: e.target.value })} className={inputClass}>
                      {DIAMOND_GRADES.map(g => <option key={g} value={g}>{g || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Fluorescence</label>
                    <Select value={fDiamond.fluorescence} onChange={e => setFDiamond({ ...fDiamond, fluorescence: e.target.value })} className={inputClass}>
                      {DIAMOND_FLUORESCENCE.map(f => <option key={f} value={f}>{f || "–"}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className={labelClass}>Measurements</label>
                    <input value={fDiamond.measurements} onChange={e => setFDiamond({ ...fDiamond, measurements: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label className={labelClass}>Rap / ct ($)</label>
                    <input type="number" step="any" value={fDiamond.rapPrice} onChange={e => setFDiamond({ ...fDiamond, rapPrice: e.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label className={labelClass}>Rap Disc (%)</label>
                    <input type="number" step="any" value={fDiamond.rapDiscount} onChange={e => setFDiamond({ ...fDiamond, rapDiscount: e.target.value })} className={inputClass} />
                  </div>
                  <div className="col-span-2 sm:col-span-4">
                    <label className={labelClass}>Notes</label>
                    <input value={fDiamond.notes} onChange={e => setFDiamond({ ...fDiamond, notes: e.target.value })} className={inputClass} />
                  </div>
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button onClick={saveEdit} disabled={saving}
                className="px-4 py-2 bg-blue-600 text-white rounded text-sm hover:bg-blue-700 disabled:opacity-50">
                {saving ? "Saving..." : "Save Changes"}
              </button>
              <button onClick={() => setEditing(false)} disabled={saving}
                className="px-4 py-2 border border-gray-300 text-gray-600 rounded text-sm hover:bg-gray-50">Cancel</button>
            </div>
          </div>
        )}

        {/* Transaction History */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          {/* Toolbar */}
          <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200 bg-gray-50">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-gray-700">Transaction History</h2>
              <span className="text-xs text-gray-400">({sorted.length})</span>
            </div>
            <div className="flex items-center gap-2">
              {(["All", "Purchase", "Invoice", "Memo", "Transfer"] as const).map(t => (
                <button key={t} onClick={() => setFilterType(t)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${filterType === t ? "bg-gray-800 text-white" : "bg-white border border-gray-200 text-gray-600 hover:bg-gray-50"}`}>
                  {t}
                </button>
              ))}
            </div>
          </div>

          {sorted.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-sm">No transactions yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-100">
                <thead className="bg-gray-50">
                  <tr>
                    <th onClick={() => handleSort("date")} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase cursor-pointer select-none whitespace-nowrap">
                      Date <SortIcon col="date" />
                    </th>
                    <th onClick={() => handleSort("type")} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase cursor-pointer select-none">
                      Type <SortIcon col="type" />
                    </th>
                    <th onClick={() => handleSort("party")} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase cursor-pointer select-none">
                      Party <SortIcon col="party" />
                    </th>
                    <th onClick={() => handleSort("weight")} className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase cursor-pointer select-none">
                      Weight <SortIcon col="weight" />
                    </th>
                    <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase select-none">
                      Price/Unit
                    </th>
                    <th onClick={() => handleSort("amount")} className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase cursor-pointer select-none">
                      Total <SortIcon col="amount" />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {sorted.map(tx => (
                    <tr key={tx.id}
                      className="hover:bg-gray-50 cursor-pointer"
                      onClick={() => router.push(tx.docRoute)}>
                      <td className="px-4 py-3 text-sm text-gray-500 whitespace-nowrap">
                        {tx.type === "Purchase" || tx.type === "Invoice" || tx.type === "Memo" ? formatPurchaseDate(tx.date) : format(new Date(tx.date), "MMM d, yyyy")}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${typeColors[tx.type]}`}>
                          <span>{tx.direction === "IN" ? "▲" : "▼"}</span>
                          {tx.type}
                        </span>
                        {tx.status && (
                          <span className={`ml-1.5 text-xs ${memoStatusColors[tx.status] || "text-gray-400"}`}>{tx.status}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm">
                        <span
                          onClick={e => { e.stopPropagation(); router.push(tx.partyRoute) }}
                          className="text-gray-900 hover:text-blue-600 hover:underline cursor-pointer">
                          {tx.party}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-sm text-gray-700 whitespace-nowrap">
                        <span className={tx.direction === "IN" ? "text-amber-600" : "text-blue-600"}>
                          {tx.direction === "IN" ? "+" : "−"}{tx.weight.toFixed(3)} {unit}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-sm text-gray-700 whitespace-nowrap">
                        ${tx.costPerUnit.toFixed(2)}/{unit}
                      </td>
                      <td className="px-4 py-3 text-right text-sm font-semibold text-gray-800 whitespace-nowrap">
                        ${tx.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-gray-50 border-t-2 border-gray-200">
                  <tr>
                    <td colSpan={3} className="px-4 py-3 text-xs font-medium text-gray-500 uppercase">Totals (filtered)</td>
                    <td className="px-4 py-3 text-right text-sm font-bold text-gray-700">
                      {totalIn > 0 && <div className="text-amber-600">+{totalIn.toFixed(3)} {unit}</div>}
                      {totalOut > 0 && <div className="text-blue-600">−{totalOut.toFixed(3)} {unit}</div>}
                    </td>
                    <td />
                    <td className="px-4 py-3 text-right text-sm font-bold text-gray-700">
                      ${filtered.reduce((s, t) => s + t.amount, 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
