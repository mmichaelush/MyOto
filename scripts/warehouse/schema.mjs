export const warehouseId = 0x4d594f54;

export function openSchema(db) {
  db.exec(
    'PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE',
  );
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    const { application_id: application } = db
      .prepare('PRAGMA application_id')
      .get();
    const schemaExists = db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1",
      )
      .get();
    if (version === 0 && application === 0 && !schemaExists) {
      db.exec(`
        CREATE TABLE raw_object (sha TEXT PRIMARY KEY, bytes INTEGER NOT NULL) STRICT;
        CREATE TABLE raw_chunk (
          sha TEXT NOT NULL REFERENCES raw_object(sha),
          part INTEGER NOT NULL,
          bytes BLOB NOT NULL,
          PRIMARY KEY (sha, part)
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE snapshot (
          id INTEGER PRIMARY KEY, source TEXT NOT NULL, revision TEXT NOT NULL,
          observed TEXT NOT NULL, license TEXT, format TEXT NOT NULL,
          sha TEXT NOT NULL REFERENCES raw_object(sha),
          input_rows INTEGER NOT NULL DEFAULT 0,
          unresolved INTEGER NOT NULL DEFAULT 0,
          UNIQUE(source, revision, observed)
        ) STRICT;
        CREATE TABLE vehicle (id INTEGER PRIMARY KEY, vin TEXT NOT NULL UNIQUE) STRICT;
        CREATE TABLE vehicle_state (
          id INTEGER PRIMARY KEY, vehicle INTEGER NOT NULL REFERENCES vehicle(id),
          digest TEXT NOT NULL, plate TEXT, odometer INTEGER, test_date TEXT,
          engine TEXT, owner_kind TEXT, maker TEXT, model TEXT, engine_model TEXT,
          UNIQUE (vehicle, digest)
        ) STRICT;
        CREATE TABLE evidence (
          snapshot INTEGER NOT NULL REFERENCES snapshot(id),
          row_number INTEGER NOT NULL,
          state INTEGER NOT NULL REFERENCES vehicle_state(id),
          PRIMARY KEY (snapshot, row_number)
        ) STRICT, WITHOUT ROWID;
        CREATE INDEX evidence_state ON evidence(state, snapshot);
        CREATE INDEX state_plate ON vehicle_state(plate, vehicle);
        CREATE VIEW plate_history AS
          SELECT DISTINCT state.vehicle, state.plate, snapshot.observed, snapshot.source
          FROM evidence JOIN snapshot ON snapshot.id = evidence.snapshot
          JOIN vehicle_state state ON state.id = evidence.state WHERE state.plate IS NOT NULL;
        CREATE TRIGGER raw_object_no_update BEFORE UPDATE ON raw_object BEGIN
          SELECT RAISE(ABORT, 'Raw object is immutable');
        END;
        CREATE TRIGGER raw_chunk_no_update BEFORE UPDATE ON raw_chunk BEGIN
          SELECT RAISE(ABORT, 'Raw chunk is immutable');
        END;
        CREATE TRIGGER raw_object_no_delete BEFORE DELETE ON raw_object BEGIN
          SELECT RAISE(ABORT, 'Raw object is immutable');
        END;
        CREATE TRIGGER raw_chunk_no_delete BEFORE DELETE ON raw_chunk BEGIN
          SELECT RAISE(ABORT, 'Raw chunk is immutable');
        END;
        PRAGMA application_id = ${warehouseId};
        PRAGMA user_version = 1;
      `);
    } else if (![1, 2].includes(version) || application !== warehouseId) {
      throw new Error('Unsupported warehouse schema version');
    }
    if (version < 2) {
      db.exec(`
        CREATE TRIGGER sealed_raw_chunk_no_insert BEFORE INSERT ON raw_chunk
        WHEN EXISTS (SELECT 1 FROM snapshot WHERE sha=NEW.sha) BEGIN
          SELECT RAISE(ABORT, 'Raw object is sealed');
        END;
        CREATE INDEX snapshot_raw_object ON snapshot(sha);
        CREATE TRIGGER snapshot_provenance_no_update
        BEFORE UPDATE OF source, revision, observed, license, format, sha ON snapshot BEGIN
          SELECT RAISE(ABORT, 'Snapshot provenance is immutable');
        END;
        CREATE TRIGGER snapshot_no_delete BEFORE DELETE ON snapshot BEGIN
          SELECT RAISE(ABORT, 'Snapshot provenance is immutable');
        END;
        PRAGMA user_version = 2;
      `);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
