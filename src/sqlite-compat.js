// Adaptador: imita a API do better-sqlite3 usando o SQLite embutido do Node (node:sqlite).
// Nao precisa compilar nada, entao funciona em qualquer host com Node 22.5+.
// O arquivo .sqlite e o mesmo formato, entao os dados existentes continuam valendo.
const { DatabaseSync } = require('node:sqlite');

class Statement {
  constructor(stmt) {
    this.stmt = stmt;
    this._pluck = false;
    this._raw = false;
  }

  // aceita run(a, b), run([a, b]) e run({ nome: valor })
  _args(args) {
    return args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  }

  _shape(row) {
    if (row === undefined || row === null) return row;
    if (this._pluck) return Object.values(row)[0];
    if (this._raw) return Object.values(row);
    return { ...row }; // objeto comum, como no better-sqlite3
  }

  pluck(on = true) {
    this._pluck = on;
    return this;
  }

  raw(on = true) {
    this._raw = on;
    return this;
  }

  run(...a) {
    return this.stmt.run(...this._args(a));
  }

  get(...a) {
    return this._shape(this.stmt.get(...this._args(a)));
  }

  all(...a) {
    return this.stmt.all(...this._args(a)).map((r) => this._shape(r));
  }

  *iterate(...a) {
    for (const row of this.stmt.iterate(...this._args(a))) yield this._shape(row);
  }
}

class Database {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this._depth = 0;
  }

  get open() {
    return this.db.isOpen !== false;
  }

  prepare(sql) {
    return new Statement(this.db.prepare(sql));
  }

  exec(sql) {
    this.db.exec(sql);
    return this;
  }

  pragma(str, { simple = false } = {}) {
    const rows = this.db
      .prepare(`PRAGMA ${str}`)
      .all()
      .map((r) => ({ ...r }));
    if (simple) return rows[0] ? Object.values(rows[0])[0] : undefined;
    return rows;
  }

  // sql.transaction(fn) devolve uma funcao; chamar ela executa fn dentro de BEGIN/COMMIT.
  // Transacoes aninhadas viram SAVEPOINT.
  transaction(fn) {
    const run = (...args) => {
      const nested = this._depth > 0;
      const sp = `sp_${this._depth}`;
      this.db.exec(nested ? `SAVEPOINT ${sp}` : 'BEGIN');
      this._depth++;
      let result;
      try {
        result = fn(...args);
      } catch (err) {
        this._depth--;
        try {
          this.db.exec(nested ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK');
        } catch {
          /* ja desfeito */
        }
        throw err;
      }
      this._depth--;
      this.db.exec(nested ? `RELEASE ${sp}` : 'COMMIT');
      return result;
    };
    run.immediate = run;
    run.deferred = run;
    run.exclusive = run;
    return run;
  }

  close() {
    this.db.close();
  }
}

module.exports = Database;
