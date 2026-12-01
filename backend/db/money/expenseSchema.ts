import { addColumnIfMissing, type AppDatabase } from '../core'

export function migrateAccountExpenses(db: AppDatabase) {
  db.transaction(() => {
    addColumnIfMissing(db, 'account_entries', 'expense_subtype', "TEXT NOT NULL DEFAULT ''")
    addColumnIfMissing(db, 'account_entries', 'purchase_record_id', 'INTEGER')
    addColumnIfMissing(db, 'purchase_records', 'payment_version', 'INTEGER NOT NULL DEFAULT 1')
    addColumnIfMissing(db, 'purchase_orders', 'payment_version', 'INTEGER NOT NULL DEFAULT 1')
    // Early standalone databases predate these optional payment details.
    addColumnIfMissing(db, 'purchase_records', 'pay_amount', 'REAL')
    addColumnIfMissing(db, 'purchase_records', 'pay_date', 'TEXT')
    addColumnIfMissing(db, 'purchase_records', 'pay_diff_reason', "TEXT NOT NULL DEFAULT ''")
    addColumnIfMissing(db, 'purchase_records', 'pay_diff_note', "TEXT NOT NULL DEFAULT ''")
    addColumnIfMissing(db, 'purchase_orders', 'pay_diff_reason', "TEXT NOT NULL DEFAULT ''")
    addColumnIfMissing(db, 'purchase_orders', 'pay_diff_note', "TEXT NOT NULL DEFAULT ''")
    addColumnIfMissing(db, 'purchase_orders', 'ledger_base_pay_amount', 'REAL')
    addColumnIfMissing(db, 'purchase_orders', 'ledger_base_pay_date', 'TEXT')
    addColumnIfMissing(db, 'purchase_orders', 'ledger_base_pay_method', 'TEXT')

    db.exec(`
      CREATE TABLE IF NOT EXISTS account_entry_logistics_numbers (
        entry_id INTEGER NOT NULL REFERENCES account_entries(id) ON DELETE CASCADE,
        position INTEGER NOT NULL, tracking_no TEXT NOT NULL,
        PRIMARY KEY (entry_id, tracking_no)
      );
      CREATE INDEX IF NOT EXISTS idx_account_logistics_number ON account_entry_logistics_numbers(tracking_no);
      CREATE TABLE IF NOT EXISTS account_entry_purchase_items (
        entry_id INTEGER NOT NULL REFERENCES account_entries(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        purchase_record_id INTEGER NOT NULL UNIQUE REFERENCES purchase_records(id),
        amount_cents INTEGER NOT NULL,
        diff_reason TEXT NOT NULL DEFAULT '',
        diff_note TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (entry_id, purchase_record_id)
      );
      CREATE INDEX IF NOT EXISTS idx_account_entry_purchase_entry ON account_entry_purchase_items(entry_id);
    `)
    addColumnIfMissing(db, 'account_entry_purchase_items', 'diff_reason', "TEXT NOT NULL DEFAULT ''")
    addColumnIfMissing(db, 'account_entry_purchase_items', 'diff_note', "TEXT NOT NULL DEFAULT ''")

    const orderItemsDef = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'account_entry_purchase_order_items'",
    ).get() as { sql?: string } | undefined
    if (!orderItemsDef?.sql) {
      db.exec(`
        CREATE TABLE account_entry_purchase_order_items (
          entry_id INTEGER NOT NULL REFERENCES account_entries(id) ON DELETE CASCADE,
          position INTEGER NOT NULL,
          purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
          amount_cents INTEGER NOT NULL,
          diff_reason TEXT NOT NULL DEFAULT '',
          diff_note TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (entry_id, purchase_order_id)
        );
      `)
    } else if (/\bUNIQUE\b/i.test(orderItemsDef.sql)) {
      // Old 1-to-1 schema: preserve pre-ledger manual payment baseline on purchase_orders,
      // then rebuild without UNIQUE(purchase_order_id) so orders support multi-installment payments.
      db.exec(`
        UPDATE purchase_orders
        SET ledger_base_pay_amount = (
              SELECT i.previous_pay_amount FROM account_entry_purchase_order_items i
              WHERE i.purchase_order_id = purchase_orders.id LIMIT 1
            ),
            ledger_base_pay_date = (
              SELECT i.previous_pay_date FROM account_entry_purchase_order_items i
              WHERE i.purchase_order_id = purchase_orders.id LIMIT 1
            ),
            ledger_base_pay_method = (
              SELECT i.previous_pay_method FROM account_entry_purchase_order_items i
              WHERE i.purchase_order_id = purchase_orders.id LIMIT 1
            )
        WHERE ledger_base_pay_amount IS NULL
          AND id IN (SELECT purchase_order_id FROM account_entry_purchase_order_items);
        CREATE TABLE account_entry_purchase_order_items__new (
          entry_id INTEGER NOT NULL REFERENCES account_entries(id) ON DELETE CASCADE,
          position INTEGER NOT NULL,
          purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id),
          amount_cents INTEGER NOT NULL,
          diff_reason TEXT NOT NULL DEFAULT '',
          diff_note TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (entry_id, purchase_order_id)
        );
        INSERT INTO account_entry_purchase_order_items__new(entry_id, position, purchase_order_id, amount_cents, diff_reason, diff_note)
        SELECT entry_id, position, purchase_order_id, amount_cents, '', ''
        FROM account_entry_purchase_order_items;
        DROP TABLE account_entry_purchase_order_items;
        ALTER TABLE account_entry_purchase_order_items__new RENAME TO account_entry_purchase_order_items;
      `)
    } else {
      addColumnIfMissing(db, 'account_entry_purchase_order_items', 'diff_reason', "TEXT NOT NULL DEFAULT ''")
      addColumnIfMissing(db, 'account_entry_purchase_order_items', 'diff_note', "TEXT NOT NULL DEFAULT ''")
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_account_entry_purchase_order_id ON account_entry_purchase_order_items(purchase_order_id);
      DROP TRIGGER IF EXISTS purchase_order_payment_version;
      CREATE TRIGGER purchase_order_payment_version
      AFTER UPDATE OF status, supplier_name, warehouse_id, date, pay_status, pay_amount, pay_date, pay_method, pay_diff_reason, pay_diff_note ON purchase_orders
      WHEN OLD.status IS NOT NEW.status OR OLD.supplier_name IS NOT NEW.supplier_name
        OR OLD.warehouse_id IS NOT NEW.warehouse_id OR OLD.date IS NOT NEW.date
        OR OLD.pay_status IS NOT NEW.pay_status OR OLD.pay_amount IS NOT NEW.pay_amount
        OR OLD.pay_date IS NOT NEW.pay_date OR OLD.pay_method IS NOT NEW.pay_method
        OR OLD.pay_diff_reason IS NOT NEW.pay_diff_reason OR OLD.pay_diff_note IS NOT NEW.pay_diff_note
      BEGIN UPDATE purchase_orders SET payment_version = OLD.payment_version + 1 WHERE id = NEW.id; END;
      INSERT OR IGNORE INTO account_entry_purchase_items(entry_id, position, purchase_record_id, amount_cents)
      SELECT id, 0, purchase_record_id, amount_cents
      FROM account_entries
      WHERE purchase_record_id IS NOT NULL
        AND purchase_record_id IN (SELECT id FROM purchase_records);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_account_purchase_record ON account_entries(purchase_record_id) WHERE purchase_record_id IS NOT NULL;
      UPDATE account_entries SET entry_type = '费用', expense_subtype = 'COST', version = version + 1 WHERE entry_type = '成本';
      UPDATE account_entries SET expense_subtype = 'DAILY' WHERE entry_type = '费用' AND expense_subtype = '';
      DROP TRIGGER IF EXISTS purchase_payment_version;
      CREATE TRIGGER purchase_payment_version AFTER UPDATE OF qty, price, subtotal, supplier_id, supplier_name, warehouse_id, code, spec, date, pay_status, pay_amount, pay_date, pay_method, pay_diff_reason, pay_diff_note ON purchase_records
      WHEN OLD.qty IS NOT NEW.qty OR OLD.price IS NOT NEW.price OR OLD.subtotal IS NOT NEW.subtotal
        OR OLD.supplier_id IS NOT NEW.supplier_id OR OLD.supplier_name IS NOT NEW.supplier_name OR OLD.warehouse_id IS NOT NEW.warehouse_id
        OR OLD.code IS NOT NEW.code OR OLD.spec IS NOT NEW.spec OR OLD.date IS NOT NEW.date
        OR OLD.pay_status IS NOT NEW.pay_status OR OLD.pay_amount IS NOT NEW.pay_amount OR OLD.pay_date IS NOT NEW.pay_date OR OLD.pay_method IS NOT NEW.pay_method
        OR OLD.pay_diff_reason IS NOT NEW.pay_diff_reason OR OLD.pay_diff_note IS NOT NEW.pay_diff_note
      BEGIN UPDATE purchase_records SET payment_version = OLD.payment_version + 1 WHERE id = NEW.id; END;
    `)
  })()
}
