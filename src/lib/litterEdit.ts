import type { Litter } from '../types'

// An activated litter's date is owned by the server quota ledger. Existing
// litters may still have their name, mating date, due date or notes edited.
export function litterEditPatch(litter: Litter, draft: Partial<Litter>): Partial<Litter> {
  const patch: Partial<Litter> = {}
  for (const field of ['name', 'matingSuspectedDate', 'expectedDueDate', 'notes'] as const) {
    const value = draft[field]
    if (value !== undefined && value !== (litter[field] ?? '')) patch[field] = value
  }
  if (!litter.actualBirthDate && draft.actualBirthDate) patch.actualBirthDate = draft.actualBirthDate
  return patch
}
