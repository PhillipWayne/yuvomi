export default {
  version: 301,
  description: 'budget_accounts.bank_account_key and analysis indexes on budget_entries',
  up(db: import('../authorize/index.ts').Database) {
    const cols = db.prepare('PRAGMA table_info(budget_accounts)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'bank_account_key')) {
      db.exec('ALTER TABLE budget_accounts ADD COLUMN bank_account_key TEXT');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_budget_entries_origin_category ON budget_entries(origin, category)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_budget_entries_merchant ON budget_entries(merchant)');
  },
};
