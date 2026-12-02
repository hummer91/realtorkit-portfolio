import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hashPassword, verifyPassword } from '../server/auth/password.js'

test('hashPassword makes a scrypt string that verifies only the same password', () => {
  const stored = hashPassword('correct horse')
  assert.match(stored, /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/)
  assert.equal(verifyPassword('correct horse', stored), true)
  assert.equal(verifyPassword('wrong horse', stored), false)
})

test('hashPassword salts each hash', () => {
  assert.notEqual(hashPassword('same'), hashPassword('same'))
})

test('verifyPassword rejects malformed stored values', () => {
  assert.equal(verifyPassword('x', ''), false)
  assert.equal(verifyPassword('x', 'plain-text-password'), false)
  assert.equal(verifyPassword('x', 'scrypt:zz:zz'), false)
})
