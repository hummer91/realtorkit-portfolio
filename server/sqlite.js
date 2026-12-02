// Public-copy compatibility layer. The production service uses better-sqlite3 (a native
// module). This copy runs on Node's built-in node:sqlite so `npm install` needs no
// compiler, and exposes only the better-sqlite3 surface the server code uses:
// prepare().run/get/all/iterate/pluck, exec, pragma, inTransaction, and
// transaction(fn) with .immediate/.deferred/.exclusive (nested calls use savepoints).
import { DatabaseSync } from 'node:sqlite'

// Extended result codes the server code checks by name (better-sqlite3 style).
const codeNames = new Map([
  [19, 'SQLITE_CONSTRAINT'], [275, 'SQLITE_CONSTRAINT_CHECK'], [787, 'SQLITE_CONSTRAINT_FOREIGNKEY'],
  [1299, 'SQLITE_CONSTRAINT_NOTNULL'], [1555, 'SQLITE_CONSTRAINT_PRIMARYKEY'], [2067, 'SQLITE_CONSTRAINT_UNIQUE'],
  [5, 'SQLITE_BUSY'], [1, 'SQLITE_ERROR'],
])

function translate(error) {
  if (error?.code === 'ERR_SQLITE_ERROR' && codeNames.has(error.errcode)) error.code = codeNames.get(error.errcode)
  return error
}

function guard(fn) {
  try { return fn() } catch (error) { throw translate(error) }
}

class Statement {
  #statement
  #pluck = false
  constructor(statement) {
    // better-sqlite3 ignores object keys the SQL does not name; the server relies on that.
    statement.setAllowUnknownNamedParameters(true)
    this.#statement = statement
  }
  pluck(on = true) { this.#pluck = on; return this }
  // node:sqlite rows have a null prototype; better-sqlite3 returns plain objects.
  #value(row) { return !row ? row : this.#pluck ? Object.values(row)[0] : { ...row } }
  run(...params) { return guard(() => this.#statement.run(...params)) }
  get(...params) { return this.#value(guard(() => this.#statement.get(...params))) }
  all(...params) { return guard(() => this.#statement.all(...params)).map(row => this.#value(row)) }
  *iterate(...params) { for (const row of guard(() => this.#statement.iterate(...params))) yield this.#value(row) }
}

export default class Database {
  #db
  #depth = 0
  #savepoint = 0
  constructor(filename) { this.#db = new DatabaseSync(filename) }
  get inTransaction() { return this.#depth > 0 }
  prepare(sql) { return new Statement(guard(() => this.#db.prepare(sql))) }
  exec(sql) { guard(() => this.#db.exec(sql)); return this }
  pragma(source, { simple = false } = {}) {
    const rows = guard(() => this.#db.prepare(`PRAGMA ${source}`).all()).map(row => ({ ...row }))
    return simple ? (rows[0] ? Object.values(rows[0])[0] : undefined) : rows
  }
  close() { this.#db.close() }
  transaction(fn) {
    const run = mode => (...args) => {
      const nested = this.#depth > 0
      const name = `sp${++this.#savepoint}`
      this.exec(nested ? `SAVEPOINT ${name}` : `BEGIN ${mode}`)
      this.#depth++
      try {
        const result = fn(...args)
        this.#depth--
        this.exec(nested ? `RELEASE ${name}` : 'COMMIT')
        return result
      } catch (error) {
        this.#depth--
        if (nested) this.exec(`ROLLBACK TO ${name}; RELEASE ${name}`)
        else this.exec('ROLLBACK')
        throw error
      }
    }
    const transaction = run('DEFERRED')
    transaction.deferred = run('DEFERRED')
    transaction.immediate = run('IMMEDIATE')
    transaction.exclusive = run('EXCLUSIVE')
    return transaction
  }
}
