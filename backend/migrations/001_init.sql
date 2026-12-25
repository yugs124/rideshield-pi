-- RideShield production schema (Supabase PostgreSQL)
-- Run in Supabase SQL Editor exactly once, then flip DB_BACKEND=postgres.
-- All primary keys are text so we can generate typed prefixes (`usr_`, `dev_`, `inc_` ...)
-- Timestamps stored as TIMESTAMPTZ (UTC).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ================== USERS / AUTH ==================
CREATE TABLE IF NOT EXISTS users (
    user_id       TEXT PRIMARY KEY,
    device_key    TEXT UNIQUE,              -- anonymous auth binding
    email         TEXT UNIQUE,
    name          TEXT,
    picture       TEXT,
    created_at    TIMESTAMPTZ DEFAULT now(),
    last_login    TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS user_sessions (
    session_token TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    created_at    TIMESTAMPTZ DEFAULT now(),
    expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON user_sessions(expires_at);

-- ================== DEVICE PAIRING & IDENTITY ==================
CREATE TABLE IF NOT EXISTS devices (
    device_id            TEXT PRIMARY KEY,
    user_id              TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    name                 TEXT DEFAULT 'RideShield Pi',
    hardware_id          TEXT UNIQUE,          -- Raspberry Pi serial number
    secret_key_hash      TEXT NOT NULL,        -- sha256 of device HMAC secret
    firmware             TEXT,
    bike_mass_kg         NUMERIC DEFAULT 200,
    thresholds           JSONB DEFAULT '{"impact_g": 6.5, "roll_angle_deg": 60, "down_seconds": 8}'::jsonb,
    pending_thresholds   JSONB,                -- awaiting Pi ack
    thresholds_synced_at TIMESTAMPTZ,
    paired_at            TIMESTAMPTZ,
    created_at           TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);

CREATE TABLE IF NOT EXISTS pairing_codes (
    code        TEXT PRIMARY KEY,           -- 8-char uppercase
    user_id     TEXT NOT NULL,
    device_id   TEXT,
    created_at  TIMESTAMPTZ DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    claimed_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_pairing_expires ON pairing_codes(expires_at);

-- ================== LIVE / CURRENT STATE ==================
-- Single row per device, upserted on every telemetry. Enables Realtime subscription.
CREATE TABLE IF NOT EXISTS device_state (
    device_id     TEXT PRIMARY KEY REFERENCES devices(device_id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL,
    updated_at    TIMESTAMPTZ DEFAULT now(),
    online        BOOLEAN DEFAULT FALSE,
    battery       INT,
    network       TEXT,
    sim_status    TEXT,
    gps_status    TEXT,
    latitude      DOUBLE PRECISION,
    longitude     DOUBLE PRECISION,
    speed_kph     NUMERIC,
    heading       NUMERIC,
    lean_angle    NUMERIC,
    pitch_angle   NUMERIC,
    roll_angle    NUMERIC,
    g_force       NUMERIC,
    risk_index    INT,
    trip_id       TEXT,
    firmware      TEXT
);

-- ================== TRIPS ==================
CREATE TABLE IF NOT EXISTS trips (
    trip_id             TEXT PRIMARY KEY,
    device_id           TEXT NOT NULL,
    user_id             TEXT NOT NULL,
    started_at          TIMESTAMPTZ NOT NULL,
    ended_at            TIMESTAMPTZ,
    duration_min        NUMERIC,
    distance_km         NUMERIC,
    avg_speed_kph       NUMERIC,
    top_speed_kph       NUMERIC,
    harsh_braking       INT DEFAULT 0,
    harsh_acceleration  INT DEFAULT 0,
    overspeed_events    INT DEFAULT 0,
    accident            BOOLEAN DEFAULT FALSE,
    risk_index          INT,
    start_location      JSONB,
    end_location        JSONB,
    created_at          TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trips_user_started ON trips(user_id, started_at DESC);

-- ================== TELEMETRY (append-only) ==================
CREATE TABLE IF NOT EXISTS telemetry (
    telemetry_id TEXT PRIMARY KEY,
    device_id    TEXT NOT NULL,
    user_id      TEXT NOT NULL,
    trip_id      TEXT,
    timestamp    TIMESTAMPTZ NOT NULL,
    latitude     DOUBLE PRECISION,
    longitude    DOUBLE PRECISION,
    speed_kph    NUMERIC,
    heading      NUMERIC,
    lean_angle   NUMERIC,
    pitch_angle  NUMERIC,
    roll_angle   NUMERIC,
    g_force      NUMERIC,
    risk_index   INT,
    battery      INT,
    network      TEXT
);
CREATE INDEX IF NOT EXISTS idx_telemetry_user_ts ON telemetry(user_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_trip   ON telemetry(trip_id);

-- ================== INCIDENTS ==================
CREATE TABLE IF NOT EXISTS incidents (
    incident_id              TEXT PRIMARY KEY,
    pi_incident_id           TEXT NOT NULL,     -- idempotency key from Pi
    device_id                TEXT NOT NULL,
    user_id                  TEXT NOT NULL,
    trip_id                  TEXT,
    timestamp                TIMESTAMPTZ NOT NULL,
    latitude                 DOUBLE PRECISION NOT NULL,
    longitude                DOUBLE PRECISION NOT NULL,
    maps_link                TEXT,
    risk_index               INT NOT NULL,
    severity                 TEXT NOT NULL,
    pre_impact_speed_kph     NUMERIC NOT NULL,
    peak_g_force             NUMERIC NOT NULL,
    roll_angle_deg           NUMERIC NOT NULL,
    pitch_angle_deg          NUMERIC,
    orientation              TEXT NOT NULL,
    down_duration_s          NUMERIC NOT NULL,
    harsh_braking_flag       BOOLEAN,
    harsh_acceleration_flag  BOOLEAN,
    impact_energy_j          NUMERIC,
    status                   JSONB,
    timeline                 JSONB,
    acknowledged_by_user     BOOLEAN DEFAULT FALSE,
    dismissed                BOOLEAN DEFAULT FALSE,
    created_at               TIMESTAMPTZ DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_incidents_pi   ON incidents(device_id, pi_incident_id);
CREATE INDEX        IF NOT EXISTS idx_incidents_user  ON incidents(user_id, timestamp DESC);

-- ================== PROFILE / CONTACTS ==================
CREATE TABLE IF NOT EXISTS emergency_contacts (
    contact_id   TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL,
    name         TEXT NOT NULL,
    phone        TEXT NOT NULL,
    relationship TEXT,
    priority     INT DEFAULT 1,
    created_at   TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contacts_user ON emergency_contacts(user_id, priority);

CREATE TABLE IF NOT EXISTS medical_profiles (
    user_id      TEXT PRIMARY KEY,
    blood_group  TEXT,
    allergies    TEXT,
    conditions   TEXT,
    notes        TEXT,
    organ_donor  BOOLEAN DEFAULT FALSE,
    updated_at   TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS geofences (
    geofence_id   TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    name          TEXT NOT NULL,
    latitude      DOUBLE PRECISION,
    longitude     DOUBLE PRECISION,
    radius_m      NUMERIC,
    notify_entry  BOOLEAN DEFAULT TRUE,
    notify_exit   BOOLEAN DEFAULT TRUE,
    created_at    TIMESTAMPTZ DEFAULT now()
);

-- ================== WEEKLY COACH ==================
CREATE TABLE IF NOT EXISTS weekly_reports (
    report_id            TEXT PRIMARY KEY,
    user_id              TEXT NOT NULL,
    week_start           DATE NOT NULL,
    generated_at         TIMESTAMPTZ DEFAULT now(),
    metrics              JSONB,
    safety_score         INT,
    risk_level           TEXT,
    summary              TEXT,
    dangerous_route      TEXT,
    frequent_mistake     TEXT,
    improvement_summary  TEXT,
    recommendations      JSONB
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_weekly_user_week ON weekly_reports(user_id, week_start);

-- ================== NOTIFICATIONS & PUSH ==================
CREATE TABLE IF NOT EXISTS notifications (
    notification_id TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL,
    kind            TEXT,
    title           TEXT,
    body            TEXT,
    meta            JSONB,
    read            BOOLEAN DEFAULT FALSE,
    created_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS push_tokens (
    token         TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    platform      TEXT,        -- ios | android
    created_at    TIMESTAMPTZ DEFAULT now(),
    last_used_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_tokens(user_id);

-- ================== PI COMMAND CHANNEL ==================
CREATE TABLE IF NOT EXISTS device_commands (
    command_id    TEXT PRIMARY KEY,
    device_id     TEXT NOT NULL,
    user_id       TEXT NOT NULL,
    kind          TEXT NOT NULL,     -- TEST_SMS | TEST_CALL | UPDATE_THRESHOLDS | PING
    payload       JSONB,
    status        TEXT DEFAULT 'pending',   -- pending | delivered | acked | failed
    created_at    TIMESTAMPTZ DEFAULT now(),
    delivered_at  TIMESTAMPTZ,
    acked_at      TIMESTAMPTZ,
    result        JSONB
);
CREATE INDEX IF NOT EXISTS idx_cmd_device_status ON device_commands(device_id, status, created_at);

-- Enable Supabase Realtime on live state + notifications
-- (Run via the Supabase Dashboard: Database → Replication → enable for these tables)
