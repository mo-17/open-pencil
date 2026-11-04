import type { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'

export function accountDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** Run explicitly during installation, never from a request handler. */
export function migrateAccountControls(database: Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS marketplace_account_limits (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS marketplace_account_mail (
      id TEXT PRIMARY KEY, recipient TEXT NOT NULL, kind TEXT NOT NULL,
      url TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next INTEGER NOT NULL,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS marketplace_account_links (
      digest TEXT PRIMARY KEY, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS marketplace_account_version (version INTEGER PRIMARY KEY);
    INSERT OR IGNORE INTO marketplace_account_version VALUES (1);
  `)
  database.exec(`
    CREATE TABLE IF NOT EXISTS marketplace_account_administrators (
      userId TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS marketplace_account_bootstrap (id INTEGER PRIMARY KEY CHECK (id = 1));
    CREATE TABLE IF NOT EXISTS marketplace_smtp_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, encrypted TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS marketplace_account_admin_audit (
      id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
      revision INTEGER NOT NULL, at INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO marketplace_account_version VALUES (2);
  `)
  const version =
    database
      .query<{ version: number }, []>(
        'SELECT MAX(version) AS version FROM marketplace_account_version'
      )
      .get()?.version ?? 0
  if (version < 3)
    database.transaction(() => {
      database.exec(`
      CREATE TABLE marketplace_verification_records (
        id TEXT PRIMARY KEY, tokenDigest TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL, purpose TEXT NOT NULL,
        createdAt INTEGER, queuedAt INTEGER, expiresAt INTEGER NOT NULL,
        deliveryState TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        lastAttemptAt INTEGER, acceptedAt INTEGER, redeemedAt INTEGER, usedAt INTEGER,
        lastErrorCode TEXT
      );
      CREATE INDEX marketplace_verification_records_order
        ON marketplace_verification_records(COALESCE(queuedAt, createdAt, expiresAt) DESC, id DESC);
      CREATE INDEX marketplace_verification_records_email ON marketplace_verification_records(email);
    `)
      const pending = database
        .query<
          { id: string; recipient: string; kind: string; attempts: number; expires: number },
          []
        >('SELECT id, recipient, kind, attempts, expires FROM marketplace_account_mail')
        .all()
      for (const mail of pending)
        database
          .query(`INSERT INTO marketplace_verification_records
      (id, tokenDigest, email, purpose, expiresAt, deliveryState, attempts) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(
            crypto.randomUUID(),
            mail.id,
            mail.recipient,
            mail.kind,
            mail.expires,
            mail.attempts >= 5 ? 'failed' : 'queued',
            mail.attempts
          )
      database.exec('INSERT INTO marketplace_account_version VALUES (3)')
    })()
  if (version < 4)
    database.transaction(() => {
      database.exec(`
      CREATE TABLE marketplace_account_status (
        userId TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('active', 'disabled', 'deleted')),
        version INTEGER NOT NULL, changedAt INTEGER NOT NULL
      );
      CREATE TABLE marketplace_account_reauthentication (
        sessionId TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
        expiresAt INTEGER NOT NULL
      );
      CREATE TABLE marketplace_account_user_audit (
        id TEXT PRIMARY KEY, actor TEXT NOT NULL, target TEXT NOT NULL,
        action TEXT NOT NULL, revision INTEGER NOT NULL, at INTEGER NOT NULL
      );
      INSERT INTO marketplace_account_version VALUES (4);
    `)
    })()
  if (version < 5)
    database.transaction(() => {
      database.exec(`CREATE TABLE marketplace_catalog_display (
      pluginId TEXT PRIMARY KEY, valueJson TEXT NOT NULL
    );
    CREATE TABLE marketplace_catalog_display_audit (
      id INTEGER PRIMARY KEY, pluginId TEXT NOT NULL, target TEXT NOT NULL,
      actor TEXT NOT NULL, reason TEXT NOT NULL, revision INTEGER NOT NULL,
      beforeJson TEXT, afterJson TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX marketplace_catalog_display_audit_target ON marketplace_catalog_display_audit(pluginId,at DESC,id DESC);
    INSERT INTO marketplace_account_version VALUES(5);`)
    })()
}

export function assertAccountDatabase(database: Database): void {
  const row = database
    .query<{ version: number }, []>(
      'SELECT MAX(version) AS version FROM marketplace_account_version'
    )
    .get()
  if (row?.version !== 5)
    throw new Error('Migrate the separate marketplace account database first.')
}

export function consumeAccountLimit(
  database: Database,
  key: string,
  maximum: number,
  seconds: number
): boolean {
  const now = Date.now()
  // One atomic statement also handles concurrent requests and process restarts.
  const row = database
    .query<{ count: number }, [string, number, number]>(`
    INSERT INTO marketplace_account_limits VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET
      count = CASE WHEN until <= ?3 THEN 1 ELSE count + 1 END,
      until = CASE WHEN until <= ?3 THEN excluded.until ELSE until END
    RETURNING count
  `)
    .get(accountDigest(key), now + seconds * 1000, now)
  return row !== null && row.count <= maximum
}

export function takeAccountLink(database: Database, token: string): boolean {
  return database.transaction(() => {
    const row = database
      .query<{ digest: string }, [string, number]>(
        'DELETE FROM marketplace_account_links WHERE digest = ? AND expires > ? RETURNING digest'
      )
      .get(accountDigest(token), Date.now())
    if (!row) return false
    database
      .query('UPDATE marketplace_verification_records SET redeemedAt = ? WHERE tokenDigest = ?')
      .run(Date.now(), row.digest)
    return true
  })()
}

export function completeAccountLink(database: Database, digest: string): void {
  database
    .query(
      'UPDATE marketplace_verification_records SET usedAt = ? WHERE tokenDigest = ? AND redeemedAt IS NOT NULL'
    )
    .run(Date.now(), digest)
}
