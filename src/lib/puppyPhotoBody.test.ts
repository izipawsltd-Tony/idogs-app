import { afterEach, expect, it, vi } from 'vitest'
import { uploadShowcaseMediaDirect } from './db'
import { puppyPhotoBody } from './puppyPhotoBody'
vi.mock('./firebase', () => ({ db: {}, auth: { currentUser: { uid: 'demo', getIdToken: async () => 'fake' } } }))
afterEach(() => vi.unstubAllGlobals())
const bytes = [255,216,255,0,128,255,217]
const source = btoa(String.fromCharCode(...bytes))

it.each(['ios','android',''])('preserves the exact JPEG bytes on platform "%s"', async platform => {
  vi.stubGlobal('document', {documentElement:{dataset:{idogsNativePlatform:platform}}})
  const body = puppyPhotoBody(source, 'image/jpeg')
  expect(body instanceof File).toBe(!!platform)
  expect(body.type).toBe('image/jpeg')
  expect([...new Uint8Array(await body.arrayBuffer())]).toEqual(bytes)
})

it.each(['gallery','puppy-update'] as const)('iOS signs, uploads and confirms %s using File without bearer on the PUT', async purpose => {
  vi.stubGlobal('document', {documentElement:{dataset:{idogsNativePlatform:'ios'}}})
  const requiredHeaders = {'Content-Type':'image/jpeg','x-goog-if-generation-match':'0'}
  const send = vi.fn().mockResolvedValueOnce(Response.json({mediaId:'id1',uploadUrl:'https://storage.example.invalid/signed',requiredHeaders}))
    .mockResolvedValueOnce(new Response(null, {status:200})).mockResolvedValueOnce(Response.json({mediaId:'id1',photos:[],videos:[]}))
  vi.stubGlobal('fetch',send)
  const result = await uploadShowcaseMediaDirect('p1','photo',source,'image/jpeg',purpose)
  expect(result.mediaId).toBe('id1')
  expect(send.mock.calls.map(([url])=>url)).toEqual(['/api/request-showcase-media-upload','https://storage.example.invalid/signed','/api/confirm-showcase-media-upload'])
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({dogId:'p1',sizeBytes:bytes.length,purpose})
  const put = send.mock.calls[1][1]
  expect(put.headers).toEqual(requiredHeaders)
  expect(put.method).toBe('PUT')
  expect(put.body).toBeInstanceOf(File)
  expect([...new Uint8Array(await put.body.arrayBuffer())]).toEqual(bytes)
  expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({mediaId:'id1'})
})

it('does not confirm after a failed PUT',async()=>{
  const send=vi.fn().mockResolvedValueOnce(Response.json({mediaId:'id1',uploadUrl:'https://storage.example.invalid/signed',requiredHeaders:{}}))
    .mockResolvedValueOnce(new Response(null,{status:403}))
  vi.stubGlobal('fetch',send)
  await expect(uploadShowcaseMediaDirect('p1','photo',source,'image/jpeg')).rejects.toThrow('403')
  expect(send).toHaveBeenCalledTimes(2)
})
