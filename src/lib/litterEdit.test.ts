import { expect, it } from 'vitest'
import type { Litter } from '../types'
import { litterEditPatch } from './litterEdit'
const litter: Litter = { id:'demo', name:'Autumn', tenantId:'demo', damId:'d', createdAt:'2026-09-01', puppyIds:['p'], actualBirthDate:'2026-09-13', notes:'test' }

it('allows corrections without sending ownership or quota fields',()=>{
  expect(litterEditPatch(litter,{name:'Spring', matingSuspectedDate:'2026-09-09', expectedDueDate:'2026-11-08',
    actualBirthDate:'2026-11-08', notes:'8 puppies',puppyIds:[],tenantId:'other'})).toEqual({
      name:'Spring',matingSuspectedDate:'2026-09-09',expectedDueDate:'2026-11-08',actualBirthDate:'2026-11-08',notes:'8 puppies'})
})
it('allows clearing notes and an optional due date without clearing birth date',()=>{
  expect(litterEditPatch({...litter,expectedDueDate:'2026-08-31'},{actualBirthDate:'',notes:'',expectedDueDate:''})).toEqual({notes:'',expectedDueDate:''})
})
it('only sends the initial activation once',()=>{
  expect(litterEditPatch({...litter,actualBirthDate:undefined},{actualBirthDate:'2026-11-08'})).toEqual({actualBirthDate:'2026-11-08'})
  expect(litterEditPatch(litter,litter)).toEqual({})
})
