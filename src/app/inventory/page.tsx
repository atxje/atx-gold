"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useRouter } from "next/navigation"
import { Navbar } from "@/components/navbar"
import { PageNav } from "@/components/page-nav"
import { Select } from "@/components/select"

interface DiamondDetails {
  id: string
  shape: string | null
  caratWeight: number | null
  color: string | null
  clarity: string | null
  lab: string | null
  certNumber: string | null
  cutGrade: string | null
  polish: string | null
  symmetry: string | null
  fluorescence: string | null
  measurements: string | null
  costPerCarat: number | null
  rapPrice: number | null
  rapDiscount: number | null
  notes: string | null
}

interface JewelryDetails {
  id: string
  metal: string | null
  brand: string | null
  mainStone: string | null
  size?: string | null
  papers?: boolean
  costPerGram: number | null
}

interface InventoryItem {
  id: string
  itemCode: string | null
  name: string
  category: string
  subcategory: string
  weightUnit: string
  totalWeight: number
  availableWeight: number
  totalCost: number
  soldWeight: number
  soldValue: number
  totalProfit: number
  askingPrice: number
  quantity: number
  status: "ON_STOCK" | "OUT_ON_MEMO"
  createdAt?: string
  memoWeight?: number   // out on active memos right now
  memoQuantity?: number
  purchases: { id: string }[]
  diamondDetails: DiamondDetails | null
  jewelryDetails: JewelryDetails | null
  watchDetails: { brand: string | null; referenceNumber: string | null; serialNumber: string | null; caseMetal: string | null; caseSizeMM: string | null; box: boolean; paperwork: boolean } | null
}

const unitLabels: Record<string, string> = { GRAM: "g", TROY_OZ: "oz", CARAT: "ct" }

// Grams per troy ounce
const GRAMS_PER_TROY_OZ = 31.1035

// Scrap gold: purity × 98% pay rate
const GOLD_SCRAP_PURITY: Record<string, number> = {
  "10K": 0.395, "14K": 0.565, "18K": 0.73, "21K+": 0.85, "22K": 0.9, "24K": 0.99, "Mixed W/D": 0.565,
}
const GOLD_SCRAP_PAY_RATE = 0.98

// Resolve scrap-gold purity by exact subcategory, falling back to the karat token
// in the name (e.g. "Mixed W/D 14K" → 14K) so karat variants work automatically.
function karatPurity(subcategory: string, map: Record<string, number>): number | undefined {
  if (map[subcategory] !== undefined) return map[subcategory]
  const m = subcategory.match(/(\d{1,2})\s*K/i)
  if (!m) return undefined
  const karat = `${m[1]}K`
  return map[karat] ?? map[`${karat}+`]
}

// Scrap silver: 92.5% purity × 91.5% pay rate
const SILVER_SCRAP_PURITY: Record<string, number> = {
  "Sterling Jewelry": 0.925, "Silverware": 0.925,
}
const SILVER_SCRAP_PAY_RATE = 0.915

// Coins/bars are logged with their NET pure-metal weight in troy oz, so melt is
// simply weight × spot (full spot, no per-coin purity table needed).

// Platinum scrap: PT950 jewelry × pay rate
const PLATINUM_SCRAP_PAY_RATE = 0.9

// Jewelry metal — same scrap rates as gold/silver scrap
const JEWELRY_METAL_INFO: Record<string, { metal: "gold" | "silver" | "platinum"; purity: number; payRate: number }> = {
  "10K": { metal: "gold", purity: 0.395, payRate: GOLD_SCRAP_PAY_RATE },
  "14K": { metal: "gold", purity: 0.565, payRate: GOLD_SCRAP_PAY_RATE },
  "18K": { metal: "gold", purity: 0.73, payRate: GOLD_SCRAP_PAY_RATE },
  "Plat": { metal: "platinum", purity: 0.95, payRate: PLATINUM_SCRAP_PAY_RATE },
  "Sterling": { metal: "silver", purity: 0.925, payRate: SILVER_SCRAP_PAY_RATE },
}

// An item counts as in-stock if it has remaining weight, or — for unit-priced
// items like watches that carry no weight — if it hasn't been sold yet.
function hasStock(i: InventoryItem): boolean {
  if (i.totalWeight - i.soldWeight > 0.0005) return true
  return i.totalWeight <= 0.0005 && i.soldValue <= 0.0005 && i.totalCost > 0
}

