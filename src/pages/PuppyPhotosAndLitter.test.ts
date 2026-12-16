import { createElement as h } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Dog } from '../types'
import LittersPage, { PuppyMediaManager } from './LittersPage'
import TimelineNoteComposer from '../components/ui/TimelineNoteComposer'

const m=vi.hoisted(()=>({
  user:{uid:'demo-owner',getIdToken:async()=> 'fake'}, toast:vi.fn(), post:vi.fn(), save:vi.fn(), upload:vi.fn(),
  update:vi.fn(), get:vi.fn(), prepare:vi.fn(), refresh:vi.fn(),
}))
vi.mock('../hooks/useAuth',()=>({useAuth:()=>({user:m.user,profile:{uid:m.user.uid,role:'breeder',plan:'free'}})}))
vi.mock('../lib/firebaseApp',()=>({auth:{currentUser:m.user}}))
vi.mock('../lib/firebase',()=>({db:{},auth:{currentUser:m.user}}))
vi.mock('../lib/nativePlatform',()=>({isAndroidNativeApp:()=>false}))
vi.mock('../components/ExtraLitterButton',()=>({default:()=>null}))
vi.mock('../lib/imageCompression',()=>({prepareImageForUpload:m.prepare,MAX_VIDEO_UPLOAD_BYTES:20000000,ImageCompressionError:Error}))
vi.mock('../lib/db',()=>({
  getLitters:m.get, getDogs:async()=>[], updateLitter:m.update, getShowcaseForLitter:async()=>null,
  getShowcaseMediaUrls:async()=>({photos:[],videos:[]}), uploadShowcaseMediaDirect:m.upload, addActivityNote:m.save,
  getEnquiriesForLitter:async()=>[], DEFAULT_SHOWCASE_PUPPY_ENTRY:{},
}))

