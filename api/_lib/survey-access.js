import { SUPER_ADMIN_EMAILS } from './admin-access.js'

export function surveyAdmin(user) {
  return !!user?.uid && user.email_verified === true && typeof user.email === 'string' &&
    user.email.toLowerCase() === SUPER_ADMIN_EMAILS[0]
}

export function surveyRow(doc) {
  const data = doc.data()
  const row = { id: doc.id }
  for (const key of ['name','email','state','ankc','dogCount','litterCount','toolsOther',
    'headache','missingRecords','wtp','softwareBefore','softwareWhich','status']) {
    row[key] = typeof data[key] === 'string' ? data[key] : ''
  }
  row.tools = Array.isArray(data.tools) ? data.tools.filter(x => typeof x === 'string') : []
  return row
}

export async function readSurvey(req, res, verify, collection) {
  res.setHeader('Cache-Control', 'private, no-store')
  const fail = code => res.status(code).json({ error: 'Survey unavailable' })
  const token = /^Bearer (\S+)$/.exec(req.headers?.authorization || '')?.[1]
  if (!token) return fail(401)
  let identity
  try { identity = await verify(token) } catch { return fail(401) }
  if (!surveyAdmin(identity)) return fail(403)
  const after = req.query?.after
  if (after !== undefined && (typeof after !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(after))) return fail(400)
  try {
    let query = collection.orderBy('createdAt', 'desc')
    if (after) {
      const cursor = await collection.doc(after).get()
      if (!cursor.exists) return fail(400)
      query = query.startAfter(cursor)
    }
    const { docs } = await query.limit(51).get()
    return res.status(200).json({ rows: docs.slice(0, 50).map(surveyRow), next: docs.length > 50 ? docs[49].id : null })
  } catch { return fail(503) }
}
