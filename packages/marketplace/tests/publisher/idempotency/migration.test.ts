import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'

import {
  MARKETPLACE_SQLITE_SCHEMA_VERSION,
  MarketplacePublisherMutationTerminalError,
  createMarketplacePublisherMutationResponse,
  createSqliteMarketplaceRepository
} from '@open-pencil/marketplace'

import { databasePath, NOW, request, digest, temporaryDirectories } from './fixtures'

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

describe('Marketplace Publisher SQLite idempotency migration', () => {
  test('atomically migrates an exact schema-v1 database and preserves its nonce', async () => {
    const path = databasePath()
    const initialized = createSqliteMarketplaceRepository({ path, now: () => NOW })
    await initialized.close()

    const legacy = new Database(path, { strict: true })
    legacy.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE marketplace_publication_completion_receipts;
      DROP TABLE marketplace_publication_reservation;
      DROP TABLE marketplace_publisher_mutation_receipts;
      DROP INDEX marketplace_nonces_expiry;
      ALTER TABLE marketplace_nonces RENAME TO marketplace_nonces_v2;
      CREATE TABLE marketplace_nonces (
        publisher_id TEXT NOT NULL,
        nonce TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (publisher_id, nonce)
      );
      INSERT INTO marketplace_nonces (publisher_id, nonce, expires_at)
        VALUES ('legacy-publisher', 'legacynonce000001', ${NOW + 60_000});
      DROP TABLE marketplace_nonces_v2;
      CREATE INDEX marketplace_nonces_expiry
        ON marketplace_nonces (expires_at);
      UPDATE marketplace_state SET schema_version = 1 WHERE id = 1;
    `)
    legacy.close(false)

    const migrated = createSqliteMarketplaceRepository({ path, now: () => NOW })
    expect(
      await migrated.nonces.consume(
        'publisher-request-v2',
        'legacy-publisher',
        'legacynonce000001',
        NOW + 60_000
      )
    ).toBe(false)
    await migrated.close()

    const inspected = new Database(path, { readonly: true, strict: true })
    expect(
      inspected
        .query<{ schema_version: number }, []>(
          'SELECT schema_version FROM marketplace_state WHERE id = 1'
        )
        .get()?.schema_version
    ).toBe(MARKETPLACE_SQLITE_SCHEMA_VERSION)
    expect(
      inspected
        .query<{ count: number }, []>(
          'SELECT COUNT(*) AS count FROM marketplace_publisher_mutation_receipts'
        )
        .get()?.count
    ).toBe(0)
    inspected.close(false)
  })

  test('migrates schema-v2 success receipts before accepting terminal responses', async () => {
    const path = databasePath()
    const initialized = createSqliteMarketplaceRepository({ path, now: () => NOW })
    const committed = await initialized.executePublisherMutation(
      request(),
      NOW,
      async (transaction) => {
        const publisher = await transaction.createPublisher(
          { id: 'sqlite-publisher', displayName: 'SQLite Publisher' },
          { actor: 'publisher:sqlite-publisher', time: '2026-08-27T12:00:00.000Z' }
        )
        return createMarketplacePublisherMutationResponse('publisher.register', publisher)
      }
    )
    await initialized.close()

    const legacy = new Database(path, { strict: true })
    legacy.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE marketplace_publication_completion_receipts;
      DROP TABLE marketplace_publication_reservation;
      ALTER TABLE marketplace_publisher_mutation_receipts
        RENAME TO marketplace_publisher_mutation_receipts_v3;
      CREATE TABLE marketplace_publisher_mutation_receipts (
        namespace TEXT NOT NULL CHECK (namespace = 'publisher-request-v2'),
        publisher_id TEXT NOT NULL,
        nonce TEXT NOT NULL,
        auth_version INTEGER NOT NULL CHECK (auth_version = 2),
        operation TEXT NOT NULL,
        audience TEXT NOT NULL,
        key_id TEXT NOT NULL,
        method TEXT NOT NULL CHECK (method = 'POST'),
        target TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        fresh_until INTEGER NOT NULL,
        body_digest TEXT NOT NULL,
        request_digest TEXT NOT NULL,
        signature_digest TEXT NOT NULL,
        response_status INTEGER NOT NULL CHECK (response_status IN (200, 201)),
        response_json TEXT NOT NULL,
        response_digest TEXT NOT NULL,
        response_byte_length INTEGER NOT NULL CHECK (response_byte_length > 0),
        committed_at INTEGER NOT NULL,
        PRIMARY KEY (namespace, publisher_id, nonce),
        FOREIGN KEY (namespace, publisher_id, nonce)
          REFERENCES marketplace_nonces (namespace, subject_id, nonce)
          ON DELETE CASCADE
      );
      INSERT INTO marketplace_publisher_mutation_receipts
      SELECT * FROM marketplace_publisher_mutation_receipts_v3;
      DROP TABLE marketplace_publisher_mutation_receipts_v3;
      UPDATE marketplace_state SET schema_version = 2 WHERE id = 1;
    `)
    legacy.close(false)

    const migrated = createSqliteMarketplaceRepository({ path, now: () => NOW })
    const replayed = await migrated.executePublisherMutation(request(), NOW, async () => {
      throw new Error('the migrated success receipt must replay')
    })
    expect(replayed.source).toBe('replayed')
    expect(replayed.response).toEqual(committed.response)
    await migrated.close()

    const inspected = new Database(path, { readonly: true, strict: true })
    expect(
      inspected
        .query<{ schema_version: number }, []>(
          'SELECT schema_version FROM marketplace_state WHERE id = 1'
        )
        .get()?.schema_version
    ).toBe(MARKETPLACE_SQLITE_SCHEMA_VERSION)
    inspected.close(false)
  })

  test('fails closed when a persisted exact response digest is tampered', async () => {
    const path = databasePath()
    const repository = createSqliteMarketplaceRepository({ path, now: () => NOW })
    await repository.executePublisherMutation(request(), NOW, async (transaction) => {
      const publisher = await transaction.createPublisher(
        { id: 'sqlite-publisher', displayName: 'SQLite Publisher' },
        { actor: 'publisher:sqlite-publisher', time: '2026-08-27T12:00:00.000Z' }
      )
      return createMarketplacePublisherMutationResponse('publisher.register', publisher)
    })
    await repository.close()

    const tampered = new Database(path, { strict: true })
    tampered
      .query('UPDATE marketplace_publisher_mutation_receipts SET response_digest = ?')
      .run('A'.repeat(43))
    tampered.close(false)

    const reopened = createSqliteMarketplaceRepository({ path, now: () => NOW })
    await expect(reopened.snapshot()).rejects.toThrow(/response digest/i)
    await reopened.close()
  })

  test('rejects a re-digested arbitrary terminal error string', async () => {
    const path = databasePath()
    const repository = createSqliteMarketplaceRepository({ path, now: () => NOW })
    await repository.executePublisherMutation(request(), NOW, async () => {
      throw new MarketplacePublisherMutationTerminalError('state-conflict')
    })
    await repository.close()

    const arbitrary = JSON.stringify({ error: 'arbitrary internal exception text' })
    const tampered = new Database(path, { strict: true })
    tampered
      .query(
        `UPDATE marketplace_publisher_mutation_receipts
         SET response_json = ?, response_digest = ?, response_byte_length = ?`
      )
      .run(arbitrary, digest(arbitrary), new TextEncoder().encode(arbitrary).byteLength)
    tampered.close(false)

    const reopened = createSqliteMarketplaceRepository({ path, now: () => NOW })
    await expect(reopened.snapshot()).rejects.toThrow(/supported failure/i)
    await reopened.close()
  })
})
