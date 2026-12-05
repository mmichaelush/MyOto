import { standardVin } from '../vehicle-identity.mjs';

export const warehouseId = 0x4d594f54;
export const warehouseVersion = 4;

export function openSchema(db) {
  db.function('qualified_standard_vin', { deterministic: true }, standardVin);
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
    } else if (
      version < 1 ||
      version > warehouseVersion ||
      application !== warehouseId
    ) {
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
    if (version < 3) {
      db.exec(`
        ALTER TABLE snapshot ADD COLUMN parts_sealed INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE vehicle_state ADD COLUMN registration_date TEXT;
        ALTER TABLE vehicle_state ADD COLUMN road_start_date TEXT;
        ALTER TABLE vehicle_state ADD COLUMN measurement_date TEXT;

        CREATE TABLE snapshot_part (
          snapshot INTEGER NOT NULL REFERENCES snapshot(id),
          part_number INTEGER NOT NULL CHECK (part_number > 0),
          part_key TEXT NOT NULL,
          format TEXT NOT NULL,
          sha TEXT NOT NULL REFERENCES raw_object(sha),
          PRIMARY KEY (snapshot, part_number),
          UNIQUE (snapshot, part_key)
        ) STRICT, WITHOUT ROWID;
        CREATE INDEX snapshot_part_raw_object ON snapshot_part(sha);
        INSERT INTO snapshot_part SELECT id, 1, 'primary', format, sha FROM snapshot;
        UPDATE snapshot SET parts_sealed=1;

        DROP VIEW plate_history;
        ALTER TABLE evidence RENAME TO evidence_v2;
        CREATE TABLE evidence (
          snapshot INTEGER NOT NULL,
          row_number INTEGER NOT NULL,
          part_number INTEGER NOT NULL,
          source_row INTEGER NOT NULL,
          state INTEGER NOT NULL REFERENCES vehicle_state(id),
          PRIMARY KEY (snapshot, row_number),
          UNIQUE (snapshot, part_number, source_row),
          FOREIGN KEY (snapshot, part_number) REFERENCES snapshot_part(snapshot, part_number)
        ) STRICT, WITHOUT ROWID;
        INSERT INTO evidence SELECT snapshot, row_number, 1, row_number, state FROM evidence_v2;
        DROP TABLE evidence_v2;
        CREATE INDEX evidence_state ON evidence(state, snapshot);
        CREATE VIEW plate_history AS
          SELECT DISTINCT state.vehicle, state.plate, snapshot.observed, snapshot.source
          FROM evidence JOIN snapshot ON snapshot.id = evidence.snapshot
          JOIN vehicle_state state ON state.id = evidence.state WHERE state.plate IS NOT NULL;

        CREATE TABLE unresolved_observation (
          snapshot INTEGER NOT NULL,
          row_number INTEGER NOT NULL,
          part_number INTEGER NOT NULL,
          source_row INTEGER NOT NULL,
          reason TEXT NOT NULL CHECK (reason IN ('missing-vin', 'invalid-vin')),
          normalized TEXT NOT NULL CHECK (json_valid(normalized)),
          PRIMARY KEY (snapshot, row_number),
          UNIQUE (snapshot, part_number, source_row),
          FOREIGN KEY (snapshot, part_number) REFERENCES snapshot_part(snapshot, part_number)
        ) STRICT, WITHOUT ROWID;
        CREATE INDEX unresolved_plate ON unresolved_observation(json_extract(normalized, '$.plate'));

        DROP TRIGGER sealed_raw_chunk_no_insert;
        CREATE TRIGGER sealed_raw_chunk_no_insert BEFORE INSERT ON raw_chunk
        WHEN EXISTS (SELECT 1 FROM snapshot_part WHERE sha=NEW.sha) BEGIN
          SELECT RAISE(ABORT, 'Raw object is sealed');
        END;
        CREATE TRIGGER snapshot_part_no_insert BEFORE INSERT ON snapshot_part
        WHEN EXISTS (SELECT 1 FROM snapshot WHERE id=NEW.snapshot AND parts_sealed=1) BEGIN
          SELECT RAISE(ABORT, 'Snapshot parts are sealed');
        END;
        CREATE TRIGGER snapshot_part_no_update BEFORE UPDATE ON snapshot_part BEGIN
          SELECT RAISE(ABORT, 'Snapshot parts are immutable');
        END;
        CREATE TRIGGER snapshot_part_no_delete BEFORE DELETE ON snapshot_part BEGIN
          SELECT RAISE(ABORT, 'Snapshot parts are immutable');
        END;
        CREATE TRIGGER snapshot_seal_no_update BEFORE UPDATE OF parts_sealed ON snapshot
        WHEN OLD.parts_sealed=1 BEGIN
          SELECT RAISE(ABORT, 'Snapshot parts are sealed');
        END;
        PRAGMA user_version = 3;
      `);
    }
    if (version < 4) {
      db.exec(`
        ALTER TABLE snapshot_part ADD COLUMN columns TEXT NOT NULL DEFAULT 'null' CHECK (json_valid(columns));
        ALTER TABLE snapshot ADD COLUMN observed_evidence TEXT;
        ALTER TABLE snapshot ADD COLUMN identity_policy TEXT CHECK (json_valid(identity_policy));
        ALTER TABLE vehicle ADD COLUMN identity_kind TEXT NOT NULL DEFAULT 'standard-vin'
          CHECK (identity_kind IN ('standard-vin', 'historical-chassis', 'legacy-unqualified'));
        ALTER TABLE vehicle ADD COLUMN identity_scope TEXT;
        ALTER TABLE vehicle ADD COLUMN identity_value TEXT;

        UPDATE vehicle
        SET identity_value=qualified_standard_vin(vin),
          identity_kind=CASE WHEN qualified_standard_vin(vin) IS NULL
            THEN 'legacy-unqualified' ELSE 'standard-vin' END;

        INSERT INTO unresolved_observation
        SELECT e.snapshot, e.row_number, e.part_number, e.source_row, 'invalid-vin',
          json_object('identityHint',v.vin,'chassisHint',NULL,'plate',s.plate,'odometer',s.odometer,
            'testDate',s.test_date,'engine',s.engine,'ownerKind',s.owner_kind,
            'maker',s.maker,'model',s.model,'engineModel',s.engine_model,
            'registrationDate',s.registration_date,'roadStartDate',s.road_start_date,
            'measurementDate',s.measurement_date)
        FROM evidence e JOIN vehicle_state s ON e.state=s.id
        JOIN vehicle v ON s.vehicle=v.id WHERE v.identity_kind='legacy-unqualified';

        UPDATE snapshot SET unresolved=unresolved+(
          SELECT count(*) FROM evidence e JOIN vehicle_state s ON e.state=s.id
          JOIN vehicle v ON s.vehicle=v.id
          WHERE e.snapshot=snapshot.id AND v.identity_kind='legacy-unqualified'
        );
        DELETE FROM evidence WHERE state IN (
          SELECT s.id FROM vehicle_state s JOIN vehicle v ON s.vehicle=v.id
          WHERE v.identity_kind='legacy-unqualified'
        );

        CREATE TRIGGER snapshot_identity_no_update BEFORE UPDATE OF identity_policy, observed_evidence ON snapshot BEGIN
          SELECT RAISE(ABORT, 'Snapshot identity qualification is immutable');
        END;
        PRAGMA user_version = 4;
      `);
    }

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
