export default {
  version: 298,
  description: 'bank: access, connections, linked accounts, transaction register, link flows',
  // Tabellen der Sparkassen-Integration (Pflichtenheft, Abschnitt „Datenmodell
  // und Datenhaltung“). Rein additiv: Bestandstabellen bleiben unberuehrt.
  // budget_bank_transactions.entry_id und budget_bank_accounts.budget_account_id
  // zeigen auf Bestandstabellen; die Kaskaden stehen wie im Pflichtenheft.
  up(db: import('../authorize/index.ts').Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS budget_bank_access (
        id               INTEGER PRIMARY KEY CHECK (id = 1),
        provider         TEXT NOT NULL CHECK (provider IN ('enablebanking')),
        credentials_enc  TEXT NOT NULL,
        environment      TEXT,
        created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at       TEXT NOT NULL,
        last_verified_at TEXT
      );

      CREATE TABLE IF NOT EXISTS budget_bank_connections (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider            TEXT NOT NULL,
        institution_name    TEXT NOT NULL,
        institution_country TEXT NOT NULL DEFAULT 'DE',
        session_ref_enc     TEXT,
        consent_granted_at  TEXT NOT NULL,
        consent_valid_until TEXT NOT NULL,
        revoked_at          TEXT,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS budget_bank_accounts (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        connection_id       INTEGER NOT NULL REFERENCES budget_bank_connections(id) ON DELETE CASCADE,
        budget_account_id   INTEGER NOT NULL UNIQUE REFERENCES budget_accounts(id) ON DELETE CASCADE,
        account_ref_enc     TEXT,
        iban                TEXT NOT NULL,
        account_key         TEXT NOT NULL UNIQUE,
        bank_name           TEXT,
        currency            TEXT NOT NULL CHECK (currency = 'EUR'),
        visibility          TEXT NOT NULL CHECK (visibility IN ('shared', 'private')),
        oldest_booking_date TEXT,
        imported_count      INTEGER NOT NULL DEFAULT 0,
        last_sync_at        TEXT,
        bank_balance        REAL,
        bank_balance_at     TEXT
      );

      CREATE TABLE IF NOT EXISTS budget_bank_transactions (
        txn_key           TEXT PRIMARY KEY,
        budget_account_id INTEGER REFERENCES budget_accounts(id) ON DELETE CASCADE,
        entry_id          INTEGER REFERENCES budget_entries(id) ON DELETE SET NULL,
        kind              TEXT NOT NULL CHECK (kind IN ('created', 'matched')),
        booking_date      TEXT NOT NULL,
        created_at        TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_bank_txn_entry ON budget_bank_transactions(entry_id);

      CREATE TABLE IF NOT EXISTS budget_bank_link_flows (
        id               TEXT PRIMARY KEY,
        user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_hash     TEXT NOT NULL,
        kind             TEXT NOT NULL CHECK (kind IN ('connect', 'renew')),
        connection_id    INTEGER REFERENCES budget_bank_connections(id) ON DELETE CASCADE,
        institution_name TEXT NOT NULL,
        result_enc       TEXT,
        created_at       TEXT NOT NULL,
        expires_at       TEXT NOT NULL
      );
    `);
  },
};
