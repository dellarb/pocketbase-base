// APP-OWNED TEST (starter example). Runs the app's real hooks, migrations and
// role ladder. Replace with your app's tests (tests/app.*.test.mjs).
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { SKIP, inviteAndAccept, signIn, startMailpit, startPocketBase, testEnv } from './harness.mjs'

let mail, pb

before(async () => {
  if (SKIP) return
  mail = await startMailpit()
  pb = await startPocketBase({ env: testEnv(mail) })
})

after(() => {
  pb?.stop()
  pb?.cleanup()
  mail?.stop()
})

test('app ladder is served, and notes are for signed-in users', { skip: SKIP }, async () => {
  const cfg = await pb.ok(pb.api('GET', '/api/app/config'))
  assert.deepEqual(cfg.roles.map((r) => r.value), ['user', 'admin'])

  const admin = await signIn(pb, mail, 'admin@example.com', 'admin-password-1')
  const userId = await inviteAndAccept(pb, mail, admin, 'user@example.com', 'user')
  const otherId = await inviteAndAccept(pb, mail, admin, 'other@example.com', 'user')
  const user = await signIn(pb, mail, 'user@example.com', 'user-password-1')

  const anon = await pb.api('POST', '/api/collections/notes/records', { title: 'x', author: userId })
  assert.ok(anon.status >= 400, 'anonymous cannot write notes')
  const spoof = await pb.api('POST', '/api/collections/notes/records', { title: 'x', author: otherId }, user)
  assert.ok(spoof.status >= 400, 'author must be the caller')
  const note = await pb.ok(pb.api('POST', '/api/collections/notes/records', { title: 'hello', author: userId }, user))
  const asAdmin = await pb.ok(pb.api('GET', '/api/collections/notes/records', undefined, admin))
  assert.ok(asAdmin.items.some((n) => n.id === note.id), 'admin can read user notes')
})
