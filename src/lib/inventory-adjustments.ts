// Reasons an admin can give when correcting an item's weight or piece count
export const ADJUSTMENT_REASONS = [
  { code: "NOT_GOLD", label: "Not gold / failed test" },
  { code: "LOST", label: "Lost or missing" },
  { code: "WEIGHING", label: "Weighing correction" },
  { code: "ENTRY_MISTAKE", label: "Entry mistake" },
  { code: "OTHER", label: "Other (explain in the note)" },
] as const

export type AdjustmentReasonCode = (typeof ADJUSTMENT_REASONS)[number]["code"]

// Removing an item from inventory altogether is logged as an adjustment with
// this reason code; the specific reason goes in the note.
export const REMOVED = "REMOVED"
export const REMOVAL_REASONS = [
  { code: "LOST", label: "Lost or missing" },
  { code: "STOLEN", label: "Stolen" },
  { code: "NOT_REAL", label: "Not real / failed test" },
  { code: "DUPLICATE", label: "Logged by mistake / duplicate" },
  { code: "DAMAGED", label: "Damaged / scrapped" },
  { code: "PERSONAL", label: "Kept or given away" },
  { code: "OTHER", label: "Other (explain in the note)" },
] as const

// An admin changing an item's cost is logged with this code (old → new in the note)
export const COST_CHANGE = "COST"

export function adjustmentReasonLabel(code: string): string {
  if (code === REMOVED) return "Removed from inventory"
  if (code === COST_CHANGE) return "Cost changed"
  return ADJUSTMENT_REASONS.find(r => r.code === code)?.label ?? code
}
