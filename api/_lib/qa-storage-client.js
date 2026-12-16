// api/_lib/qa-storage-client.js — QA-ONLY Storage client with automatic retry
// explicitly disabled (IGV1-G09B). Used solely by the QA synthetic-grant path
// of api/dog-profile-photo.js, AFTER eligibility and a successful admission
// reservation. The default/off path and every live Production, Landing,
// Documents, Showcase and Timeline path keep using firebase-admin's
// getStorage().bucket() exactly as before.
//
// firebase-admin builds its own @google-cloud/storage client and offers no way
// to pass retryOptions, so the QA path builds a SEPARATE client from the same
// QA project and the same runtime credential variables api/dog-profile-photo.js
// already uses to initialise the app (FIREBASE_CLIENT_EMAIL /
// FIREBASE_PRIVATE_KEY — read only here, never logged, returned or stored).
// Identity must be the exact approved QA project and its exact bucket; there is
// no fallback to the default client on any mismatch.
//
// The documented @google-cloud/storage option `retryOptions: { autoRetry:
// false, maxRetries: 0 }` is the only policy applied (no SDK patching, no
// global behaviour change). The SDK source is NOT present in this worktree
// (no node_modules), so it is UNPROVEN here that the metadata request path
// (getMetadata) and the download read stream both honour that policy, and any
// transport-level loop beneath it (stream resume / range requests,
// google-auth-library token fetch, gaxios / teeny-request / retry-request HTTP
// layers) is unverified. The app itself makes exactly one metadata call and one
// download call per admitted request and never resends.

import { QA_PROJECT_ID, resolveQaGrantConfig } from './qa-synthetic-grant.js'

export const QA_STORAGE_RETRY_OPTIONS = Object.freeze({ autoRetry: false, maxRetries: 0 })

const present = value => typeof value === 'string' && value.trim() !== ''

// Pure. Null unless QA grant mode is fully and exactly configured for the
// approved QA project + bucket AND runtime credentials are present.
export function resolveQaStorageIdentity(env = process.env) {
  if (resolveQaGrantConfig(env).mode !== 'on') return null
  const clientEmail = env.FIREBASE_CLIENT_EMAIL
  const privateKey = env.FIREBASE_PRIVATE_KEY
  if (!present(clientEmail) || !present(privateKey)) return null
  return {
    projectId: QA_PROJECT_ID,
    bucketName: `${QA_PROJECT_ID}.firebasestorage.app`,
    clientEmail,
    privateKey: privateKey.replace(/\\n/g, '\n'),
  }
}

// Throws (fail closed, no fallback) on any identity/bucket mismatch, before the
// SDK is even loaded.
export async function createQaStorageBucket({ bucketName, env = process.env, loadStorage = () => import('@google-cloud/storage') }) {
  const identity = resolveQaStorageIdentity(env)
  if (!identity || bucketName !== identity.bucketName) throw new Error('QA_STORAGE_IDENTITY_INVALID')
  const { Storage } = await loadStorage()
  const client = new Storage({
    projectId: identity.projectId,
    credentials: { client_email: identity.clientEmail, private_key: identity.privateKey },
    retryOptions: { ...QA_STORAGE_RETRY_OPTIONS },
  })
  return client.bucket(identity.bucketName)
}
