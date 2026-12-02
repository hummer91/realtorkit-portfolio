// The public copy runs the production SQLite code on node:sqlite through server/sqlite.js.
// These check the better-sqlite3 behaviours that code depends on.
import test from 'node:test'
import assert from 'node:assert/strict'
import Database from '../server/sqlite.js'

function open(t) {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE)')
  t.after(() => db.close())
  return db
}

test('rows are plain objects and pluck returns the first column', t => {
  const db = open(t)
  db.prepare('INSERT INTO items(name) VALUES (?)').run('a')
  const row = db.prepare('SELECT id, name FROM items').get()
  assert.deepEqual(row, { id: 1, name: 'a' })
  assert.equal(Object.getPrototypeOf(row), Object.prototype)
  assert.deepEqual(db.prepare('SELECT name FROM items').pluck().all(), ['a'])
  assert.deepEqual([...db.prepare('SELECT name FROM items').iterate()], [{ name: 'a' }])
  assert.equal(db.pragma('table_info(items)').length, 2)
})

test('named parameters ignore keys the statement does not use', t => {
  const db = open(t)
  db.prepare('INSERT INTO items(name) VALUES (@name)').run({ name: 'b', extra: true })
  assert.equal(db.prepare('SELECT name FROM items').pluck().get(), 'b')
})

test('constraint errors carry better-sqlite3 style codes', t => {
  const db = open(t)
  const insert = db.prepare('INSERT INTO items(name) VALUES (?)')
  insert.run('a')
  assert.throws(() => insert.run('a'), { code: 'SQLITE_CONSTRAINT_UNIQUE' })
})

test('transactions commit, roll back, and nest as savepoints', t => {
  const db = open(t)
  const insert = db.prepare('INSERT INTO items(name) VALUES (?)')
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM items').get().n
  db.transaction(() => insert.run('a')).immediate()
  assert.equal(count(), 1)
  assert.throws(() => db.transaction(() => { insert.run('b'); throw new Error('stop') }).immediate(), /stop/)
  assert.equal(count(), 1)
  db.transaction(() => {
    insert.run('c')
    assert.equal(db.inTransaction, true)
    assert.throws(() => db.transaction(() => { insert.run('d'); insert.run('d') }).immediate())
  }).immediate()
  assert.deepEqual(db.prepare('SELECT name FROM items ORDER BY id').pluck().all(), ['a', 'c'])
  assert.equal(db.inTransaction, false)
})
