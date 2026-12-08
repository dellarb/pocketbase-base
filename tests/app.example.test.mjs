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

test('app ladder is served, and notes are staff-and-above', { skip: SKIP }, async () => {
  const cfg = await pb.ok(pb.api('GET', '/api/app/config'))
  assert.equal(cfg.roles.at(-1).value, 'admin')

  const admin = await signIn(pb, mail, 'admin@example.com', 'admin-password-1')
  const memberId = await inviteAndAccept(pb, mail, admin, 'member@example.com', 'member')
  const staffId = await inviteAndAccept(pb, mail, admin, 'staff@example.com', 'staff')
  const member = await signIn(pb, mail, 'member@example.com', 'user-password-1')
  const staff = await signIn(pb, mail, 'staff@example.com', 'user-password-1')

  const deny = await pb.api('POST', '/api/collections/notes/records', { title: 'x', author: memberId }, member)
  assert.ok(deny.status >= 400, 'member cannot write notes')
  const spoof = await pb.api('POST', '/api/collections/notes/records', { title: 'x', author: memberId }, staff)
  assert.ok(spoof.status >= 400, 'author must be the caller')
  const note = await pb.ok(pb.api('POST', '/api/collections/notes/records', { title: 'hello', author: staffId }, staff))
  const asAdmin = await pb.ok(pb.api('GET', '/api/collections/notes/records', undefined, admin))
  assert.ok(asAdmin.items.some((n) => n.id === note.id), 'admin is above staff on the ladder')
  const asMember = await pb.ok(pb.api('GET', '/api/collections/notes/records', undefined, member))
  assert.equal(asMember.items.length, 0)
})
