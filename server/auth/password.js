import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

const KEY_LENGTH = 64

// 저장 형식: scrypt:<salt hex 16B>:<hash hex 64B>
export function hashPassword(password) {
  const salt = randomBytes(16)
  return `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, KEY_LENGTH).toString('hex')}`
}

export function verifyPassword(password, stored) {
  const match = /^scrypt:([0-9a-f]{32}):([0-9a-f]{128})$/.exec(stored ?? '')
  if (!match) return false
  const expected = Buffer.from(match[2], 'hex')
  return timingSafeEqual(scryptSync(password, Buffer.from(match[1], 'hex'), KEY_LENGTH), expected)
}
