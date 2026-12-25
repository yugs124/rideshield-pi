"""RideShield backend tests - hits public preview URL."""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://crash-detect-ai-1.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"
PI_TOKEN = "rideshield-pi-ingest-secret-2026"
MONGO_URL = "mongodb://localhost:27017"
DB_NAME = "rideshield"


@pytest.fixture(scope="session")
def mongo():
    c = MongoClient(MONGO_URL)
    yield c[DB_NAME]
    c.close()


@pytest.fixture(scope="session")
def user_session(mongo):
    """Insert a fake user + session directly into Mongo."""
    uid = f"usr_{uuid.uuid4().hex[:12]}"
    email = f"TEST_{uuid.uuid4().hex[:6]}@rideshield.test"
    token = f"testtok_{uuid.uuid4().hex}"
    mongo.users.insert_one({
        "user_id": uid, "email": email, "name": "Test Rider",
        "created_at": datetime.now(timezone.utc), "last_login": datetime.now(timezone.utc),
    })
    mongo.user_sessions.insert_one({
        "session_token": token, "user_id": uid,
        "created_at": datetime.now(timezone.utc),
        "expires_at": datetime.now(timezone.utc) + timedelta(days=1),
    })
    dev_id = f"dev_{uuid.uuid4().hex[:12]}"
    mongo.devices.insert_one({
        "device_id": dev_id, "user_id": uid, "name": "RideShield Pi",
        "firmware": "1.0.4", "bike_status": "online", "gps_status": "locked",
        "battery": 90, "last_sync": datetime.now(timezone.utc),
        "thresholds": {"impact_g": 6.5, "roll_angle_deg": 60, "down_seconds": 8},
    })
    yield {"user_id": uid, "token": token, "device_id": dev_id, "email": email}
    # cleanup
    mongo.users.delete_many({"user_id": uid})
    mongo.user_sessions.delete_many({"user_id": uid})
    mongo.devices.delete_many({"user_id": uid})
    mongo.trips.delete_many({"user_id": uid})
    mongo.telemetry.delete_many({"user_id": uid})
    mongo.incidents.delete_many({"user_id": uid})
    mongo.notifications.delete_many({"user_id": uid})
    mongo.emergency_contacts.delete_many({"user_id": uid})
    mongo.geofences.delete_many({"user_id": uid})
    mongo.medical_profiles.delete_many({"user_id": uid})
    mongo.weekly_reports.delete_many({"user_id": uid})


def auth(t):
    return {"Authorization": f"Bearer {t}"}


# ---------- health ----------
def test_health():
    r = requests.get(f"{API}/", timeout=10)
    assert r.status_code == 200
    assert r.json().get("status") == "ok"


def test_cors_preflight():
    r = requests.options(f"{API}/dashboard",
                         headers={"Origin": "https://example.com",
                                  "Access-Control-Request-Method": "GET"}, timeout=10)
    assert r.status_code in (200, 204)


# ---------- auth guards ----------
@pytest.mark.parametrize("path", [
    "/dashboard", "/ride-history", "/incident/latest", "/weekly-report",
    "/geofences", "/emergency-contacts", "/medical-profile",
    "/notifications", "/device-status",
])
def test_protected_requires_auth(path):
    r = requests.get(f"{API}{path}", timeout=10)
    assert r.status_code == 401, f"{path} returned {r.status_code}"


# ---------- Pi ingest guard ----------
def test_pi_telemetry_requires_token():
    r = requests.post(f"{API}/telemetry", json={"device_id": "x"}, timeout=10)
    assert r.status_code == 401


def test_pi_telemetry_wrong_token():
    r = requests.post(f"{API}/telemetry", json={"device_id": "x"},
                      headers={"X-Pi-Token": "wrong"}, timeout=10)
    assert r.status_code == 401


def test_pi_incident_requires_token():
    r = requests.post(f"{API}/incident", json={"device_id": "x"}, timeout=10)
    assert r.status_code == 401


# ---------- Pi ingest happy path ----------
def test_pi_telemetry_happy(user_session, mongo):
    payload = {"device_id": user_session["device_id"], "latitude": 28.5,
               "longitude": 77.3, "speed_kph": 42, "battery": 85}
    r = requests.post(f"{API}/telemetry", json=payload,
                      headers={"X-Pi-Token": PI_TOKEN}, timeout=10)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body.get("ok") is True
    assert "telemetry_id" in body
    doc = mongo.telemetry.find_one({"telemetry_id": body["telemetry_id"]})
    assert doc is not None
    assert doc["speed_kph"] == 42


# ---------- dashboard / rides / no _id ----------
def test_dashboard_and_no_object_id(user_session):
    h = auth(user_session["token"])
    r = requests.get(f"{API}/dashboard", headers=h, timeout=15)
    assert r.status_code == 200, r.text
    body = r.json()
    for key in ("device", "current_speed_kph", "weekly_score", "quick_contacts"):
        assert key in body
    assert "_id" not in r.text.split("weekly_score")[0] or "_id" not in body.get("device", {})


