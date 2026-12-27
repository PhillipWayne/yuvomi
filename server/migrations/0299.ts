export default {
  version: 299,
  description: 'bank: categorisation rules, personal limits, dismissed limit notices',
  up(db: import('../authorize/index.ts').Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS budget_bank_rules (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        term        TEXT NOT NULL CHECK (length(term) BETWEEN 2 AND 100),
        field       TEXT NOT NULL CHECK (field IN ('merchant', 'remittance', 'both')),
        category    TEXT NOT NULL,
        subcategory TEXT NOT NULL DEFAULT '',
        sort_order  INTEGER NOT NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bank_rules_owner ON budget_bank_rules(owner_id, sort_order);

      CREATE TABLE IF NOT EXISTS budget_personal_limits (
        user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        category TEXT NOT NULL,
        amount   REAL NOT NULL CHECK (amount > 0),
        PRIMARY KEY (user_id, category)
      );

      CREATE TABLE IF NOT EXISTS budget_limit_dismissals (
        user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind     TEXT NOT NULL CHECK (kind IN ('household', 'personal')),
        category TEXT NOT NULL,
        month    TEXT NOT NULL,
        PRIMARY KEY (user_id, kind, category, month)
      );
    `);
  },
};
