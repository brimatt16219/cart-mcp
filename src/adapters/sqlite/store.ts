import type { DatabaseSync } from 'node:sqlite';
import type { Cart } from '../../domain/cart.ts';
import type { Checkout } from '../../domain/checkout.ts';
import type { Order } from '../../domain/order.ts';
import type {
  CartRepository,
  CheckoutRepository,
  OrderRepository,
} from '../../ports/repositories.ts';
import type { AuditEntry, AuditLog } from '../../ports/system.ts';

/**
 * Stores backed by SQLite through Node's built-in driver, for a single node
 * that has to keep carts, checkouts and orders across restarts.
 *
 * Each record is one row: the columns that are searched or constrained, plus
 * the whole record as JSON. The domain objects are plain data, so nothing is
 * lost in the round trip, and adding a field needs no migration.
 */

const SCHEMA_VERSION = 1;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS carts (
    owner TEXT NOT NULL,
    id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (owner, id)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS checkouts (
    owner TEXT NOT NULL,
    id TEXT NOT NULL,
    cart_id TEXT NOT NULL,
    open INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (owner, id)
  ) WITHOUT ROWID;

  -- At most one open checkout per cart, enforced by the database.
  CREATE UNIQUE INDEX IF NOT EXISTS checkouts_open_by_cart
    ON checkouts (owner, cart_id) WHERE open = 1;

  CREATE TABLE IF NOT EXISTS orders (
    owner TEXT NOT NULL,
    id TEXT NOT NULL,
    checkout_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (owner, id),
    -- At most one order per checkout, enforced by the database.
    UNIQUE (owner, checkout_id)
  ) WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    principal TEXT NOT NULL,
    action TEXT NOT NULL,
    data TEXT NOT NULL
  );
`;

interface DataRow {
  data: string;
}

function parse<T>(row: unknown): T | undefined {
  return row === undefined ? undefined : (JSON.parse((row as DataRow).data) as T);
}

function isOpen(checkout: Checkout): boolean {
  return checkout.status !== 'completed' && checkout.status !== 'canceled';
}

export interface SqliteStore {
  readonly carts: CartRepository;
  readonly checkouts: CheckoutRepository;
  readonly orders: OrderRepository;
  readonly audit: AuditLog & {
    /** The most recent entries, oldest first. */
    entries(limit?: number): AuditEntry[];
  };
  close(): void;
}

/**
 * Opens the database at the given path, creating it and its tables if needed.
 * Pass ":memory:" for a database that lives only as long as the process.
 */
export function openSqliteStore(path: string): SqliteStore {
  // Loaded on demand so that the driver, and the warning older Node versions
  // print when it loads, only appear when SQLite is in use.
  const sqlite = process.getBuiltinModule('node:sqlite');
  const db: DatabaseSync = new sqlite.DatabaseSync(path);

  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  const found = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (found > SCHEMA_VERSION) {
    db.close();
    throw new Error(
      `The database at ${path} was written by a newer version of cart-mcp (schema ${found}, this build understands ${SCHEMA_VERSION}).`,
    );
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);

  const getCart = db.prepare('SELECT data FROM carts WHERE owner = ? AND id = ?');
  const saveCart = db.prepare(
    `INSERT INTO carts (owner, id, updated_at, data) VALUES (?, ?, ?, ?)
     ON CONFLICT (owner, id) DO UPDATE SET updated_at = excluded.updated_at, data = excluded.data`,
  );

  const getCheckout = db.prepare('SELECT data FROM checkouts WHERE owner = ? AND id = ?');
  const findOpenCheckout = db.prepare(
    'SELECT data FROM checkouts WHERE owner = ? AND cart_id = ? AND open = 1',
  );
  const saveCheckout = db.prepare(
    `INSERT INTO checkouts (owner, id, cart_id, open, updated_at, data) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (owner, id) DO UPDATE SET
       cart_id = excluded.cart_id, open = excluded.open,
       updated_at = excluded.updated_at, data = excluded.data`,
  );

  const getOrder = db.prepare('SELECT data FROM orders WHERE owner = ? AND id = ?');
  const getOrderByCheckout = db.prepare(
    'SELECT data FROM orders WHERE owner = ? AND checkout_id = ?',
  );
  const insertOrder = db.prepare(
    `INSERT INTO orders (owner, id, checkout_id, created_at, data) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT DO NOTHING`,
  );

  const insertAudit = db.prepare(
    'INSERT INTO audit_log (at, principal, action, data) VALUES (?, ?, ?, ?)',
  );
  const recentAudit = db.prepare(
    'SELECT data FROM (SELECT seq, data FROM audit_log ORDER BY seq DESC LIMIT ?) ORDER BY seq',
  );

  return {
    carts: {
      async get(owner, id) {
        return parse<Cart>(getCart.get(owner, id));
      },
      async save(cart) {
        saveCart.run(cart.owner, cart.id, cart.updatedAt, JSON.stringify(cart));
      },
    },

    checkouts: {
      async get(owner, id) {
        return parse<Checkout>(getCheckout.get(owner, id));
      },
      async findOpenByCart(owner, cartId) {
        return parse<Checkout>(findOpenCheckout.get(owner, cartId));
      },
      async save(checkout) {
        saveCheckout.run(
          checkout.owner,
          checkout.id,
          checkout.cartId,
          isOpen(checkout) ? 1 : 0,
          checkout.updatedAt,
          JSON.stringify(checkout),
        );
      },
    },

    orders: {
      async get(owner, id) {
        return parse<Order>(getOrder.get(owner, id));
      },
      async insertIfAbsent(order) {
        // The unique constraint decides the winner, so two attempts for the same
        // checkout cannot both insert, whatever order they arrive in.
        insertOrder.run(
          order.owner,
          order.id,
          order.checkoutId,
          order.createdAt,
          JSON.stringify(order),
        );
        const stored = parse<Order>(getOrderByCheckout.get(order.owner, order.checkoutId));
        if (!stored) {
          throw new Error(`An order with the ID ${order.id} already exists for another checkout`);
        }
        return stored;
      },
    },

    audit: {
      async record(entry) {
        insertAudit.run(entry.at, entry.principal, entry.action, JSON.stringify(entry));
      },
      entries(limit = 1000) {
        return recentAudit.all(limit).flatMap((row) => parse<AuditEntry>(row) ?? []);
      },
    },

    close() {
      db.close();
    },
  };
}
