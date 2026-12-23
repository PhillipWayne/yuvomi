export default {
  version: 300,
  description: 'budget_entries: bank columns (origin, merchant, remittance, ...) with neutral defaults',
  // Vorgabewerte lassen Bestandszeilen unveraendert: origin 'manual',
  // category_manual 0, alle uebrigen Spalten NULL.
  up(db: import('../authorize/index.ts').Database) {
    const cols = (db.prepare('PRAGMA table_info(budget_entries)').all() as Array<{ name: string }>).map((c) => c.name);
    const add = (name: string, ddl: string) => {
      if (!cols.includes(name)) db.exec(`ALTER TABLE budget_entries ADD COLUMN ${name} ${ddl}`);
    };
    add('origin', "TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','bank'))");
    add('merchant', 'TEXT');
    add('remittance', 'TEXT');
    add('bank_booking_date', 'TEXT');
    add('category_manual', 'INTEGER NOT NULL DEFAULT 0');
    add('rule_id', 'INTEGER REFERENCES budget_bank_rules(id) ON DELETE SET NULL');
    add('bank_match_prev', 'TEXT');
  },
};
