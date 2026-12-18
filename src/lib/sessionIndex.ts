import { DatabaseSync } from 'node:sqlite';
import type { SessionData } from './types';

/**
 * Local SQLite index of session identity and the API calls that were actually logged.
 * JSON session files remain the source of the samples.
 */
export function indexSession(dbPath: string, session: SessionData): void {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      package_name TEXT,
      started_at TEXT,
      status TEXT,
      collection_source TEXT,
      sample_count INTEGER,
      api_count INTEGER
    );
    CREATE TABLE IF NOT EXISTS api_calls (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      method TEXT,
      endpoint TEXT,
      duration_ms INTEGER,
      status INTEGER,
      offset_ms INTEGER
    );
  `);
  db.prepare(
    `INSERT INTO sessions (session_id, package_name, started_at, status, collection_source, sample_count, api_count)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       package_name = excluded.package_name,
       status = excluded.status,
       collection_source = excluded.collection_source,
       sample_count = excluded.sample_count,
       api_count = excluded.api_count`
  ).run(
    session.sessionId,
    session.application.packageName,
    session.startTime,
    session.status,
    session.collectionSource ?? '',
    session.metrics.length,
    session.apis.length
  );
  db.prepare('DELETE FROM api_calls WHERE session_id = ?').run(session.sessionId);
  const insert = db.prepare(
    'INSERT INTO api_calls (id, session_id, method, endpoint, duration_ms, status, offset_ms) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const api of session.apis) {
    insert.run(api.id, session.sessionId, api.method, api.endpoint, api.durationMs, api.status, api.offsetMs);
  }
  db.close();
}
