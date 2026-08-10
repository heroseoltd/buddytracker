import * as SQLite from 'expo-sqlite';
import type * as Location from 'expo-location';

const DB_NAME = 'spike-log.db';

/**
 * Regenerated every time the JS runtime starts.
 *
 * This is the relaunch detector. When the OS kills the app and later revives it
 * to deliver a location, the bundle is evaluated again and a new id appears in
 * the log. So the number of distinct session ids across a walk is the number of
 * runtime restarts, and a fix carrying a new id is direct evidence that tracking
 * recovered from a kill rather than never having stopped.
 */
export const SESSION_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export type FixRow = {
  id: number;
  session_id: string;
  recorded_at: number;
  received_at: number;
  lat: number;
  lng: number;
  accuracy: number | null;
  altitude: number | null;
  altitude_accuracy: number | null;
  speed: number | null;
  heading: number | null;
  mocked: number | null;
  app_state: string | null;
  battery: number | null;
  low_power: number | null;
};

export type EventRow = {
  id: number;
  session_id: string;
  at: number;
  kind: string;
  detail: string | null;
};

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync(DB_NAME)
      .then(async (db) => {
        await db.execAsync(`
          PRAGMA journal_mode = WAL;
          CREATE TABLE IF NOT EXISTS fixes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            recorded_at INTEGER NOT NULL,
            received_at INTEGER NOT NULL,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            accuracy REAL,
            altitude REAL,
            altitude_accuracy REAL,
            speed REAL,
            heading REAL,
            mocked INTEGER,
            app_state TEXT,
            battery REAL,
            low_power INTEGER
          );
          CREATE INDEX IF NOT EXISTS fixes_recorded_at ON fixes (recorded_at);
          CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            at INTEGER NOT NULL,
            kind TEXT NOT NULL,
            detail TEXT
          );
        `);
        return db;
      })
      .catch((err) => {
        // Don't leave a permanently rejected promise cached — a transient open
        // failure in a background task would otherwise poison every later write
        // for the life of the runtime.
        dbPromise = null;
        throw err;
      });
  }
  return dbPromise;
}

export async function logEvent(kind: string, detail?: string): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync('INSERT INTO events (session_id, at, kind, detail) VALUES (?, ?, ?, ?)', [
      SESSION_ID,
      Date.now(),
      kind,
      detail ?? null,
    ]);
  } catch {
    // Logging must never throw into a background task and abort it.
  }
}

export async function insertFixes(
  locations: Location.LocationObject[],
  receivedAt: number,
  appState: string,
  battery: number | null,
  lowPower: boolean | null
): Promise<void> {
  if (locations.length === 0) return;
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    for (const loc of locations) {
      await db.runAsync(
        `INSERT INTO fixes (
           session_id, recorded_at, received_at, lat, lng, accuracy, altitude,
           altitude_accuracy, speed, heading, mocked, app_state, battery, low_power
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          SESSION_ID,
          loc.timestamp,
          receivedAt,
          loc.coords.latitude,
          loc.coords.longitude,
          loc.coords.accuracy ?? null,
          loc.coords.altitude ?? null,
          loc.coords.altitudeAccuracy ?? null,
          loc.coords.speed ?? null,
          loc.coords.heading ?? null,
          loc.mocked == null ? null : loc.mocked ? 1 : 0,
          appState,
          battery,
          lowPower == null ? null : lowPower ? 1 : 0,
        ]
      );
    }
  });
}

export async function readFixes(): Promise<FixRow[]> {
  const db = await getDb();
  return db.getAllAsync<FixRow>('SELECT * FROM fixes ORDER BY recorded_at ASC, id ASC');
}

export async function readEvents(): Promise<EventRow[]> {
  const db = await getDb();
  return db.getAllAsync<EventRow>('SELECT * FROM events ORDER BY at ASC, id ASC');
}

export async function resetLog(): Promise<void> {
  const db = await getDb();
  await db.execAsync('DELETE FROM fixes; DELETE FROM events;');
}