export default function InventoryPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const [items, setItems] = useState<InventoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editingAsk, setEditingAsk] = useState<string | null>(null)
  const [askValue, setAskValue] = useState("")
  const [filterCats, setFilterCats] = useState<Set<string>>(new Set())
  const [allFilterChips, setAllFilterChips] = useState<{ label: string; key: string }[]>([])
  const [diamondCategoryNames, setDiamondCategoryNames] = useState<Set<string>>(new Set())
  const [jewelryCategoryNames, setJewelryCategoryNames] = useState<Set<string>>(new Set())
  const [watchCategoryNames, setWatchCategoryNames] = useState<Set<string>>(new Set())
  const [goldCategoryNames, setGoldCategoryNames] = useState<Set<string>>(new Set())
  const [silverCategoryNames, setSilverCategoryNames] = useState<Set<string>>(new Set())
  const [platinumCategoryNames, setPlatinumCategoryNames] = useState<Set<string>>(new Set())
  const [diamondSubcatKeys, setDiamondSubcatKeys] = useState<Set<string>>(new Set())
  const [showSold, setShowSold] = useState(false)
  const [search, setSearch] = useState("")
  // Extra filters and sort (remembered on this device)
  const [fStatus, setFStatus] = useState("")   // "" | STOCK | PART | OUT
  const [fMetal, setFMetal] = useState("")
  const [fBrand, setFBrand] = useState("")
  const [fCost, setFCost] = useState("")       // "" | NONE | HAS
  const [fPapers, setFPapers] = useState(false)
  const [sortBy, setSortBy] = useState("")
  // Sorting by double-clicking a column heading (takes over from "Sort by")
  const [colSort, setColSort] = useState<{ col: string; dir: 1 | -1 } | null>(null)
  const lastTap = React.useRef<{ col: string; at: number }>({ col: "", at: 0 })
  const lastSortAt = React.useRef(0)
  useEffect(() => {
    try { const s = localStorage.getItem("inventorySort"); if (s) setSortBy(s) } catch { /* not available */ }
  }, [])
  function chooseSort(v: string) {
    setColSort(null)
    setSortBy(v)
    try { localStorage.setItem("inventorySort", v) } catch { /* not available */ }
  }
  const [spotPrices, setSpotPrices] = useState<{ gold: number; silver: number; platinum: number; timestamp: string } | null>(null)
  const [spotLoading, setSpotLoading] = useState(false)

  async function fetchSpotPrices() {
    setSpotLoading(true)
    try {
      const res = await fetch("/api/spot-prices")
      if (res.ok) setSpotPrices(await res.json())
    } catch { /* ignore */ }
    finally { setSpotLoading(false) }
  }

  function meltValue(item: InventoryItem): number | null {
    if (!spotPrices) return null
    const weight = item.availableWeight
    if (weight <= 0) return null

    if (goldCategoryNames.has(item.category)) {
      // Scrap gold (grams = gross karat weight): purity × pay rate × spot per gram
      const scrapPurity = karatPurity(item.subcategory, GOLD_SCRAP_PURITY)
      if (scrapPurity !== undefined && scrapPurity > 0 && item.weightUnit === "GRAM") {
        const spotPerGram = spotPrices.gold / GRAMS_PER_TROY_OZ
        return weight * scrapPurity * GOLD_SCRAP_PAY_RATE * spotPerGram
      }
      // Coins/bars logged in troy oz: weight is already the NET pure-gold content → full spot
      if (item.weightUnit === "TROY_OZ") {
        return weight * spotPrices.gold
      }
    }

    if (silverCategoryNames.has(item.category)) {
      // Scrap silver (grams = gross weight): purity × pay rate × spot per gram
      const scrapPurity = SILVER_SCRAP_PURITY[item.subcategory]
      if (scrapPurity !== undefined && item.weightUnit === "GRAM") {
        const spotPerGram = spotPrices.silver / GRAMS_PER_TROY_OZ
        return weight * scrapPurity * SILVER_SCRAP_PAY_RATE * spotPerGram
      }
      // Coins/bars logged in troy oz: weight is already the NET pure-silver content → full spot
      if (item.weightUnit === "TROY_OZ") {
        return weight * spotPrices.silver
      }
    }

    if (platinumCategoryNames.has(item.category)) {
      // Coins/bars logged in troy oz: weight is already the NET pure-platinum content → full spot
      if (item.weightUnit === "TROY_OZ") {
        return weight * spotPrices.platinum
      }
    }

    // Jewelry — same scrap formula based on metal type
    if (item.jewelryDetails?.metal) {
      const jm = JEWELRY_METAL_INFO[item.jewelryDetails.metal]
      if (jm && jm.purity > 0) {
        const spot = jm.metal === "gold" ? spotPrices.gold : jm.metal === "silver" ? spotPrices.silver : spotPrices.platinum
        const spotPerGram = spot / GRAMS_PER_TROY_OZ
        return weight * jm.purity * jm.payRate * spotPerGram
      }
    }

    return null
  }

  useEffect(() => {
    if (status === "unauthenticated") router.push("/login")
  }, [status, router])

  useEffect(() => {
    if (session) {
      fetchItems()
      fetch("/api/categories").then(r => r.ok ? r.json() : []).then((cats: { name: string; metalType: string; subcategories: { name: string }[] }[]) => {
        const dCats = cats.filter(c => c.metalType === "DIAMOND")
        setDiamondCategoryNames(new Set(dCats.map(c => c.name)))
        const jCats = cats.filter(c => c.metalType === "JEWELRY")
        setJewelryCategoryNames(new Set(jCats.map(c => c.name)))
        const wCats = cats.filter(c => c.metalType === "WATCH")
        setWatchCategoryNames(new Set(wCats.map(c => c.name)))
        setGoldCategoryNames(new Set(cats.filter(c => c.metalType === "GOLD").map(c => c.name)))
        setSilverCategoryNames(new Set(cats.filter(c => c.metalType === "SILVER").map(c => c.name)))
        setPlatinumCategoryNames(new Set(cats.filter(c => c.metalType === "PLATINUM").map(c => c.name)))
        // Build filter chips: non-diamond as-is, diamonds split into "Single Diamond" and "Mixed/Parcels"
        const chips: { label: string; key: string }[] = []
        const dSubKeys = new Set<string>()
        for (const cat of cats) {
          if (cat.metalType === "DIAMOND") {
            const singleSub = cat.subcategories.find(s => s.name.toLowerCase().includes("single"))
            if (singleSub) {
              const key = `${cat.name}::single`
              chips.push({ label: singleSub.name, key })
              dSubKeys.add(key)
            }
            const hasOthers = cat.subcategories.some(s => !s.name.toLowerCase().includes("single"))
            if (hasOthers) {
              const key = `${cat.name}::other`
              chips.push({ label: "Mixed/Parcels", key })
              dSubKeys.add(key)
            }
          } else {
            chips.push({ label: cat.name, key: cat.name })
          }
        }
        setAllFilterChips(chips)
        setDiamondSubcatKeys(dSubKeys)
      })
    }
  }, [session])

  async function fetchItems() {
    setLoading(true)
    const res = await fetch("/api/inventory")
    if (res.ok) setItems(await res.json())
    setLoading(false)
  }

  async function saveAskingPrice(item: InventoryItem) {
    const val = parseFloat(askValue)
    if (isNaN(val) || val < 0) { setEditingAsk(null); return }
    await fetch(`/api/inventory/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ askingPrice: val }),
    })
    setItems(items.map(i => i.id === item.id ? { ...i, askingPrice: val } : i))
    setEditingAsk(null)
  }

  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  function toggleAll() {
    const visible = activeItems // what's on screen after search / filters
    setSelected(prev => prev.size === visible.length ? new Set() : new Set(visible.map(i => i.id)))
  }

  function navigate(path: string) {
    const ids = Array.from(selected).join(",")
    router.push(`${path}?items=${ids}`)
  }

  const allActive = showSold ? items : items.filter(hasStock)

  // Build chip list: DB chips + any inventory categories not in DB
  const chipKeys = new Set(allFilterChips.map(c => c.key))
  const extraChips = Array.from(new Set(items.map(i => i.category))).filter(cat => !chipKeys.has(cat) && !diamondCategoryNames.has(cat)).map(cat => ({ label: cat, key: cat }))
  const uniqueChips = [...allFilterChips, ...extraChips]

  function toggleCatFilter(key: string) {
    setFilterCats(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  function itemMatchesFilter(i: InventoryItem): boolean {
    for (const key of filterCats) {
      if (diamondSubcatKeys.has(key)) {
        const [cat, type] = key.split("::")
        if (i.category !== cat) continue
        const isSingle = i.subcategory.toLowerCase().includes("single")
        if (type === "single" && isSingle) return true
        if (type === "other" && !isSingle) return true
      } else {
        if (i.category === key) return true
      }
    }
    return false
  }

  // Search: every word typed must appear somewhere in the item's code, name,
  // category or details (metal, brand, stone, size, cert #, serial # …)
  const searchWords = search.toLowerCase().split(/\s+/).filter(Boolean)
  function itemMatchesSearch(i: InventoryItem): boolean {
    if (searchWords.length === 0) return true
    const d = i.diamondDetails, j = i.jewelryDetails, w = i.watchDetails
    const hay = [
      i.itemCode, i.name, i.category.replace(/_/g, " "), i.subcategory,
      d?.shape, d?.caratWeight != null ? `${d.caratWeight}ct` : null, d?.color, d?.clarity, d?.lab, d?.certNumber,
      j?.metal, j?.brand, j?.mainStone, j?.size, (j as { description?: string | null } | null)?.description,
      w?.brand, w?.referenceNumber, w?.serialNumber, w?.caseMetal,
    ].filter(Boolean).join(" ").toLowerCase()
    return searchWords.every(word => hay.includes(word))
  }

  // ---- Extra filters
  const onHandOf = (i: InventoryItem) => Math.max(0, i.totalWeight - i.soldWeight)
  const partOnMemo = (i: InventoryItem) => i.status === "ON_STOCK" && ((i.memoWeight ?? 0) > 0.0005 || (i.memoQuantity ?? 0) > 0)
  // Metal of a piece of jewelry / watch case, or the karat in a parcel's name (e.g. "14K")
  function metalOf(i: InventoryItem): string {
    if (i.jewelryDetails?.metal) return i.jewelryDetails.metal
    if (i.watchDetails?.caseMetal) return i.watchDetails.caseMetal
    const k = `${i.subcategory} ${i.name}`.match(/\b(\d{1,2})\s*K\b/i)
    if (k) return `${k[1]}K`
    if (/sterling/i.test(i.subcategory)) return "Sterling"
    if (/\bplat/i.test(`${i.subcategory} ${i.category}`)) return "Plat"
    return ""
  }
  const brandOf = (i: InventoryItem) => i.jewelryDetails?.brand || i.watchDetails?.brand || ""
  const metalOptions = Array.from(new Set(allActive.map(metalOf).filter(Boolean))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const brandOptions = Array.from(new Set(allActive.map(brandOf).filter(Boolean))).sort((a, b) => a.localeCompare(b))
  function itemMatchesExtra(i: InventoryItem): boolean {
    if (fStatus === "STOCK" && (i.status !== "ON_STOCK" || partOnMemo(i))) return false
    if (fStatus === "PART" && !partOnMemo(i)) return false
    if (fStatus === "OUT" && i.status !== "OUT_ON_MEMO") return false
    if (fMetal && metalOf(i) !== fMetal) return false
    if (fBrand && brandOf(i) !== fBrand) return false
    if (fCost === "NONE" && i.totalCost > 0.005) return false
    if (fCost === "HAS" && !(i.totalCost > 0.005)) return false
    if (fPapers && !(i.jewelryDetails?.papers || i.watchDetails?.paperwork)) return false
    return true
  }
  const extraCount = [fStatus, fMetal, fBrand, fCost, fPapers ? "x" : ""].filter(Boolean).length
  function clearExtra() { setFStatus(""); setFMetal(""); setFBrand(""); setFCost(""); setFPapers(false) }

  // ---- Sort (applies within each category's table)
  const perUnit = (i: InventoryItem) => onHandOf(i) > 0 ? i.totalCost / onHandOf(i) : 0
  const added = (i: InventoryItem) => i.createdAt ? new Date(i.createdAt).getTime() : 0
  const label = (i: InventoryItem) => i.itemCode || i.name
  const SORTS: Record<string, (a: InventoryItem, b: InventoryItem) => number> = {
    name: (a, b) => label(a).localeCompare(label(b), undefined, { numeric: true }),
    newest: (a, b) => added(b) - added(a),
    oldest: (a, b) => added(a) - added(b),
    weightHigh: (a, b) => onHandOf(b) - onHandOf(a),
    weightLow: (a, b) => onHandOf(a) - onHandOf(b),
    costHigh: (a, b) => b.totalCost - a.totalCost,
    costLow: (a, b) => a.totalCost - b.totalCost,
    perUnitHigh: (a, b) => perUnit(b) - perUnit(a),
    perUnitLow: (a, b) => perUnit(a) - perUnit(b),
    askHigh: (a, b) => b.askingPrice - a.askingPrice,
  }
  // Column headings: what each one sorts by. Text columns start A → Z,
  // number columns start high → low; double-clicking again reverses.
  const text = (v: string | null | undefined) => (v || "").toLowerCase()
  const COLS: Record<string, { get: (i: InventoryItem) => string | number; text?: boolean }> = {
    "Item": { get: i => text(label(i)), text: true },
    "Qty": { get: i => i.quantity },
    "Total": { get: onHandOf }, "Weight": { get: onHandOf }, "Ct": { get: onHandOf },
    "Office": { get: i => i.availableWeight },
    "Memo": { get: i => Math.max(0, onHandOf(i) - i.availableWeight) },
    "Avg/Unit": { get: perUnit }, "$/g": { get: perUnit }, "$/ct": { get: perUnit },
    "Cost": { get: i => i.totalCost },
    "Melt": { get: i => meltValue(i) ?? -1 },
    "Melt/Unit": { get: i => { const m = meltValue(i); return m !== null && onHandOf(i) > 0 ? m / onHandOf(i) : -1 } },
    "Sold": { get: i => i.soldWeight },
    "Revenue": { get: i => i.soldValue },
    "Profit": { get: i => i.totalProfit },
    "Ask": { get: i => i.askingPrice }, "Ask/g": { get: i => i.askingPrice }, "Ask/ct": { get: i => i.askingPrice },
    "Status": { get: i => i.status === "OUT_ON_MEMO" ? 2 : partOnMemo(i) ? 1 : 0 },
    "Metal": { get: i => text(metalOf(i)), text: true },
    "Brand": { get: i => text(brandOf(i)), text: true },
    "Stone": { get: i => text(i.jewelryDetails?.mainStone), text: true },
    "Size": { get: i => text(i.jewelryDetails?.size || i.watchDetails?.caseSizeMM), text: true },
    "Papers": { get: i => (i.jewelryDetails?.papers || i.watchDetails?.paperwork) ? 1 : 0 },
    "Box": { get: i => i.watchDetails?.box ? 1 : 0 },
    "Ref #": { get: i => text(i.watchDetails?.referenceNumber), text: true },
    "Serial #": { get: i => text(i.watchDetails?.serialNumber), text: true },
    "Shape": { get: i => text(i.diamondDetails?.shape), text: true },
    "Color": { get: i => text(i.diamondDetails?.color), text: true },
    "Clarity": { get: i => text(i.diamondDetails?.clarity), text: true },
    "Cut": { get: i => text(i.diamondDetails?.cutGrade), text: true },
    "Lab / Cert": { get: i => text(`${i.diamondDetails?.lab || ""} ${i.diamondDetails?.certNumber || ""}`.trim()), text: true },
  }
  function sortByColumn(col: string) {
    if (!COLS[col]) return
    // A double-click and a double-tap can both report the same gesture
    const now = Date.now()
    if (now - lastSortAt.current < 400) return
    lastSortAt.current = now
    setColSort(prev => prev?.col === col ? { col, dir: prev.dir === 1 ? -1 : 1 } : { col, dir: COLS[col].text ? 1 : -1 })
  }
  // Spread onto a <th>: double-click (or double-tap on iPad) sorts by it
  const sortProps = (col: string) => ({
    onDoubleClick: () => sortByColumn(col),
    onTouchEnd: () => {
      const now = Date.now()
      if (lastTap.current.col === col && now - lastTap.current.at < 350) sortByColumn(col)
      lastTap.current = { col, at: now }
    },
    title: "Double-click to sort",
    style: { cursor: "pointer", userSelect: "none" as const, touchAction: "manipulation" as const },
  })
  const sortMark = (col: string) => colSort?.col === col
    ? <span className="ml-1 text-blue-600">{colSort.dir === 1 ? "▲" : "▼"}</span> : null

  function sorted(list: InventoryItem[]): InventoryItem[] {
    if (colSort && COLS[colSort.col]) {
      const { get, text: isText } = COLS[colSort.col]
      return [...list].sort((a, b) => {
        const x = get(a), y = get(b)
        // Blanks always go to the bottom, whichever direction
        if (isText) {
          if (!x && y) return 1
          if (x && !y) return -1
          return String(x).localeCompare(String(y), undefined, { numeric: true }) * colSort.dir
        }
        return ((x as number) - (y as number)) * colSort.dir
      })
    }
    return SORTS[sortBy] ? [...list].sort(SORTS[sortBy]) : list
  }

  const isFiltered = filterCats.size > 0
  const activeItems = sorted((isFiltered ? allActive.filter(itemMatchesFilter) : allActive).filter(itemMatchesSearch).filter(itemMatchesExtra))
  const filteredAll = (isFiltered ? items.filter(itemMatchesFilter) : items).filter(itemMatchesSearch).filter(itemMatchesExtra)
  const totalCost = activeItems.reduce((s, i) => s + i.totalCost, 0)

  // Group items by category
  type SectionType = "metal" | "jewelry" | "watch" | "diamond" | "other"
  function getSectionType(category: string): SectionType {
    if (diamondCategoryNames.has(category)) return "diamond"
    if (jewelryCategoryNames.has(category)) return "jewelry"
    if (watchCategoryNames.has(category)) return "watch"
    if (goldCategoryNames.has(category) || silverCategoryNames.has(category)) return "metal"
    return "other"
  }

  const categoryGroups: { category: string; type: SectionType; items: InventoryItem[] }[] = []
  const catGroupMap = new Map<string, InventoryItem[]>()
  for (const item of activeItems) {
    if (!catGroupMap.has(item.category)) catGroupMap.set(item.category, [])
    catGroupMap.get(item.category)!.push(item)
  }
  // Sort: metals first, then jewelry, watches, diamonds, other
  const typeOrder: Record<SectionType, number> = { metal: 0, jewelry: 1, watch: 2, diamond: 3, other: 4 }
  for (const [category, items] of catGroupMap) {
    categoryGroups.push({ category, type: getSectionType(category), items })
  }
  categoryGroups.sort((a, b) => typeOrder[a.type] - typeOrder[b.type] || a.category.localeCompare(b.category))

  // Partition by type so all categories of the same type share one table (aligned columns)
  const typeGroupsMap = new Map<SectionType, { category: string; items: InventoryItem[] }[]>()
  for (const g of categoryGroups) {
    if (!typeGroupsMap.has(g.type)) typeGroupsMap.set(g.type, [])
    typeGroupsMap.get(g.type)!.push({ category: g.category, items: g.items })
  }
  const typeGroups: { type: SectionType; groups: { category: string; items: InventoryItem[] }[] }[] = []
  for (const t of ["metal", "jewelry", "watch", "diamond", "other"] as SectionType[]) {
    const groups = typeGroupsMap.get(t)
    if (groups && groups.length) typeGroups.push({ type: t, groups })
  }

  const totalSoldValue = filteredAll.reduce((s, i) => s + i.soldValue, 0)
  const totalProfit = filteredAll.reduce((s, i) => s + i.totalProfit, 0)

  if (status === "loading" || !session) {
    return <div className="min-h-screen flex items-center justify-center">Loading...</div>
  }

  const askCell = (item: InventoryItem, unit: string) => (
    editingAsk === item.id ? (
      <input
        type="number"
        step="0.01"
        className="w-20 text-right border rounded px-1 py-0.5 text-sm"
        value={askValue}
        onChange={e => setAskValue(e.target.value)}
        onBlur={() => saveAskingPrice(item)}
        onKeyDown={e => { if (e.key === "Enter") saveAskingPrice(item); if (e.key === "Escape") setEditingAsk(null) }}
        autoFocus
      />
    ) : (
      <span
        className="cursor-pointer hover:text-blue-600"
        onClick={() => { setEditingAsk(item.id); setAskValue(item.askingPrice > 0 ? item.askingPrice.toString() : "") }}
      >
        {item.askingPrice > 0 ? `$${item.askingPrice.toFixed(2)}/${unit}` : "—"}
      </span>
    )
  )

  return (
    <div className="min-h-screen bg-gray-50">
      <Navbar />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <PageNav links={[{ label: "Purchases", href: "/purchases" }, { label: "Stock Documents", href: "/documents" }]} />
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">Inventory</h1>
          <div className="flex items-center gap-3">
            {selected.size > 0 ? (
              <>
                <span className="text-sm text-gray-500">{selected.size} selected</span>
                <button onClick={() => navigate("/documents/invoices/new")}
                  className="px-3 py-2 bg-blue-600 text-white rounded-md text-sm font-medium hover:bg-blue-700">
                  + Invoice
                </button>
                <button onClick={() => navigate("/documents/memos/new")}
                  className="px-3 py-2 bg-indigo-600 text-white rounded-md text-sm font-medium hover:bg-indigo-700">
                  + Memo
                </button>
                <button onClick={() => navigate("/inventory/mix")}
                  className="px-3 py-2 bg-gray-600 text-white rounded-md text-sm font-medium hover:bg-gray-700">
                  Mix / Split
                </button>
                <button onClick={() => setSelected(new Set())}
                  className="px-3 py-2 border border-gray-300 text-gray-600 rounded-md text-sm hover:bg-gray-50">
                  Clear
                </button>
              </>
            ) : (
              <>
                <button onClick={fetchSpotPrices} disabled={spotLoading}
                  className="px-4 py-2 bg-amber-600 text-white rounded-md hover:bg-amber-700 text-sm disabled:opacity-50"
                  title={spotPrices ? `Gold: $${spotPrices.gold.toFixed(2)}/oz | Silver: $${spotPrices.silver.toFixed(2)}/oz` : ""}>
                  {spotLoading ? "Loading..." : spotPrices
                    ? `Au $${spotPrices.gold.toFixed(0)} · Ag $${spotPrices.silver.toFixed(2)}`
                    : "Fetch Spot Prices"}
                </button>
                <Link href="/inventory/mix" className="px-4 py-2 bg-gray-600 text-white rounded-md hover:bg-gray-700 text-sm">
                  Mix / Split
                </Link>
                <Link href="/purchases/new" className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 text-sm">
                  + Record Purchase
                </Link>
                <Link href="/documents/invoices/new" className="px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 text-sm">
                  + Record Invoice
                </Link>
                <Link href="/documents/memos/new" className="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 text-sm">
                  + Record Memo Out
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div className="bg-white rounded-lg shadow p-4">
            <div className="text-2xl font-bold">{activeItems.length}</div>
            <div className="text-sm text-gray-500">Item Types</div>
          </div>
          <div className="bg-orange-50 rounded-lg shadow p-4">
            <div className="text-2xl font-bold text-orange-600">
              ${totalCost.toLocaleString("en-US", { minimumFractionDigits: 2 })}
            </div>
            <div className="text-sm text-orange-600">Total Cost</div>
          </div>
          <div className="bg-blue-50 rounded-lg shadow p-4">
            <div className="text-2xl font-bold text-blue-600">
              ${totalSoldValue.toLocaleString("en-US", { minimumFractionDigits: 2 })}
            </div>
            <div className="text-sm text-blue-600">Total Sold</div>
          </div>
          <div className={`rounded-lg shadow p-4 ${totalProfit >= 0 ? "bg-green-50" : "bg-red-50"}`}>
            <div className={`text-2xl font-bold ${totalProfit >= 0 ? "text-green-600" : "text-red-600"}`}>
              ${totalProfit.toLocaleString("en-US", { minimumFractionDigits: 2 })}
            </div>
            <div className={`text-sm ${totalProfit >= 0 ? "text-green-600" : "text-red-600"}`}>Total Profit</div>
          </div>
        </div>

        {/* Search */}
        <div className="flex items-center gap-3 mb-4">
          <input type="search" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search inventory — code, name, brand, metal, stone, cert #, serial #…"
            className="block w-full max-w-xl px-3 py-2 border border-gray-300 rounded-md text-sm text-gray-900 bg-white placeholder:text-gray-400 focus:outline-none focus:ring-blue-500 focus:border-blue-500" />
          {(search || extraCount > 0) && (
            <span className="text-sm text-gray-500 whitespace-nowrap">
              {activeItems.length} found
              {search && <button onClick={() => setSearch("")} className="ml-2 text-blue-600 hover:underline">Clear</button>}
            </span>
          )}
        </div>

        {/* Category Filters */}
        {!loading && uniqueChips.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 mb-6">
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wide mr-1">Filter:</span>
            <button
              onClick={() => setFilterCats(new Set())}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                !isFiltered
                  ? "bg-gray-800 text-white"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              All
            </button>
            {uniqueChips.map(chip => (
              <button
                key={chip.key}
                onClick={() => toggleCatFilter(chip.key)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  filterCats.has(chip.key)
                    ? "bg-blue-600 text-white"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
              >
                {chip.label}
              </button>
            ))}
            <div className="ml-auto">
              <label className="flex items-center gap-1.5 cursor-pointer text-xs text-gray-500">
                <input type="checkbox" checked={showSold} onChange={() => setShowSold(v => !v)}
                  className="w-3.5 h-3.5 rounded border-gray-300 text-blue-600" />
                Show sold
              </label>
            </div>
          </div>
        )}

        {/* More filters + sort */}
        {!loading && items.length > 0 && (() => {
          const sel = "block w-full px-2.5 py-1.5 border border-gray-300 rounded-md text-sm text-gray-900 bg-white"
          const lab = "block text-[11px] font-medium text-gray-500 uppercase tracking-wide mb-1"
          return (
            <div className="flex flex-wrap items-end gap-3 mb-6 -mt-2">
              <div className="w-40">
                <label className={lab}>Status</label>
                <Select value={fStatus} onChange={e => setFStatus(e.target.value)} className={sel}>
                  <option value="">Any status</option>
                  <option value="STOCK">On stock (all here)</option>
                  <option value="PART">Part on memo</option>
                  <option value="OUT">Out on memo</option>
                </Select>
              </div>
              {metalOptions.length > 0 && (
                <div className="w-32">
                  <label className={lab}>Metal</label>
                  <Select value={fMetal} onChange={e => setFMetal(e.target.value)} className={sel}>
                    <option value="">Any metal</option>
                    {metalOptions.map(m => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </div>
              )}
              {brandOptions.length > 0 && (
                <div className="w-40">
                  <label className={lab}>Brand</label>
                  <Select value={fBrand} onChange={e => setFBrand(e.target.value)} className={sel}>
                    <option value="">Any brand</option>
                    {brandOptions.map(b => <option key={b} value={b}>{b}</option>)}
                  </Select>
                </div>
              )}
              <div className="w-36">
                <label className={lab}>Cost</label>
                <Select value={fCost} onChange={e => setFCost(e.target.value)} className={sel}>
                  <option value="">Any cost</option>
                  <option value="NONE">No cost yet</option>
                  <option value="HAS">Has a cost</option>
                </Select>
              </div>
              <label className="flex items-center gap-1.5 cursor-pointer text-sm text-gray-700 pb-1.5">
                <input type="checkbox" checked={fPapers} onChange={e => setFPapers(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600" />
                With papers
              </label>
              {extraCount > 0 && (
                <button onClick={clearExtra} className="pb-1.5 text-sm text-blue-600 hover:underline">
                  Clear {extraCount} filter{extraCount > 1 ? "s" : ""}
                </button>
              )}
              <div className="w-52 ml-auto">
                <label className={lab}>Sort by</label>
                <Select value={colSort ? "__col" : sortBy} onChange={e => { if (e.target.value !== "__col") chooseSort(e.target.value) }} className={sel}>
                  {colSort && <option value="__col">Column: {colSort.col} {colSort.dir === 1 ? "▲" : "▼"}</option>}
                  <option value="">Default order</option>
                  <option value="name">Code / name (A → Z)</option>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="weightHigh">Weight: high → low</option>
                  <option value="weightLow">Weight: low → high</option>
                  <option value="costHigh">Total cost: high → low</option>
                  <option value="costLow">Total cost: low → high</option>
                  <option value="perUnitHigh">Cost per unit: high → low</option>
                  <option value="perUnitLow">Cost per unit: low → high</option>
                  <option value="askHigh">Asking price: high → low</option>
                </Select>
              </div>
            </div>
          )
        })()}

        {loading ? (
          <div className="text-center py-8">Loading...</div>
        ) : items.length === 0 ? (
          <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
            No inventory yet.{" "}
            <Link href="/purchases/new" className="text-blue-600 hover:underline">Record your first purchase</Link>
          </div>
        ) : (search || extraCount > 0) && activeItems.length === 0 ? (
          <div className="bg-white rounded-lg shadow p-8 text-center text-gray-500">
            {search ? <>Nothing in inventory matches &ldquo;{search}&rdquo;{extraCount > 0 ? " with these filters" : ""}.</> : <>Nothing in inventory matches these filters.</>}
            {extraCount > 0 && <button onClick={clearExtra} className="ml-2 text-blue-600 hover:underline">Clear filters</button>}
          </div>
        ) : (
          <div className="space-y-6">
            {(() => {
              // Status follows the memos: nothing left here → "Out on Memo";
              // part of it out → "On Stock" with what's out shown underneath
              const statusBtn = (item: InventoryItem) => {
                const u = unitLabels[item.weightUnit] || "g"
                const out = [
                  (item.memoQuantity ?? 0) > 0 ? `${item.memoQuantity} pc` : "",
                  (item.memoWeight ?? 0) > 0.0005 ? `${Math.round((item.memoWeight ?? 0) * 1000) / 1000} ${u}` : "",
                ].filter(Boolean).join(" · ")
                return (
                  <div className="inline-flex flex-col items-center">
                    <span className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                      item.status === "ON_STOCK" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"
                    }`}>
                      {item.status === "ON_STOCK" ? "On Stock" : "Out on Memo"}
                    </span>
                    {item.status === "ON_STOCK" && out && (
                      <span className="mt-0.5 text-[11px] text-amber-700 whitespace-nowrap">{out} on memo</span>
                    )}
                  </div>
                )
              }
              const itemCheckbox = (item: InventoryItem) => (
                <input type="checkbox" checked={selected.has(item.id)}
                  onChange={() => toggleSelect(item.id)} onClick={e => e.stopPropagation()}
                  className="w-4 h-4 rounded border-gray-300 text-blue-600" />
              )
              const itemLink = (item: InventoryItem) => (
                <Link href={`/inventory/${item.id}`} className="text-sm font-medium text-blue-600 hover:text-blue-800">
                  {item.itemCode ? item.name : (item.subcategory || item.name)}
                </Link>
              )
              const profitCell = (item: InventoryItem) => {
                const pp = item.totalProfit >= 0
                return item.soldValue > 0
                  ? <span className={pp ? "text-green-600" : "text-red-600"}>{pp ? "+" : ""}${item.totalProfit.toFixed(2)}</span>
                  : "—"
              }
              const fmtMoney = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2 })

              const renderItemRow = (type: SectionType, item: InventoryItem) => {
                const unit = unitLabels[item.weightUnit] || "g"
                const currentWeight = item.totalWeight - item.soldWeight
                const onMemo = item.totalWeight - item.availableWeight - item.soldWeight

                if (type === "metal") {
                  const avgPerUnit = currentWeight > 0 ? item.totalCost / currentWeight : 0
                  const melt = meltValue(item)
                  return (
                    <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                      <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                      <td className="px-4 py-2">{itemLink(item)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-700">{currentWeight.toFixed(3)}{unit}</td>
                      <td className="px-4 py-2 text-right text-sm font-medium text-gray-900">{item.availableWeight.toFixed(3)}{unit}</td>
                      <td className="px-4 py-2 text-right text-sm text-amber-600">{onMemo > 0.0005 ? `${onMemo.toFixed(3)}${unit}` : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">${avgPerUnit.toFixed(2)}/{unit}</td>
                      <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                      {spotPrices && <td className="px-4 py-2 text-right text-sm font-medium text-amber-700">{melt !== null ? `$${fmtMoney(melt)}` : "—"}</td>}
                      {spotPrices && <td className="px-4 py-2 text-right text-sm font-medium text-amber-700">{melt !== null && currentWeight > 0 ? `$${(melt / currentWeight).toFixed(2)}/${unit}` : "—"}</td>}
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{item.soldWeight > 0 ? `${item.soldWeight.toFixed(3)}${unit}` : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                      <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                    </tr>
                  )
                }

                if (type === "jewelry") {
                  const jd = item.jewelryDetails
                  const costPerG = currentWeight > 0 ? item.totalCost / currentWeight : (jd?.costPerGram || 0)
                  const melt = meltValue(item)
                  return (
                    <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                      <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                      <td className="px-4 py-2">{itemLink(item)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{jd?.metal || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{jd?.brand || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{jd?.mainStone || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{jd?.size || "—"}</td>
                      <td className="px-3 py-2 text-center text-sm text-gray-700">{jd?.papers ? "Yes" : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm font-medium text-gray-900">{currentWeight.toFixed(2)}g</td>
                      <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                      {spotPrices && <td className="px-4 py-2 text-right text-sm font-medium text-amber-700">{melt !== null ? `$${fmtMoney(melt)}` : "—"}</td>}
                      <td className="px-4 py-2 text-right text-sm text-gray-500">${costPerG.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{askCell(item, "g")}</td>
                      <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                      <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                    </tr>
                  )
                }

                if (type === "watch") {
                  const wd = item.watchDetails
                  return (
                    <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                      <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                      <td className="px-4 py-2">{itemLink(item)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{wd?.brand || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{wd?.caseMetal || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{wd?.caseSizeMM || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{wd?.referenceNumber || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{wd?.serialNumber || "—"}</td>
                      <td className="px-3 py-2 text-center text-sm text-gray-700">{wd?.box ? "Yes" : "—"}</td>
                      <td className="px-3 py-2 text-center text-sm text-gray-700">{wd?.paperwork ? "Yes" : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{askCell(item, "ea")}</td>
                      <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                      <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                    </tr>
                  )
                }

                if (type === "diamond") {
                  const dd = item.diamondDetails
                  const costPerCt = currentWeight > 0 ? item.totalCost / currentWeight : (dd?.costPerCarat || 0)
                  return (
                    <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                      <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                      <td className="px-4 py-2">{itemLink(item)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-700">{dd?.shape || "—"}</td>
                      <td className="px-3 py-2 text-right text-sm font-medium text-gray-900">{dd?.caratWeight ? dd.caratWeight.toFixed(2) : currentWeight.toFixed(2)}</td>
                      <td className="px-3 py-2 text-center text-sm text-gray-700">{dd?.color || "—"}</td>
                      <td className="px-3 py-2 text-center text-sm text-gray-700">{dd?.clarity || "—"}</td>
                      <td className="px-3 py-2 text-center text-sm text-gray-700">{dd?.cutGrade || "—"}</td>
                      <td className="px-3 py-2 text-sm text-gray-600">{dd?.lab && dd.certNumber ? <span>{dd.lab} <span className="text-gray-400">{dd.certNumber}</span></span> : dd?.lab || "—"}</td>
                      <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">${costPerCt.toFixed(2)}</td>
                      <td className="px-4 py-2 text-right text-sm text-gray-500">{askCell(item, "ct")}</td>
                      <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                      <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                      <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                    </tr>
                  )
                }

                // other
                return (
                  <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                    <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                    <td className="px-4 py-2">{itemLink(item)}</td>
                    <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                    <td className="px-4 py-2 text-right text-sm text-gray-700">{currentWeight.toFixed(3)}{unit}</td>
                    <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                    <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                    <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                    <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                  </tr>
                )
              }

              const renderHeader = (type: SectionType, allItemsInType: InventoryItem[]) => {
                const typeCheckbox = (
                  <input type="checkbox"
                    checked={allItemsInType.length > 0 && allItemsInType.every(i => selected.has(i.id))}
                    onChange={() => {
                      const allSel = allItemsInType.every(i => selected.has(i.id))
                      setSelected(prev => { const n = new Set(prev); allItemsInType.forEach(i => allSel ? n.delete(i.id) : n.add(i.id)); return n })
                    }}
                    className="w-4 h-4 rounded border-gray-300 text-blue-600" />
                )
                if (type === "metal") return (
                  <tr>
                    <th className="px-4 py-2 w-8">{typeCheckbox}</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Total")}>Total{sortMark("Total")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Office")}>Office{sortMark("Office")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Memo")}>Memo{sortMark("Memo")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Avg/Unit")}>Avg/Unit{sortMark("Avg/Unit")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                    {spotPrices && <th className="px-4 py-2 text-right text-xs font-medium text-amber-600 uppercase" {...sortProps("Melt")}>Melt{sortMark("Melt")}</th>}
                    {spotPrices && <th className="px-4 py-2 text-right text-xs font-medium text-amber-600 uppercase" {...sortProps("Melt/Unit")}>Melt/Unit{sortMark("Melt/Unit")}</th>}
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Sold")}>Sold{sortMark("Sold")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                  </tr>
                )
                if (type === "jewelry") return (
                  <tr>
                    <th className="px-4 py-2 w-8">{typeCheckbox}</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Metal")}>Metal{sortMark("Metal")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Brand")}>Brand{sortMark("Brand")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Stone")}>Stone{sortMark("Stone")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Size")}>Size{sortMark("Size")}</th>
                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Papers")}>Papers{sortMark("Papers")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Weight")}>Weight{sortMark("Weight")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                    {spotPrices && <th className="px-4 py-2 text-right text-xs font-medium text-amber-600 uppercase" {...sortProps("Melt")}>Melt{sortMark("Melt")}</th>}
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("$/g")}>$/g{sortMark("$/g")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ask/g")}>Ask/g{sortMark("Ask/g")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                  </tr>
                )
                if (type === "watch") return (
                  <tr>
                    <th className="px-4 py-2 w-8">{typeCheckbox}</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Brand")}>Brand{sortMark("Brand")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Metal")}>Metal{sortMark("Metal")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Size")}>Size{sortMark("Size")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Ref #")}>Ref #{sortMark("Ref #")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Serial #")}>Serial #{sortMark("Serial #")}</th>
                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Box")}>Box{sortMark("Box")}</th>
                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Papers")}>Papers{sortMark("Papers")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ask")}>Ask{sortMark("Ask")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                  </tr>
                )
                if (type === "diamond") return (
                  <tr>
                    <th className="px-4 py-2 w-8">{typeCheckbox}</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Shape")}>Shape{sortMark("Shape")}</th>
                    <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ct")}>Ct{sortMark("Ct")}</th>
                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Color")}>Color{sortMark("Color")}</th>
                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Clarity")}>Clarity{sortMark("Clarity")}</th>
                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Cut")}>Cut{sortMark("Cut")}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Lab / Cert")}>Lab / Cert{sortMark("Lab / Cert")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("$/ct")}>$/ct{sortMark("$/ct")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ask/ct")}>Ask/ct{sortMark("Ask/ct")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                  </tr>
                )
                return (
                  <tr>
                    <th className="px-4 py-2 w-8">{typeCheckbox}</th>
                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Total")}>Total{sortMark("Total")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                  </tr>
                )
              }

              const typeLabels: Record<SectionType, string> = {
                metal: "Metals",
                jewelry: "Jewelry",
                watch: "Watches",
                diamond: "Diamonds",
                other: "Other",
              }

              // Metal + Jewelry combined table for column alignment
              // With spot: 14 cols. Without spot: 13 cols (metal gets spacer).
              // Left 7: cb, item, qty, c4, c5, c6, c7
              // Right from Cost: cost, [melt], c_pu1, c_pu2, rev, prof, stat
              const metalJewelryGroups = [
                ...(typeGroupsMap.get("metal") || []).map(g => ({ ...g, secType: "metal" as const })),
                ...(typeGroupsMap.get("jewelry") || []).map(g => ({ ...g, secType: "jewelry" as const })),
              ]

              // Watch + Diamond combined table for column alignment
              const watchDiamondGroups = [
                ...(typeGroupsMap.get("watch") || []).map(g => ({ ...g, secType: "watch" as const })),
                ...(typeGroupsMap.get("diamond") || []).map(g => ({ ...g, secType: "diamond" as const })),
              ]

              return (
                <>
                  {/* Other — standalone table */}
                  {typeGroups.filter(({ type }) => type === "other").map(({ type, groups }) => {
                    const allItemsInType = groups.flatMap(g => g.items)
                    return (
                      <div key={type} className="bg-white rounded-lg shadow overflow-x-auto">
                        <div className="px-4 py-2 bg-gray-800 text-white text-sm font-semibold">
                          {typeLabels[type]} <span className="text-xs font-normal text-gray-300">({allItemsInType.length})</span>
                        </div>
                        <table className="min-w-full divide-y divide-gray-200">
                          <thead className="bg-gray-50">
                            {renderHeader(type, allItemsInType)}
                          </thead>
                          <tbody className="divide-y divide-gray-200">
                            {groups.map(({ category, items: grpItems }) => {
                              const grpCost = grpItems.reduce((s, i) => s + i.totalCost, 0)
                              return (
                                <React.Fragment key={category}>
                                  <tr className="bg-gray-100">
                                    <td className="px-4 py-1.5 text-xs font-semibold text-gray-700 uppercase tracking-wide" colSpan={20}>
                                      {category} <span className="text-gray-500 normal-case font-normal">({grpItems.length})</span>
                                    </td>
                                  </tr>
                                  {grpItems.map(item => renderItemRow(type, item))}
                                  <tr className="bg-gray-50 font-semibold text-sm">
                                    <td className="px-4 py-2" colSpan={4}>Subtotal</td>
                                    <td className="px-4 py-2 text-right text-orange-600">${fmtMoney(grpCost)}</td>
                                    <td colSpan={10} />
                                  </tr>
                                </React.Fragment>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    )
                  })}

                  {/* Metal + Jewelry — combined single table for aligned columns */}
                  {metalJewelryGroups.length > 0 && (
                    <div className="bg-white rounded-lg shadow overflow-x-auto">
                      <div className="px-4 py-2 bg-gray-800 text-white text-sm font-semibold">
                        Metals & Jewelry <span className="text-xs font-normal text-gray-300">({metalJewelryGroups.reduce((s, g) => s + g.items.length, 0)})</span>
                      </div>
                      <table className="min-w-full divide-y divide-gray-200">
                        <tbody className="divide-y divide-gray-200">
                          {metalJewelryGroups.map(({ category, items: grpItems, secType }) => {
                            const grpCost = grpItems.reduce((s, i) => s + i.totalCost, 0)
                            const grpMelt = spotPrices ? grpItems.reduce((s, i) => s + (meltValue(i) || 0), 0) : 0
                            const sectionCheckbox = (
                              <input type="checkbox"
                                checked={grpItems.length > 0 && grpItems.every(i => selected.has(i.id))}
                                onChange={() => {
                                  const allSel = grpItems.every(i => selected.has(i.id))
                                  setSelected(prev => { const n = new Set(prev); grpItems.forEach(i => allSel ? n.delete(i.id) : n.add(i.id)); return n })
                                }}
                                className="w-4 h-4 rounded border-gray-300 text-blue-600" />
                            )
                            return (
                              <React.Fragment key={category}>
                                {/* Category name */}
                                <tr className="bg-gray-100">
                                  <td className="px-4 py-1.5 text-xs font-semibold text-gray-700 uppercase tracking-wide" colSpan={20}>
                                    {category} <span className="text-gray-500 normal-case font-normal">({grpItems.length})</span>
                                  </td>
                                </tr>
                                {/* Column headers per section type */}
                                {secType === "metal" ? (
                                  <tr className="bg-gray-50">
                                    <th className="px-4 py-2 w-8">{sectionCheckbox}</th>
                                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Total")}>Total{sortMark("Total")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Office")}>Office{sortMark("Office")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Memo")}>Memo{sortMark("Memo")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Avg/Unit")}>Avg/Unit{sortMark("Avg/Unit")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                                    {spotPrices && <th className="px-4 py-2 text-right text-xs font-medium text-amber-600 uppercase" {...sortProps("Melt")}>Melt{sortMark("Melt")}</th>}
                                    <th className="px-4 py-2 text-right text-xs font-medium text-amber-600 uppercase">{spotPrices ? "Melt/Unit" : ""}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Sold")}>Sold{sortMark("Sold")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                                  </tr>
                                ) : (
                                  <tr className="bg-gray-50">
                                    <th className="px-4 py-2 w-8">{sectionCheckbox}</th>
                                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Metal")}>Metal{sortMark("Metal")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Brand")}>Brand{sortMark("Brand")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Stone")}>Stone{sortMark("Stone")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Size")}>Size{sortMark("Size")}</th>
                                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Papers")}>Papers{sortMark("Papers")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Weight")}>Weight{sortMark("Weight")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                                    {spotPrices && <th className="px-4 py-2 text-right text-xs font-medium text-amber-600 uppercase" {...sortProps("Melt")}>Melt{sortMark("Melt")}</th>}
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("$/g")}>$/g{sortMark("$/g")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ask/g")}>Ask/g{sortMark("Ask/g")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                                  </tr>
                                )}
                                {/* Item rows */}
                                {grpItems.map(item => {
                                  const unit = unitLabels[item.weightUnit] || "g"
                                  const currentWeight = item.totalWeight - item.soldWeight
                                  const onMemo = item.totalWeight - item.availableWeight - item.soldWeight

                                  if (secType === "metal") {
                                    const avgPerUnit = currentWeight > 0 ? item.totalCost / currentWeight : 0
                                    const melt = meltValue(item)
                                    return (
                                      <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                                        <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                                        <td className="px-4 py-2">{itemLink(item)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-700">{currentWeight.toFixed(3)}{unit}</td>
                                        <td className="px-4 py-2 text-right text-sm font-medium text-gray-900">{item.availableWeight.toFixed(3)}{unit}</td>
                                        <td className="px-4 py-2 text-right text-sm text-amber-600">{onMemo > 0.0005 ? `${onMemo.toFixed(3)}${unit}` : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">${avgPerUnit.toFixed(2)}/{unit}</td>
                                        <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                                        {spotPrices && <td className="px-4 py-2 text-right text-sm font-medium text-amber-700">{melt !== null ? `$${fmtMoney(melt)}` : "—"}</td>}
                                        <td className="px-4 py-2 text-right text-sm font-medium text-amber-700">{spotPrices && melt !== null && currentWeight > 0 ? `$${(melt / currentWeight).toFixed(2)}/${unit}` : ""}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{item.soldWeight > 0 ? `${item.soldWeight.toFixed(3)}${unit}` : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                                        <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                                      </tr>
                                    )
                                  } else {
                                    const jd = item.jewelryDetails
                                    const costPerG = currentWeight > 0 ? item.totalCost / currentWeight : (jd?.costPerGram || 0)
                                    const melt = meltValue(item)
                                    return (
                                      <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                                        <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                                        <td className="px-4 py-2">{itemLink(item)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{jd?.metal || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{jd?.brand || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{jd?.mainStone || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{jd?.size || "—"}</td>
                                        <td className="px-3 py-2 text-center text-sm text-gray-700">{jd?.papers ? "Yes" : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm font-medium text-gray-900">{currentWeight.toFixed(2)}g</td>
                                        <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                                        {spotPrices && <td className="px-4 py-2 text-right text-sm font-medium text-amber-700">{melt !== null ? `$${fmtMoney(melt)}` : "—"}</td>}
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">${costPerG.toFixed(2)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{askCell(item, "g")}</td>
                                        <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                                        <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                                      </tr>
                                    )
                                  }
                                })}
                                {/* Subtotal */}
                                <tr className="bg-gray-50 font-semibold text-sm">
                                  <td className="px-4 py-2" colSpan={9}>Subtotal</td>
                                  <td className="px-4 py-2 text-right text-orange-600">${fmtMoney(grpCost)}</td>
                                  {spotPrices && <td className="px-4 py-2 text-right text-amber-700">${fmtMoney(grpMelt)}</td>}
                                  <td colSpan={10} />
                                </tr>
                              </React.Fragment>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Watch + Diamond — combined single table for aligned columns */}
                  {watchDiamondGroups.length > 0 && (
                    <div className="bg-white rounded-lg shadow overflow-x-auto">
                      <div className="px-4 py-2 bg-gray-800 text-white text-sm font-semibold">
                        Watches & Diamonds <span className="text-xs font-normal text-gray-300">({watchDiamondGroups.reduce((s, g) => s + g.items.length, 0)})</span>
                      </div>
                      <table className="min-w-full divide-y divide-gray-200">
                        <tbody className="divide-y divide-gray-200">
                          {watchDiamondGroups.map(({ category, items: grpItems, secType }) => {
                            const grpCost = grpItems.reduce((s, i) => s + i.totalCost, 0)
                            const sectionCheckbox = (
                              <input type="checkbox"
                                checked={grpItems.length > 0 && grpItems.every(i => selected.has(i.id))}
                                onChange={() => {
                                  const allSel = grpItems.every(i => selected.has(i.id))
                                  setSelected(prev => { const n = new Set(prev); grpItems.forEach(i => allSel ? n.delete(i.id) : n.add(i.id)); return n })
                                }}
                                className="w-4 h-4 rounded border-gray-300 text-blue-600" />
                            )
                            return (
                              <React.Fragment key={category}>
                                {/* Category name */}
                                <tr className="bg-gray-100">
                                  <td className="px-4 py-1.5 text-xs font-semibold text-gray-700 uppercase tracking-wide" colSpan={16}>
                                    {category} <span className="text-gray-500 normal-case font-normal">({grpItems.length})</span>
                                  </td>
                                </tr>
                                {/* Column headers per section type */}
                                {secType === "watch" ? (
                                  <tr className="bg-gray-50">
                                    <th className="px-4 py-2 w-8">{sectionCheckbox}</th>
                                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Brand")}>Brand{sortMark("Brand")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Metal")}>Metal{sortMark("Metal")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Size")}>Size{sortMark("Size")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Ref #")}>Ref #{sortMark("Ref #")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Serial #")}>Serial #{sortMark("Serial #")}</th>
                                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Box")}>Box{sortMark("Box")}</th>
                                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Papers")}>Papers{sortMark("Papers")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ask")}>Ask{sortMark("Ask")}</th>
                                    <th className="px-4 py-2" />
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                                  </tr>
                                ) : (
                                  <tr className="bg-gray-50">
                                    <th className="px-4 py-2 w-8">{sectionCheckbox}</th>
                                    <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Item")}>Item{sortMark("Item")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Qty")}>Qty{sortMark("Qty")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" {...sortProps("Shape")}>Shape{sortMark("Shape")}</th>
                                    <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ct")}>Ct{sortMark("Ct")}</th>
                                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Color")}>Color{sortMark("Color")}</th>
                                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Clarity")}>Clarity{sortMark("Clarity")}</th>
                                    <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Cut")}>Cut{sortMark("Cut")}</th>
                                    <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase" colSpan={2}>Lab / Cert</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Cost")}>Cost{sortMark("Cost")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("$/ct")}>$/ct{sortMark("$/ct")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Ask/ct")}>Ask/ct{sortMark("Ask/ct")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Revenue")}>Revenue{sortMark("Revenue")}</th>
                                    <th className="px-4 py-2 text-right text-xs font-medium text-gray-500 uppercase" {...sortProps("Profit")}>Profit{sortMark("Profit")}</th>
                                    <th className="px-4 py-2 text-center text-xs font-medium text-gray-500 uppercase" {...sortProps("Status")}>Status{sortMark("Status")}</th>
                                  </tr>
                                )}
                                {/* Item rows */}
                                {grpItems.map(item => {
                                  if (secType === "watch") {
                                    const wd = item.watchDetails
                                    return (
                                      <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                                        <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                                        <td className="px-4 py-2">{itemLink(item)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{wd?.brand || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{wd?.caseMetal || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{wd?.caseSizeMM || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{wd?.referenceNumber || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{wd?.serialNumber || "—"}</td>
                                        <td className="px-3 py-2 text-center text-sm text-gray-700">{wd?.box ? "Yes" : "—"}</td>
                                        <td className="px-3 py-2 text-center text-sm text-gray-700">{wd?.paperwork ? "Yes" : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{askCell(item, "ea")}</td>
                                        <td className="px-4 py-2" />
                                        <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                                        <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                                      </tr>
                                    )
                                  } else {
                                    const dd = item.diamondDetails
                                    const currentWeight = item.totalWeight - item.soldWeight
                                    const costPerCt = currentWeight > 0 ? item.totalCost / currentWeight : (dd?.costPerCarat || 0)
                                    return (
                                      <tr key={item.id} className={`hover:bg-gray-50 ${selected.has(item.id) ? "bg-blue-50" : ""}`}>
                                        <td className="px-4 py-2 w-8">{itemCheckbox(item)}</td>
                                        <td className="px-4 py-2">{itemLink(item)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{item.quantity > 0 ? item.quantity : "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-700">{dd?.shape || "—"}</td>
                                        <td className="px-3 py-2 text-right text-sm font-medium text-gray-900">{dd?.caratWeight ? dd.caratWeight.toFixed(2) : currentWeight.toFixed(2)}</td>
                                        <td className="px-3 py-2 text-center text-sm text-gray-700">{dd?.color || "—"}</td>
                                        <td className="px-3 py-2 text-center text-sm text-gray-700">{dd?.clarity || "—"}</td>
                                        <td className="px-3 py-2 text-center text-sm text-gray-700">{dd?.cutGrade || "—"}</td>
                                        <td className="px-3 py-2 text-sm text-gray-600" colSpan={2}>{dd?.lab && dd.certNumber ? <span>{dd.lab} <span className="text-gray-400">{dd.certNumber}</span></span> : dd?.lab || "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm text-orange-600 font-medium">${fmtMoney(item.totalCost)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">${costPerCt.toFixed(2)}</td>
                                        <td className="px-4 py-2 text-right text-sm text-gray-500">{askCell(item, "ct")}</td>
                                        <td className="px-4 py-2 text-right text-sm text-blue-600 font-medium">{item.soldValue > 0 ? `$${fmtMoney(item.soldValue)}` : "—"}</td>
                                        <td className="px-4 py-2 text-right text-sm font-semibold">{profitCell(item)}</td>
                                        <td className="px-4 py-2 text-center">{statusBtn(item)}</td>
                                      </tr>
                                    )
                                  }
                                })}
                                {/* Subtotal */}
                                <tr className="bg-gray-50 font-semibold text-sm">
                                  <td className="px-4 py-2" colSpan={10}>Subtotal</td>
                                  <td className="px-4 py-2 text-right text-orange-600">${fmtMoney(grpCost)}</td>
                                  <td colSpan={5} />
                                </tr>
                              </React.Fragment>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )
            })()}

            {/* Grand total */}
            {categoryGroups.length > 1 && (
              <div className="bg-gray-800 text-white rounded-lg shadow p-4 flex justify-between items-center">
                <span className="font-semibold">Grand Total ({activeItems.length} items)</span>
                <div className="flex gap-8 text-sm">
                  <span>Cost: <span className="font-bold">${totalCost.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span></span>
                  {spotPrices && (
                    <span>Melt: <span className="font-bold text-amber-300">
                      ${activeItems.reduce((s, i) => s + (meltValue(i) || 0), 0).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                    </span></span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
