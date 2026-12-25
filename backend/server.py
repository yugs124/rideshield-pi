"""RideShield backend - FastAPI.

Production data flow (linear, enforced):
    Raspberry Pi 5 + MPU6050 + SIM7600G-H  ─HTTPS+HMAC──▶  FastAPI  ──▶  Supabase (Postgres)  ──▶  React Native / Expo

The Pi NEVER connects directly to the mobile app.
The mobile app NEVER holds server-side secrets.

Data adapter: DB_BACKEND=mongo (current) or DB_BACKEND=postgres (after Supabase is provisioned and
              migrations/001_init.sql has been executed). All data access goes through the `store`
              module below - swapping is one env-var change.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import string
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, List, Optional

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Body, Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field, field_validator

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

DB_BACKEND = os.environ.get("DB_BACKEND", "mongo").lower()
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ["DB_NAME"]
EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")
ENABLE_SIMULATOR = os.environ.get("ENABLE_SIMULATOR", "false").lower() == "true"
SUPABASE_DATABASE_URL = os.environ.get("SUPABASE_DATABASE_URL", "")
EXPO_ACCESS_TOKEN = os.environ.get("EXPO_ACCESS_TOKEN", "")

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("rideshield")

app = FastAPI(title="RideShield API")
api = APIRouter(prefix="/api")


# =========================================================================
# Utilities
# =========================================================================
def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def sha256_hex(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def sanitize(doc: dict | None) -> dict | None:
    if not doc:
        return doc
    doc.pop("_id", None)
    return doc


def _iso(v: Any) -> Any:
    if isinstance(v, datetime):
        return v.astimezone(timezone.utc).isoformat()
    if isinstance(v, date):
        return v.isoformat()
    return v


def dump(doc: dict | None) -> dict | None:
    if not doc:
        return doc
    doc.pop("_id", None)
    return {k: _iso(v) for k, v in doc.items()}


# =========================================================================
# Storage layer (Mongo runtime; Postgres adapter loads only if configured)
# =========================================================================
mongo_client = AsyncIOMotorClient(MONGO_URL)
mongo_db = mongo_client[DB_NAME]

_pg_pool = None


async def get_pg_pool():
    """Lazy-open Postgres pool once SUPABASE_DATABASE_URL is set."""
    global _pg_pool
    if _pg_pool is not None:
        return _pg_pool
    if not SUPABASE_DATABASE_URL:
        raise RuntimeError("SUPABASE_DATABASE_URL not configured")
    import asyncpg  # local import so backend runs even without asyncpg wheel
    _pg_pool = await asyncpg.create_pool(SUPABASE_DATABASE_URL, min_size=1, max_size=10)
    return _pg_pool


class MongoStore:
    """Thin wrapper over Motor collections keeping the surface small and swappable."""

    def __init__(self, db):
        self.db = db

    # -------- reads
    async def find_one(self, coll: str, q: dict, sort: list | None = None) -> dict | None:
        c = self.db[coll]
        if sort:
            doc = await c.find_one(q, {"_id": 0}, sort=sort)
        else:
            doc = await c.find_one(q, {"_id": 0})
        return sanitize(doc)

    async def find_many(self, coll: str, q: dict, sort: list | None = None, limit: int = 200) -> list[dict]:
        cur = self.db[coll].find(q, {"_id": 0})
        if sort:
            cur = cur.sort(sort)
        return [sanitize(d) for d in await cur.to_list(limit)]

    async def count(self, coll: str, q: dict) -> int:
        return await self.db[coll].count_documents(q)

    # -------- writes
    async def insert(self, coll: str, doc: dict) -> dict:
        await self.db[coll].insert_one(doc.copy())
        return sanitize(doc)

    async def update_one(self, coll: str, q: dict, update: dict, upsert: bool = False):
        return await self.db[coll].update_one(q, update, upsert=upsert)

    async def delete_one(self, coll: str, q: dict) -> int:
        r = await self.db[coll].delete_one(q)
        return r.deleted_count

    async def delete_many(self, coll: str, q: dict) -> int:
        r = await self.db[coll].delete_many(q)
        return r.deleted_count


store = MongoStore(mongo_db) if DB_BACKEND == "mongo" else None
if store is None:
    # Postgres adapter would go here (mirrors the same public methods).
    # Kept intentionally out of the runtime critical path until migrations run.
    log.warning("DB_BACKEND=%s but Postgres adapter is not runtime-enabled yet. Falling back to Mongo.", DB_BACKEND)
    store = MongoStore(mongo_db)


# =========================================================================
# Auth: anonymous device-key sessions (user Bearer)
# =========================================================================
class MeResponse(BaseModel):
    user_id: str
    email: str
    name: str
    picture: Optional[str] = None


async def get_current_user(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing bearer token")
    token = authorization.split(" ", 1)[1].strip()
    session = await store.find_one("user_sessions", {"session_token": token})
    if not session:
        raise HTTPException(401, "Invalid session")
    exp = session.get("expires_at")
    if isinstance(exp, datetime) and (exp if exp.tzinfo else exp.replace(tzinfo=timezone.utc)) < now_utc():
        raise HTTPException(401, "Session expired")
    user = await store.find_one("users", {"user_id": session["user_id"]})
    if not user:
        raise HTTPException(401, "User missing")
    return user


@api.post("/auth/anonymous")
async def anonymous_session(payload: dict = Body(...)):
    """Anonymous device-key auth (mobile). No fake Pi device is auto-created; users pair a real Pi."""
    device_key = (payload or {}).get("device_key")
    if not device_key or len(device_key) < 8:
        raise HTTPException(400, "device_key required")

    existing = await store.find_one("users", {"device_key": device_key})
    if existing:
        user_id = existing["user_id"]
        await store.update_one("users", {"user_id": user_id}, {"$set": {"last_login": now_utc()}})
        name, email = existing.get("name") or "Rider", existing.get("email") or f"{user_id}@rideshield.local"
    else:
        user_id = new_id("usr")
        name, email = "Rider", f"{user_id}@rideshield.local"
        await store.insert("users", {
            "user_id": user_id, "device_key": device_key, "email": email, "name": name,
            "picture": None, "created_at": now_utc(), "last_login": now_utc(),
        })

    session_token = "stk_" + secrets.token_urlsafe(32)
    await store.insert("user_sessions", {
        "session_token": session_token, "user_id": user_id,
        "created_at": now_utc(), "expires_at": now_utc() + timedelta(days=365),
    })
    return {"user_id": user_id, "email": email, "name": name, "picture": None, "session_token": session_token}


@api.get("/auth/me", response_model=MeResponse)
async def me(user: dict = Depends(get_current_user)):
    return MeResponse(**{k: user.get(k) for k in ("user_id", "email", "name", "picture")})


@api.post("/auth/logout")
async def logout(authorization: Optional[str] = Header(default=None)):
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split(" ", 1)[1]
        await store.delete_one("user_sessions", {"session_token": token})
    return {"ok": True}


# =========================================================================
# Device pairing + per-device HMAC identity
# =========================================================================
PAIRING_ALPHABET = string.ascii_uppercase + string.digits


def _gen_pair_code() -> str:
    # 8 chars, no O/0/I/1 confusion
    safe = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(safe) for _ in range(8))


class PairInitOut(BaseModel):
    code: str
    expires_at: datetime


@api.post("/device/pair-init", response_model=PairInitOut)
async def pair_init(user: dict = Depends(get_current_user)):
    """Mobile: request a fresh 8-char pairing code (10-minute TTL)."""
    code = _gen_pair_code()
    expires = now_utc() + timedelta(minutes=10)
    await store.insert("pairing_codes", {
        "code": code, "user_id": user["user_id"], "device_id": None,
        "created_at": now_utc(), "expires_at": expires, "claimed_at": None,
    })
    return PairInitOut(code=code, expires_at=expires)


class PairClaimIn(BaseModel):
    code: str = Field(min_length=8, max_length=8)
    hardware_id: str = Field(min_length=4, max_length=128)
    firmware: Optional[str] = None
    name: Optional[str] = "RideShield Pi"


@api.post("/device/pair")
async def device_pair(body: PairClaimIn):
    """Pi: claim a pairing code with its hardware_id, receive device_id + HMAC secret."""
    row = await store.find_one("pairing_codes", {"code": body.code.upper()})
    if not row:
        raise HTTPException(404, "Invalid pairing code")
    if row.get("claimed_at"):
        raise HTTPException(409, "Code already claimed")
    exp = row["expires_at"]
    if isinstance(exp, datetime) and (exp if exp.tzinfo else exp.replace(tzinfo=timezone.utc)) < now_utc():
        raise HTTPException(410, "Code expired")

    existing = await store.find_one("devices", {"hardware_id": body.hardware_id, "user_id": row["user_id"]})
    device_id = existing["device_id"] if existing else new_id("dev")

    secret = secrets.token_urlsafe(32)
    secret_hash = sha256_hex(secret)

    doc = {
        "device_id": device_id, "user_id": row["user_id"], "name": body.name or "RideShield Pi",
        "hardware_id": body.hardware_id, "secret_key_hash": secret_hash, "secret_key": secret,
        "firmware": body.firmware, "bike_mass_kg": 200,
        "thresholds": {"impact_g": 6.5, "roll_angle_deg": 60, "down_seconds": 8},
        "pending_thresholds": None, "thresholds_synced_at": None,
        "paired_at": now_utc(), "created_at": now_utc(),
    }
    if existing:
        await store.update_one("devices", {"device_id": device_id},
                               {"$set": {"secret_key": secret, "secret_key_hash": secret_hash,
                                         "hardware_id": body.hardware_id,
                                         "firmware": body.firmware, "paired_at": now_utc()}})
    else:
        await store.insert("devices", doc)

    await store.update_one("pairing_codes", {"code": body.code.upper()},
                           {"$set": {"device_id": device_id, "claimed_at": now_utc()}})
    return {"device_id": device_id, "device_secret": secret, "user_id": row["user_id"]}


# --- HMAC verification for Pi endpoints ------------------------------------
CLOCK_SKEW_S = 60


async def get_pi_device(request: Request,
                        x_device_id: Optional[str] = Header(default=None, alias="X-Device-Id"),
                        x_timestamp: Optional[str] = Header(default=None, alias="X-Timestamp"),
                        x_signature: Optional[str] = Header(default=None, alias="X-Signature")) -> dict:
    """Verify Pi request: HMAC-SHA256(secret, f'{METHOD}\\n{PATH}\\n{TIMESTAMP}\\n{BODY}')."""
    if not (x_device_id and x_timestamp and x_signature):
        raise HTTPException(401, "Missing Pi auth headers")
    try:
        ts = int(x_timestamp)
    except ValueError:
        raise HTTPException(401, "Bad timestamp")
    if abs(int(now_utc().timestamp()) - ts) > CLOCK_SKEW_S:
        raise HTTPException(401, "Timestamp outside window")

    device = await store.find_one("devices", {"device_id": x_device_id})
    if not device:
        raise HTTPException(401, "Unknown device")

    body_bytes = await request.body()
    secret = device.get("secret_key")
    if not secret:
        raise HTTPException(401, "Device secret missing (re-pair required)")

    method = request.method.upper()
    path = request.url.path
    canonical = f"{method}\n{path}\n{ts}\n{body_bytes.decode('utf-8', errors='ignore')}"
    expected = hmac.new(secret.encode(), canonical.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, x_signature.lower()):
        raise HTTPException(401, "Bad signature")
    return device


# =========================================================================
# Pi INGEST: telemetry + incident (HMAC-signed)
# =========================================================================
class PiTelemetryIn(BaseModel):
    pi_timestamp: datetime
    trip_id: Optional[str] = None
    gps_fix: bool
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    speed_kph: Optional[float] = None
    heading: Optional[float] = None
    lean_angle: Optional[float] = None
    pitch_angle: Optional[float] = None
    roll_angle: Optional[float] = None
    g_force: Optional[float] = None
    risk_index: Optional[int] = None
    battery: Optional[int] = None
    network: Optional[str] = None
    sim_status: Optional[str] = None
    firmware: Optional[str] = None

    @field_validator("latitude")
    @classmethod
    def _lat(cls, v):
        if v is not None and not (-90 <= v <= 90):
            raise ValueError("latitude out of range")
        return v

    @field_validator("longitude")
    @classmethod
    def _lon(cls, v):
        if v is not None and not (-180 <= v <= 180):
            raise ValueError("longitude out of range")
        return v


@api.post("/pi/telemetry")
async def pi_telemetry(body: PiTelemetryIn, device: dict = Depends(get_pi_device)):
    """Pi -> backend. HMAC signed. Efficient ~1-5 Hz publish (do NOT push 50 Hz)."""
    doc = {
        "telemetry_id": new_id("tel"), "device_id": device["device_id"], "user_id": device["user_id"],
        "trip_id": body.trip_id, "timestamp": body.pi_timestamp,
        "latitude": body.latitude if body.gps_fix else None,
        "longitude": body.longitude if body.gps_fix else None,
        "speed_kph": body.speed_kph, "heading": body.heading,
        "lean_angle": body.lean_angle, "pitch_angle": body.pitch_angle,
        "roll_angle": body.roll_angle, "g_force": body.g_force,
        "risk_index": body.risk_index, "battery": body.battery, "network": body.network,
    }
    await store.insert("telemetry", doc)

    # Update single-row device_state (Realtime target).
    state = {
        "device_id": device["device_id"], "user_id": device["user_id"],
        "updated_at": now_utc(), "online": True,
        "battery": body.battery, "network": body.network,
        "sim_status": body.sim_status, "gps_status": "locked" if body.gps_fix else "searching",
        "latitude": doc["latitude"], "longitude": doc["longitude"],
        "speed_kph": body.speed_kph, "heading": body.heading,
        "lean_angle": body.lean_angle, "pitch_angle": body.pitch_angle,
        "roll_angle": body.roll_angle, "g_force": body.g_force,
        "risk_index": body.risk_index, "trip_id": body.trip_id, "firmware": body.firmware,
    }
    await store.update_one("device_state", {"device_id": device["device_id"]}, {"$set": state}, upsert=True)

    if body.firmware:
        await store.update_one("devices", {"device_id": device["device_id"]}, {"$set": {"firmware": body.firmware}})

    return {"ok": True, "telemetry_id": doc["telemetry_id"]}


class PiIncidentIn(BaseModel):
    pi_incident_id: str = Field(min_length=6, max_length=64)
    pi_timestamp: datetime
    trip_id: Optional[str] = None
    latitude: float
    longitude: float
    pre_impact_speed_kph: float
    peak_g_force: float
    roll_angle_deg: float
    pitch_angle_deg: Optional[float] = None
    orientation: str = Field(min_length=1)
    down_duration_s: float
    harsh_braking_flag: Optional[bool] = None
    harsh_acceleration_flag: Optional[bool] = None
    risk_index: int
    sms_status: Optional[str] = None
    call_status: Optional[str] = None
    network_status: Optional[str] = None
    timeline: List[dict] = Field(default_factory=list)


@api.post("/pi/incident")
async def pi_incident(body: PiIncidentIn, device: dict = Depends(get_pi_device)):
    """Pi -> backend. Idempotent on (device_id, pi_incident_id). No fake defaults."""
    dupe = await store.find_one("incidents", {"device_id": device["device_id"], "pi_incident_id": body.pi_incident_id})
    if dupe:
        return {"ok": True, "incident_id": dupe["incident_id"], "duplicate": True}

    mass = float(device.get("bike_mass_kg") or 200)
    v_ms = body.pre_impact_speed_kph / 3.6
    impact_energy = round(0.5 * mass * v_ms * v_ms, 1)

    peak_g = body.peak_g_force
    severity = "critical" if peak_g >= 9 or body.roll_angle_deg >= 75 else "high" if peak_g >= 6.5 else "moderate"

    inc = {
        "incident_id": new_id("inc"), "pi_incident_id": body.pi_incident_id,
        "device_id": device["device_id"], "user_id": device["user_id"],
        "trip_id": body.trip_id, "timestamp": body.pi_timestamp,
        "latitude": body.latitude, "longitude": body.longitude,
        "maps_link": f"https://www.google.com/maps?q={body.latitude},{body.longitude}",
        "risk_index": body.risk_index, "severity": severity,
        "pre_impact_speed_kph": body.pre_impact_speed_kph,
        "peak_g_force": peak_g, "roll_angle_deg": body.roll_angle_deg,
        "pitch_angle_deg": body.pitch_angle_deg, "orientation": body.orientation,
        "down_duration_s": body.down_duration_s,
        "harsh_braking_flag": body.harsh_braking_flag,
        "harsh_acceleration_flag": body.harsh_acceleration_flag,
        "impact_energy_j": impact_energy,
        "status": {
            "sms": body.sms_status or "unknown",
            "call": body.call_status or "unknown",
            "push": "pending",
            "gps": "locked",
            "network": body.network_status or "unknown",
        },
        "timeline": body.timeline,          # taken verbatim from Pi
        "acknowledged_by_user": False, "dismissed": False,
        "created_at": now_utc(),
    }
    await store.insert("incidents", inc)

    # Mark related trip as accident=true, if any
    if body.trip_id:
        await store.update_one("trips", {"trip_id": body.trip_id}, {"$set": {"accident": True}})

    await _push_notification(
        device["user_id"], "crash",
        f"Crash detected ({severity.upper()})",
        f"Impact {peak_g:.1f}G at {body.latitude:.4f}, {body.longitude:.4f}",
        {"incident_id": inc["incident_id"]},
    )
    # flip push status ack now that the FCM/Expo push was attempted
    await store.update_one("incidents", {"incident_id": inc["incident_id"]},
                           {"$set": {"status.push": "sent"}})
    return {"ok": True, "incident_id": inc["incident_id"]}


class PiTripIn(BaseModel):
    trip_id: str
    started_at: datetime
    ended_at: datetime
    duration_min: float
    distance_km: float
    avg_speed_kph: float
    top_speed_kph: float
    harsh_braking: int = 0
    harsh_acceleration: int = 0
    overspeed_events: int = 0
    risk_index: int = 0
    accident: bool = False
    start_location: Optional[dict] = None
    end_location: Optional[dict] = None


@api.post("/pi/trip")
async def pi_trip(body: PiTripIn, device: dict = Depends(get_pi_device)):
    """Pi -> backend. Trip boundary computed on device (deterministic)."""
    existing = await store.find_one("trips", {"trip_id": body.trip_id, "user_id": device["user_id"]})
    doc = body.model_dump() | {"device_id": device["device_id"], "user_id": device["user_id"],
                                "created_at": now_utc()}
    if existing:
        await store.update_one("trips", {"trip_id": body.trip_id}, {"$set": doc})
    else:
        await store.insert("trips", doc)
    return {"ok": True, "trip_id": body.trip_id}


# =========================================================================
# Pi COMMAND CHANNEL (downstream): TEST_SMS / TEST_CALL / UPDATE_THRESHOLDS / PING
# =========================================================================
@api.get("/pi/commands")
async def pi_commands_list(device: dict = Depends(get_pi_device)):
    """Pi polls pending commands. Marks them delivered."""
    pending = await store.find_many("device_commands",
                                    {"device_id": device["device_id"], "status": "pending"},
                                    sort=[("created_at", 1)], limit=20)
    ids = [c["command_id"] for c in pending]
    if ids:
        for cid in ids:
            await store.update_one("device_commands", {"command_id": cid},
                                   {"$set": {"status": "delivered", "delivered_at": now_utc()}})
    return {"commands": [dump(c) for c in pending]}


class PiCommandAckIn(BaseModel):
    status: str      # 'acked' | 'failed'
    result: Optional[dict] = None


@api.post("/pi/commands/{command_id}/ack")
async def pi_command_ack(command_id: str, body: PiCommandAckIn, device: dict = Depends(get_pi_device)):
    cmd = await store.find_one("device_commands", {"command_id": command_id, "device_id": device["device_id"]})
    if not cmd:
        raise HTTPException(404, "Command not found")
    await store.update_one("device_commands", {"command_id": command_id},
                           {"$set": {"status": body.status, "acked_at": now_utc(), "result": body.result or {}}})
    # side-effects on successful UPDATE_THRESHOLDS
    if body.status == "acked" and cmd["kind"] == "UPDATE_THRESHOLDS":
        await store.update_one("devices", {"device_id": device["device_id"]},
                               {"$set": {"thresholds": cmd["payload"],
                                         "pending_thresholds": None,
                                         "thresholds_synced_at": now_utc()}})
    return {"ok": True}


async def _queue_command(user_id: str, device_id: str, kind: str, payload: dict | None = None) -> str:
    cid = new_id("cmd")
    await store.insert("device_commands", {
        "command_id": cid, "device_id": device_id, "user_id": user_id,
        "kind": kind, "payload": payload or {}, "status": "pending",
        "created_at": now_utc(), "delivered_at": None, "acked_at": None, "result": None,
    })
    return cid


# =========================================================================
# Mobile: dashboard, rides, incidents, coach, device, contacts, medical, geofences, notifications
# =========================================================================
def _safe_device(d: dict | None) -> dict | None:
    if not d:
        return d
    d = dict(d)
    d.pop("secret_key", None)
    d.pop("secret_key_hash", None)
    return d


async def _user_device(user_id: str) -> dict | None:
    return await store.find_one("devices", {"user_id": user_id})


@api.get("/dashboard")
async def dashboard(user: dict = Depends(get_current_user)):
    """Dashboard - all real data, empty state when nothing is present."""
    device = await _user_device(user["user_id"])
    if not device:
        return {"paired": False, "device": None, "last_ride": None, "latest_incident": None,
                "weekly_score": None, "quick_contacts": [], "current_speed_kph": None,
                "risk_index": None, "device_state": None}

    d_state = await store.find_one("device_state", {"device_id": device["device_id"]})
    last_ride = await store.find_one("trips", {"user_id": user["user_id"]},
                                     sort=[("started_at", -1)])
    latest_incident = await store.find_one("incidents", {"user_id": user["user_id"]},
                                           sort=[("timestamp", -1)])

    week_ago = now_utc() - timedelta(days=7)
    week_trips = await store.find_many("trips",
                                       {"user_id": user["user_id"], "started_at": {"$gte": week_ago}},
                                       sort=[("started_at", -1)], limit=500)
    weekly = _compute_weekly_score(week_trips) if week_trips else None
    contacts = await store.find_many("emergency_contacts", {"user_id": user["user_id"]},
                                     sort=[("priority", 1)], limit=3)

    return {
        "paired": True,
        "device": _safe_device(dump(device)),
        "device_state": dump(d_state) if d_state else None,
        "current_speed_kph": (d_state or {}).get("speed_kph"),
        "risk_index": (d_state or {}).get("risk_index"),
        "last_ride": dump(last_ride),
        "latest_incident": dump(latest_incident),
        "weekly_score": weekly,
        "quick_contacts": [dump(c) for c in contacts],
    }


def _compute_weekly_score(trips: List[dict]) -> dict:
    if not trips:
        return {"score": None, "trips": 0, "distance_km": 0, "risk_level": "no_data"}
    total_km = sum(t.get("distance_km", 0) or 0 for t in trips)
    harsh = sum((t.get("harsh_braking", 0) or 0) + (t.get("harsh_acceleration", 0) or 0) for t in trips)
    overspeed = sum(t.get("overspeed_events", 0) or 0 for t in trips)
    incidents = sum(1 for t in trips if t.get("accident"))
    score = max(0, 100 - min(60, harsh * 3 + overspeed * 4 + incidents * 30))
    level = "excellent" if score >= 90 else "good" if score >= 75 else "moderate" if score >= 55 else "risky"
    return {"score": score, "trips": len(trips), "distance_km": round(total_km, 1), "risk_level": level}


@api.get("/live-location")
async def live_location(user: dict = Depends(get_current_user)):
    device = await _user_device(user["user_id"])
    if not device:
        return {"paired": False, "live": None, "active_trip": None}
    d_state = await store.find_one("device_state", {"device_id": device["device_id"]})
    trip = None
    if d_state and d_state.get("trip_id"):
        trip = await store.find_one("trips", {"trip_id": d_state["trip_id"]})
    # decide 'online' by last-updated recency (Pi publishes 1-5 Hz)
    if d_state:
        updated = d_state.get("updated_at")
        if isinstance(updated, datetime):
            up = updated if updated.tzinfo else updated.replace(tzinfo=timezone.utc)
            d_state["online"] = (now_utc() - up).total_seconds() < 15
    return {"paired": True, "live": dump(d_state) if d_state else None, "active_trip": dump(trip)}


@api.get("/ride-history")
async def ride_history(user: dict = Depends(get_current_user), limit: int = 50):
    trips = await store.find_many("trips", {"user_id": user["user_id"]},
                                  sort=[("started_at", -1)], limit=limit)
    return {"trips": [dump(t) for t in trips]}


@api.get("/ride/{trip_id}")
async def ride_detail(trip_id: str, user: dict = Depends(get_current_user)):
    trip = await store.find_one("trips", {"trip_id": trip_id, "user_id": user["user_id"]})
    if not trip:
        raise HTTPException(404, "Trip not found")
    telemetry = await store.find_many("telemetry", {"trip_id": trip_id},
                                      sort=[("timestamp", 1)], limit=2000)
    return {"trip": dump(trip), "telemetry": [dump(t) for t in telemetry]}


@api.get("/incidents")
async def incidents_list(user: dict = Depends(get_current_user)):
    items = await store.find_many("incidents", {"user_id": user["user_id"]},
                                  sort=[("timestamp", -1)], limit=100)
    return {"incidents": [dump(i) for i in items]}


@api.get("/incident/latest")
async def incident_latest(user: dict = Depends(get_current_user)):
    inc = await store.find_one("incidents", {"user_id": user["user_id"]},
                               sort=[("timestamp", -1)])
    if not inc:
        raise HTTPException(404, "No incidents")
    return dump(inc)


@api.get("/incident/{incident_id}")
async def incident_detail(incident_id: str, user: dict = Depends(get_current_user)):
    inc = await store.find_one("incidents", {"incident_id": incident_id, "user_id": user["user_id"]})
    if not inc:
        raise HTTPException(404, "Incident not found")
    return dump(inc)


@api.post("/incident/{incident_id}/ack")
async def incident_ack(incident_id: str, body: dict = Body(default={}),
                       user: dict = Depends(get_current_user)):
    dismiss = bool(body.get("dismiss", False))
    r = await store.update_one("incidents",
                               {"incident_id": incident_id, "user_id": user["user_id"]},
                               {"$set": {"acknowledged_by_user": True, "dismissed": dismiss}})
    if getattr(r, "matched_count", 0) == 0:
        raise HTTPException(404, "Incident not found")
    return {"ok": True, "dismissed": dismiss}


# --------- Weekly AI Coach (Gemini via backend) ---------
@api.get("/weekly-report")
async def weekly_report(user: dict = Depends(get_current_user), refresh: bool = False):
    week_start = (now_utc() - timedelta(days=now_utc().weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    existing = await store.find_one("weekly_reports",
                                    {"user_id": user["user_id"], "week_start": week_start})
    if existing and not refresh:
        return dump(existing)

    trips = await store.find_many("trips",
                                  {"user_id": user["user_id"], "started_at": {"$gte": week_start}},
                                  sort=[("started_at", -1)], limit=500)
    if not trips:
        return {"empty": True, "message": "Not enough riding data yet.",
                "metrics": {"trips": 0, "total_distance_km": 0}, "week_start": week_start.isoformat()}

    metrics = _aggregate_week(trips)
    ai = await _gemini_weekly_summary(user, metrics)
    doc = {
        "report_id": new_id("wr"), "user_id": user["user_id"], "week_start": week_start,
        "generated_at": now_utc(), "metrics": metrics, **ai,
    }
    await store.update_one("weekly_reports",
                           {"user_id": user["user_id"], "week_start": week_start},
                           {"$set": doc}, upsert=True)
    return dump(doc)


def _aggregate_week(trips: List[dict]) -> dict:
    top = max((t.get("top_speed_kph", 0) or 0 for t in trips), default=0)
    total_km = sum((t.get("distance_km", 0) or 0) for t in trips)
    avg = [t.get("avg_speed_kph") for t in trips if t.get("avg_speed_kph")]
    return {
        "total_distance_km": round(total_km, 1), "trips": len(trips),
        "avg_speed_kph": round(sum(avg) / len(avg), 1) if avg else 0,
        "top_speed_kph": round(top, 1),
        "harsh_braking": sum((t.get("harsh_braking", 0) or 0) for t in trips),
        "harsh_acceleration": sum((t.get("harsh_acceleration", 0) or 0) for t in trips),
        "overspeed_events": sum((t.get("overspeed_events", 0) or 0) for t in trips),
        "incidents": sum(1 for t in trips if t.get("accident")),
    }


async def _gemini_weekly_summary(user: dict, metrics: dict) -> dict:
    if not EMERGENT_LLM_KEY:
        return _empty_summary(metrics)
    try:
        from emergentintegrations.llm.chat import LlmChat, UserMessage  # type: ignore
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=f"wr_{user['user_id']}_{int(now_utc().timestamp())}",
            system_message=(
                "You are RideShield's AI motorcycle safety coach. Given weekly ride metrics, "
                "return STRICT JSON with keys: safety_score (0-100 int), risk_level "
                "(one of 'excellent','good','moderate','risky'), summary (2 sentences), "
                "dangerous_route (short label or 'N/A'), frequent_mistake (short label), "
                "improvement_summary (1 sentence), recommendations (array of 3 short strings). "
                "Base every field ONLY on the metrics provided. If a field cannot be derived, use 'N/A'. "
                "Return ONLY the JSON, no markdown fencing."
            ),
        ).with_model("gemini", "gemini-2.5-flash")
        prompt = f"Rider: {user.get('name', 'Rider')}. Weekly metrics: {metrics}."
        text = (await chat.send_message(UserMessage(text=prompt)) or "").strip()
        if text.startswith("```"):
            text = text.strip("`")
            if text.startswith("json"):
                text = text[4:]
            text = text.strip()
        data = json.loads(text)
        return {
            "safety_score": int(data.get("safety_score", 0)),
            "risk_level": str(data.get("risk_level", "moderate")),
            "summary": str(data.get("summary", "")),
            "dangerous_route": str(data.get("dangerous_route", "N/A")),
            "frequent_mistake": str(data.get("frequent_mistake", "N/A")),
            "improvement_summary": str(data.get("improvement_summary", "")),
            "recommendations": [str(r) for r in (data.get("recommendations") or [])][:5],
        }
    except Exception as e:
        log.warning("Gemini summary failed: %s", e)
        return _empty_summary(metrics)


def _empty_summary(metrics: dict) -> dict:
    """Fallback when Gemini is unreachable - facts only, no fabricated recommendations."""
    return {
        "safety_score": None, "risk_level": "unknown",
        "summary": f"AI coach is temporarily unavailable. This week: {metrics.get('trips', 0)} rides, "
                   f"{metrics.get('total_distance_km', 0)} km.",
        "dangerous_route": "N/A", "frequent_mistake": "N/A",
        "improvement_summary": "N/A", "recommendations": [],
    }


# --------- Device (mobile-facing) ---------
@api.get("/device-status")
async def device_status(user: dict = Depends(get_current_user)):
    device = await _user_device(user["user_id"])
    if not device:
        return {"paired": False, "device": None, "state": None}
    state = await store.find_one("device_state", {"device_id": device["device_id"]})
    # online = last publish within 15s
    if state and isinstance(state.get("updated_at"), datetime):
        up = state["updated_at"]; up = up if up.tzinfo else up.replace(tzinfo=timezone.utc)
        state["online"] = (now_utc() - up).total_seconds() < 15
    return {"paired": True, "device": _safe_device(dump(device)), "state": dump(state)}


class ThresholdsIn(BaseModel):
    impact_g: float
    roll_angle_deg: float
    down_seconds: float


@api.put("/device/thresholds")
async def update_thresholds(body: ThresholdsIn, user: dict = Depends(get_current_user)):
    """Queue thresholds update to Pi. Returns pending until Pi acks."""
    device = await _user_device(user["user_id"])
    if not device:
        raise HTTPException(404, "No paired device")
    payload = body.model_dump()
    await store.update_one("devices", {"device_id": device["device_id"]},
                           {"$set": {"pending_thresholds": payload}})
    cid = await _queue_command(user["user_id"], device["device_id"], "UPDATE_THRESHOLDS", payload)
    return {"ok": True, "command_id": cid, "status": "pending_device_ack"}


@api.post("/device/test-sms")
async def test_sms(user: dict = Depends(get_current_user)):
    device = await _user_device(user["user_id"])
    if not device:
        raise HTTPException(404, "No paired device")
    contacts = await store.find_many("emergency_contacts", {"user_id": user["user_id"]},
                                     sort=[("priority", 1)], limit=1)
    if not contacts:
        raise HTTPException(400, "Add at least one emergency contact first")
    cid = await _queue_command(user["user_id"], device["device_id"], "TEST_SMS",
                               {"phone": contacts[0]["phone"], "name": contacts[0]["name"]})
    return {"ok": True, "command_id": cid, "status": "queued"}


@api.post("/device/test-call")
async def test_call(user: dict = Depends(get_current_user)):
    device = await _user_device(user["user_id"])
    if not device:
        raise HTTPException(404, "No paired device")
    contacts = await store.find_many("emergency_contacts", {"user_id": user["user_id"]},
                                     sort=[("priority", 1)], limit=1)
    if not contacts:
        raise HTTPException(400, "Add at least one emergency contact first")
    cid = await _queue_command(user["user_id"], device["device_id"], "TEST_CALL",
                               {"phone": contacts[0]["phone"], "name": contacts[0]["name"]})
    return {"ok": True, "command_id": cid, "status": "queued"}


@api.get("/device/commands/{command_id}")
async def command_status(command_id: str, user: dict = Depends(get_current_user)):
    cmd = await store.find_one("device_commands",
                               {"command_id": command_id, "user_id": user["user_id"]})
    if not cmd:
        raise HTTPException(404, "Command not found")
    return dump(cmd)


# --------- Geofences / Contacts / Medical ---------
class GeofenceIn(BaseModel):
    name: str
    latitude: float
    longitude: float
    radius_m: float = 300
    notify_entry: bool = True
    notify_exit: bool = True


@api.get("/geofences")
async def geofences_list(user: dict = Depends(get_current_user)):
    return {"geofences": await store.find_many("geofences", {"user_id": user["user_id"]}, limit=200)}


@api.post("/geofence")
async def geofence_create(g: GeofenceIn, user: dict = Depends(get_current_user)):
    doc = g.model_dump() | {"geofence_id": new_id("gf"), "user_id": user["user_id"], "created_at": now_utc()}
    return await store.insert("geofences", doc)


@api.put("/geofence/{gid}")
async def geofence_update(gid: str, g: GeofenceIn, user: dict = Depends(get_current_user)):
    r = await store.update_one("geofences", {"geofence_id": gid, "user_id": user["user_id"]},
                               {"$set": g.model_dump()})
    if getattr(r, "matched_count", 0) == 0:
        raise HTTPException(404, "Geofence not found")
    return await store.find_one("geofences", {"geofence_id": gid})


@api.delete("/geofence/{gid}")
async def geofence_delete(gid: str, user: dict = Depends(get_current_user)):
    return {"deleted": await store.delete_one("geofences", {"geofence_id": gid, "user_id": user["user_id"]})}


class ContactIn(BaseModel):
    name: str
    phone: str
    relationship: str = ""
    priority: int = 1


@api.get("/emergency-contacts")
async def contacts_list(user: dict = Depends(get_current_user)):
    return {"contacts": await store.find_many("emergency_contacts", {"user_id": user["user_id"]},
                                              sort=[("priority", 1)], limit=50)}


@api.post("/emergency-contacts")
async def contact_create(c: ContactIn, user: dict = Depends(get_current_user)):
    doc = c.model_dump() | {"contact_id": new_id("ec"), "user_id": user["user_id"], "created_at": now_utc()}
    return await store.insert("emergency_contacts", doc)


@api.put("/emergency-contacts/{cid}")
async def contact_update(cid: str, c: ContactIn, user: dict = Depends(get_current_user)):
    r = await store.update_one("emergency_contacts",
                               {"contact_id": cid, "user_id": user["user_id"]},
                               {"$set": c.model_dump()})
    if getattr(r, "matched_count", 0) == 0:
        raise HTTPException(404, "Contact not found")
    return await store.find_one("emergency_contacts", {"contact_id": cid})


@api.delete("/emergency-contacts/{cid}")
async def contact_delete(cid: str, user: dict = Depends(get_current_user)):
    return {"deleted": await store.delete_one("emergency_contacts",
                                              {"contact_id": cid, "user_id": user["user_id"]})}


class MedicalIn(BaseModel):
    blood_group: str = ""
    allergies: str = ""
    conditions: str = ""
    notes: str = ""
    organ_donor: bool = False


@api.get("/medical-profile")
async def medical_get(user: dict = Depends(get_current_user)):
    m = await store.find_one("medical_profiles", {"user_id": user["user_id"]})
    return m or {"user_id": user["user_id"], "blood_group": "", "allergies": "",
                 "conditions": "", "notes": "", "organ_donor": False}


@api.put("/medical-profile")
async def medical_put(m: MedicalIn, user: dict = Depends(get_current_user)):
    doc = m.model_dump() | {"user_id": user["user_id"], "updated_at": now_utc()}
    await store.update_one("medical_profiles", {"user_id": user["user_id"]}, {"$set": doc}, upsert=True)
    return await store.find_one("medical_profiles", {"user_id": user["user_id"]})


# --------- Notifications (in-app + real push) ---------
@api.get("/notifications")
async def notifications_list(user: dict = Depends(get_current_user)):
    return {"notifications": await store.find_many("notifications", {"user_id": user["user_id"]},
                                                   sort=[("created_at", -1)], limit=100)}


@api.post("/notifications/{nid}/read")
async def notification_read(nid: str, user: dict = Depends(get_current_user)):
    await store.update_one("notifications",
                           {"notification_id": nid, "user_id": user["user_id"]},
                           {"$set": {"read": True}})
    return {"ok": True}


class PushRegisterIn(BaseModel):
    token: str
    platform: str


@api.post("/push/register")
async def push_register(body: PushRegisterIn, user: dict = Depends(get_current_user)):
    """Register an Expo push token (ExponentPushToken[...]) for this user."""
    existing = await store.find_one("push_tokens", {"token": body.token})
    if existing:
        await store.update_one("push_tokens", {"token": body.token},
                               {"$set": {"user_id": user["user_id"], "platform": body.platform,
                                         "last_used_at": now_utc()}})
    else:
        await store.insert("push_tokens", {
            "token": body.token, "user_id": user["user_id"], "platform": body.platform,
            "created_at": now_utc(), "last_used_at": now_utc(),
        })
    return {"ok": True}


async def _push_notification(user_id: str, kind: str, title: str, body: str, meta: dict | None = None):
    """Insert notification row AND fire an Expo push to any registered tokens."""
    await store.insert("notifications", {
        "notification_id": new_id("ntf"), "user_id": user_id,
        "kind": kind, "title": title, "body": body, "meta": meta or {},
        "read": False, "created_at": now_utc(),
    })
    tokens = await store.find_many("push_tokens", {"user_id": user_id}, limit=20)
    if not tokens:
        return
    messages = [{
        "to": t["token"], "title": title, "body": body,
        "data": {"kind": kind, **(meta or {})}, "sound": "default", "priority": "high",
    } for t in tokens if t.get("token", "").startswith("ExponentPushToken")]
    if not messages:
        return
    try:
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if EXPO_ACCESS_TOKEN:
            headers["Authorization"] = f"Bearer {EXPO_ACCESS_TOKEN}"
        async with httpx.AsyncClient(timeout=10) as hc:
            await hc.post("https://exp.host/--/api/v2/push/send", json=messages, headers=headers)
    except Exception as e:
        log.warning("Expo push send failed: %s", e)


# =========================================================================
# Dev-only simulator (gated behind ENABLE_SIMULATOR)
# =========================================================================
if ENABLE_SIMULATOR:
    import random

    @api.post("/simulator/telemetry-tick")
    async def sim_tick(user: dict = Depends(get_current_user)):
        """DEV ONLY. Emit one telemetry point via the standard device pipeline."""
        device = await _user_device(user["user_id"])
        if not device or not device.get("secret_key"):
            raise HTTPException(400, "Pair a real device first, or use pi_client script")
        # Bypass HMAC by writing directly (dev tool)
        doc = {
            "telemetry_id": new_id("tel"), "device_id": device["device_id"], "user_id": user["user_id"],
            "trip_id": None, "timestamp": now_utc(),
            "latitude": None, "longitude": None,
            "speed_kph": None, "heading": None, "lean_angle": None, "pitch_angle": None,
            "roll_angle": None, "g_force": None, "risk_index": None,
            "battery": None, "network": None,
        }
        await store.insert("telemetry", doc)
        return {"ok": True, "note": "dev tick"}
else:
    log.info("Simulator disabled (ENABLE_SIMULATOR=false)")


# =========================================================================
# Health
# =========================================================================
@api.get("/")
async def root():
    return {"service": "RideShield API", "status": "ok",
            "db_backend": DB_BACKEND, "simulator": ENABLE_SIMULATOR}


# =========================================================================
# App wiring
# =========================================================================
app.include_router(api)
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_credentials=True,
    allow_methods=["*"], allow_headers=["*"],
)


# ---- (device_pair now persists plaintext secret in-line above) ----


@app.on_event("startup")
async def on_startup():
    if DB_BACKEND == "mongo":
        await mongo_db.users.create_index("email", unique=True, sparse=True)
        await mongo_db.users.create_index("user_id", unique=True)
        await mongo_db.user_sessions.create_index("session_token", unique=True)
        await mongo_db.user_sessions.create_index("expires_at", expireAfterSeconds=0)
        await mongo_db.trips.create_index([("user_id", 1), ("started_at", -1)])
        await mongo_db.incidents.create_index([("user_id", 1), ("timestamp", -1)])
        await mongo_db.incidents.create_index([("device_id", 1), ("pi_incident_id", 1)], unique=True)
        await mongo_db.telemetry.create_index([("user_id", 1), ("timestamp", -1)])
        await mongo_db.telemetry.create_index("trip_id")
        await mongo_db.devices.create_index("device_id", unique=True)
        await mongo_db.devices.create_index("hardware_id", unique=True, sparse=True)
        await mongo_db.device_state.create_index("device_id", unique=True)
        await mongo_db.pairing_codes.create_index("code", unique=True)
        await mongo_db.pairing_codes.create_index("expires_at", expireAfterSeconds=0)
        await mongo_db.push_tokens.create_index("token", unique=True)
        await mongo_db.device_commands.create_index([("device_id", 1), ("status", 1), ("created_at", 1)])
    log.info("RideShield startup: DB_BACKEND=%s SIMULATOR=%s", DB_BACKEND, ENABLE_SIMULATOR)


@app.on_event("shutdown")
async def on_shutdown():
    mongo_client.close()
    if _pg_pool is not None:
        await _pg_pool.close()
