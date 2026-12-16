import type { Litter } from '../types'

// Only the clinical date is editable. Quota fields never enter this patch.
export function litterEditPatch(litter: Litter, draft: Partial<Litter>): Partial<Litter> {
  const patch: Partial<Litter> = {}
  for (const field of ['name', 'matingSuspectedDate', 'expectedDueDate', 'notes'] as const) {
    const value = draft[field]
    if (value !== undefined && value !== (litter[field] ?? '')) patch[field] = value
  }
  if (draft.actualBirthDate && draft.actualBirthDate !== litter.actualBirthDate) patch.actualBirthDate = draft.actualBirthDate
  return patch
}