def test_ride_history_empty(user_session):
    r = requests.get(f"{API}/ride-history", headers=auth(user_session["token"]), timeout=10)
    assert r.status_code == 200
    assert "trips" in r.json()


# ---------- simulator seed + verify ----------
def test_simulator_seed_and_ride_detail(user_session):
    h = auth(user_session["token"])
    r = requests.post(f"{API}/simulator/seed", headers=h, timeout=30)
    assert r.status_code == 200, r.text
    assert r.json().get("seeded") is True

    rh = requests.get(f"{API}/ride-history", headers=h, timeout=10).json()
    assert len(rh["trips"]) > 0
    assert "_id" not in rh["trips"][0]

    trip_id = rh["trips"][0]["trip_id"]
    rd = requests.get(f"{API}/ride/{trip_id}", headers=h, timeout=15)
    assert rd.status_code == 200
    j = rd.json()
    assert j["trip"]["trip_id"] == trip_id
    assert isinstance(j["telemetry"], list)

    inc = requests.get(f"{API}/incident/latest", headers=h, timeout=10)
    assert inc.status_code == 200
    b = inc.json()
    assert "severity" in b and "maps_link" in b
    assert "_id" not in b

    contacts = requests.get(f"{API}/emergency-contacts", headers=h, timeout=10).json()
    assert len(contacts["contacts"]) >= 3

    gf = requests.get(f"{API}/geofences", headers=h, timeout=10).json()
    assert len(gf["geofences"]) >= 2

    med = requests.get(f"{API}/medical-profile", headers=h, timeout=10).json()
    assert med.get("blood_group") == "O+"

    nt = requests.get(f"{API}/notifications", headers=h, timeout=10).json()
    assert len(nt["notifications"]) >= 3


# ---------- simulator incident ----------
def test_simulator_incident(user_session):
    r = requests.post(f"{API}/simulator/incident", headers=auth(user_session["token"]), timeout=15)
    assert r.status_code == 200
    b = r.json()
    assert b["severity"] in ("moderate", "high", "critical")
    assert b["maps_link"].startswith("https://www.google.com/maps")
    assert "_id" not in b


# ---------- weekly report ----------
def test_weekly_report_shape(user_session):
    r = requests.get(f"{API}/weekly-report", headers=auth(user_session["token"]), timeout=60)
    assert r.status_code == 200, r.text
    b = r.json()
    for k in ("safety_score", "risk_level", "summary", "recommendations"):
        assert k in b, f"missing {k}"
    assert isinstance(b["recommendations"], list)
    assert isinstance(b["safety_score"], int)


# ---------- Geofence CRUD ----------
def test_geofence_crud(user_session):
    h = auth(user_session["token"])
    payload = {"name": "TEST_GF", "latitude": 28.6, "longitude": 77.2, "radius_m": 250}
    c = requests.post(f"{API}/geofence", json=payload, headers=h, timeout=10)
    assert c.status_code == 200
    gid = c.json()["geofence_id"]
    u = requests.put(f"{API}/geofence/{gid}", json={**payload, "name": "TEST_GF2"}, headers=h, timeout=10)
    assert u.status_code == 200
    assert u.json()["name"] == "TEST_GF2"
    d = requests.delete(f"{API}/geofence/{gid}", headers=h, timeout=10)
    assert d.status_code == 200 and d.json()["deleted"] == 1


# ---------- Contact CRUD ----------
def test_contact_crud(user_session):
    h = auth(user_session["token"])
    p = {"name": "TEST_C", "phone": "+1234567890", "relationship": "Friend", "priority": 5}
    c = requests.post(f"{API}/emergency-contacts", json=p, headers=h, timeout=10)
    assert c.status_code == 200
    cid = c.json()["contact_id"]
    u = requests.put(f"{API}/emergency-contacts/{cid}", json={**p, "name": "TEST_C2"}, headers=h, timeout=10)
    assert u.status_code == 200 and u.json()["name"] == "TEST_C2"
    d = requests.delete(f"{API}/emergency-contacts/{cid}", headers=h, timeout=10)
    assert d.status_code == 200


# ---------- Medical put/get ----------
def test_medical_put_get(user_session):
    h = auth(user_session["token"])
    p = {"blood_group": "A+", "allergies": "None", "conditions": "",
         "notes": "TEST", "organ_donor": False}
    u = requests.put(f"{API}/medical-profile", json=p, headers=h, timeout=10)
    assert u.status_code == 200
    g = requests.get(f"{API}/medical-profile", headers=h, timeout=10).json()
    assert g["blood_group"] == "A+"
    assert "_id" not in g