let tree:ReactTestRenderer
const button=(label:string)=>tree.root.findAllByType('button').find(b=>b.children.join('').includes(label))!
const choose=async()=>{await act(async()=>{await tree.root.findAllByType('input').find(x=>x.props.type==='file')!.props.onChange({target:{files:[{type:'image/heic',name:'puppy.heic'}]}})})}
const typeNote=async(text:string)=>{await act(async()=>{tree.root.findAllByType('textarea')[0].props.onChange({target:{value:text}})})}
const click=async(label:string)=>{await act(async()=>{await button(label).props.onClick()})}
const litter={id:'l1',name:'September',actualBirthDate:'2026-09-13',matingSuspectedDate:'2026-09-09',expectedDueDate:'2026-11-08',notes:'before',puppyIds:['p1'],damId:'d1',tenantId:'demo-owner'}
beforeEach(()=>{
  vi.resetAllMocks()
  m.prepare.mockResolvedValue({base64:'AAEC',mediaType:'image/jpeg'})
  m.get.mockResolvedValue([litter])
  m.update.mockResolvedValue({updatedPuppyCount:0})
  m.upload.mockResolvedValue({photos:[],videos:[],mediaId:'m1'})
  vi.stubGlobal('fetch',m.post)
})
afterEach(()=>{if(tree)act(()=>tree.unmount());vi.useRealTimers();vi.unstubAllGlobals()})
it('keeps the selected photo and note after a failed upload, then saves a private reference once',async()=>{
  m.post.mockResolvedValueOnce(new Response(null,{status:500})).mockResolvedValueOnce(Response.json({photoRef:'photo_1'}))
  await act(async()=>{tree=create(h(TimelineNoteComposer,{dogId:'p1',onSaved:m.refresh,toast:m.toast}))})
  await typeNote('A hot day')
  await choose()
  await click('Add note')
  expect(m.save).not.toHaveBeenCalled()
  expect(tree.root.findByType('textarea').props.value).toBe('A hot day')
  expect(tree.root.findByType('img').props.src).toBe('data:image/jpeg;base64,AAEC')
  await click('Add note')
  expect(m.save).toHaveBeenCalledTimes(1)
  expect(m.save).toHaveBeenCalledWith('p1','A hot day','photo_1',expect.any(String))
  expect(tree.root.findAllByType('img')).toHaveLength(0)
  expect(m.refresh).toHaveBeenCalledTimes(1)
})
it('does not silently save a text note when a photo cannot be prepared',async()=>{
  m.prepare.mockRejectedValueOnce(new Error('decode'))
  await act(async()=>{tree=create(h(TimelineNoteComposer,{dogId:'p1',onSaved:m.refresh,toast:m.toast}))})
  await typeNote('Test')
  await choose()
  expect(button('Add note').props.disabled).toBe(true)
  await click('Remove photo')
  await click('Add note')
  expect(m.post).not.toHaveBeenCalled()
  expect(m.save).toHaveBeenCalledWith('p1','Test',undefined,expect.any(String))
})
it('saves a standalone Showcase photo without writing any note',async()=>{
  await act(async()=>{tree=create(h(PuppyMediaManager,{puppy:{id:'p1'} as Dog,disabled:false,toast:m.toast,onUpdated:vi.fn()}))})
  await choose()
  expect(m.upload).toHaveBeenCalledWith('p1','photo','AAEC','image/jpeg')
  expect(m.save).not.toHaveBeenCalled()
  expect(m.post).not.toHaveBeenCalled()
})
it('requires a note for mirroring and retries only Timeline after Showcase succeeded',async()=>{
  m.post.mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(Response.json({photoRef:'r1'}))
  await act(async()=>{tree=create(h(PuppyMediaManager,{puppy:{id:'p1'} as Dog,disabled:false,toast:m.toast,onUpdated:vi.fn()}))})
  await act(async()=>{tree.root.findByProps({type:'checkbox'}).props.onChange({target:{checked:true}})})
  expect(button('Add photo').props.disabled).toBe(true)
  await typeNote('Sunny')
  await choose()
  expect(m.save).not.toHaveBeenCalled()
  await click('Retry timeline photo')
  expect(m.upload).toHaveBeenCalledTimes(1)
  expect(m.post).toHaveBeenCalledTimes(2)
  expect(m.save).toHaveBeenCalledWith('p1','Sunny','r1',expect.any(String))
})
it('confirms a correction before submitting the date seen by the editor',async()=>{
  vi.useFakeTimers()
  const confirm=vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  await act(async()=>{tree=create(h(MemoryRouter,null,h(LittersPage,{toast:m.toast,dismissAll:vi.fn()})))})
  await act(async()=>{await vi.advanceTimersByTimeAsync(300)})
  await click('Edit')
  await act(async()=>tree.root.findByProps({'aria-label':'Actual birth'}).props.onChange({target:{value:'2026-11-08'}}))
  vi.stubGlobal('window',{...globalThis.window,confirm})
  await click('Save changes')
  expect(m.update).not.toHaveBeenCalled()
  await click('Save changes')
  expect(m.update).toHaveBeenCalledWith('l1',{actualBirthDate:'2026-11-08'},'2026-09-13')
})
it('edits and saves notes without submitting an unchanged birth date',async()=>{
  vi.useFakeTimers()
  await act(async()=>{tree=create(h(MemoryRouter,null,h(LittersPage,{toast:m.toast,dismissAll:vi.fn()})))})
  await act(async()=>{await vi.advanceTimersByTimeAsync(300)})
  await click('Edit')
  const date=tree.root.findByProps({'aria-label':'Actual birth'})
  expect(date.props.value).toBe('2026-09-13')
  expect(date.props.readOnly).toBeFalsy()
  await typeNote('8 puppies')
  await click('Save changes')
  expect(m.update).toHaveBeenCalledWith('l1',{notes:'8 puppies'})
  expect(m.toast).toHaveBeenCalledWith('Litter updated!')
})
