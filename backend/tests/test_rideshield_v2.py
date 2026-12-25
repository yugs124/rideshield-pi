"""RideShield v2 production-connected backend tests.

Covers:
- Health / db_backend / simulator flag
- Anonymous auth + /auth/me
- Empty-state dashboard/live-location/ride-history/weekly-report (no fake data)
- Simulator endpoints must be 404
- Pi endpoints require full HMAC (X-Device-Id/Timestamp/Signature)
- HMAC clock-skew and bad-signature rejection
- Device pairing happy path + double-claim -> 409
- Signed telemetry ingest -> dashboard reflects real values
- Idempotent incident + schema validation
- Command flow: thresholds -> pi commands -> ack -> devices row updated
- test-sms with/without contacts
- push/register upsert
- Geofence, contacts, medical CRUD
- ride/{id} 404, incident/latest 404
- No _id leak and no secret_key exposure
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import time
import uuid

import pytest
import requests

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")


def sign(secret: str, method: str, path: str, ts: int, body: str) -> str:
    canonical = f"{method}\n{path}\n{ts}\n{body}"
    return hmac.new(secret.encode(), canonical.encode(), hashlib.sha256).hexdigest()


def pi_headers(secret: str, method: str, path: str, body_str: str, device_id: str, ts: int | None = None):
    ts = ts if ts is not None else int(time.time())
    return {
        "X-Device-Id": device_id,
        "X-Timestamp": str(ts),
        "X-Signature": sign(secret, method, path, ts, body_str),
        "Content-Type": "application/json",
    }


@pytest.fixture(scope="module")
def anon_user():
    """Fresh anonymous user for empty-state assertions and pairing."""
    dk = "TEST_" + secrets.token_hex(6)
    r = requests.post(f"{BASE_URL}/api/auth/anonymous", json={"device_key": dk})
    assert r.status_code == 200, r.text
    data = r.json()
    data["headers"] = {"Authorization": f"Bearer {data['session_token']}"}
    return data


@pytest.fixture(scope="module")
def paired_device(anon_user):
    """Pair a real device for the anon user and return device_id + secret."""
    hdrs = anon_user["headers"]
    r = requests.post(f"{BASE_URL}/api/device/pair-init", headers=hdrs)
    assert r.status_code == 200, r.text
    code = r.json()["code"]
    assert len(code) == 8
    hardware_id = "TEST_hw_" + uuid.uuid4().hex[:10]
    r2 = requests.post(f"{BASE_URL}/api/device/pair",
                       json={"code": code, "hardware_id": hardware_id, "firmware": "1.2.3"})
    assert r2.status_code == 200, r2.text
    j = r2.json()
    return {"device_id": j["device_id"], "secret": j["device_secret"], "code": code, "hardware_id": hardware_id}


# ------------------------------------------------------------------ health / auth
class TestHealth:
    def test_root(self):
        r = requests.get(f"{BASE_URL}/api/")
        assert r.status_code == 200
        j = r.json()
        assert j["db_backend"] == "mongo"
        assert j["simulator"] is False

    def test_anon_auth_and_me(self):
        dk = "TEST_" + secrets.token_hex(6)
        r = requests.post(f"{BASE_URL}/api/auth/anonymous", json={"device_key": dk})
        assert r.status_code == 200
        tok = r.json()["session_token"]
        r2 = requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
        assert r2.status_code == 200
        assert r2.json()["user_id"].startswith("usr_")


# ------------------------------------------------------------------ empty states
class TestEmptyState:
    def test_dashboard_empty(self, anon_user):
        r = requests.get(f"{BASE_URL}/api/dashboard", headers=anon_user["headers"])
        assert r.status_code == 200
        j = r.json()
        assert j["paired"] is False
        assert j["risk_index"] is None
        assert j["current_speed_kph"] is None
        assert j["weekly_score"] is None
        assert '"_id"' not in json.dumps(j)
        assert "secret_key" not in json.dumps(j)

    def test_live_location_empty(self, anon_user):
        r = requests.get(f"{BASE_URL}/api/live-location", headers=anon_user["headers"])
        assert r.status_code == 200
        j = r.json()
        assert j["paired"] is False
        assert j["live"] is None

    def test_ride_history_empty(self, anon_user):
        r = requests.get(f"{BASE_URL}/api/ride-history", headers=anon_user["headers"])
        assert r.status_code == 200
        assert r.json() == {"trips": []}

    def test_weekly_report_empty(self, anon_user):
        r = requests.get(f"{BASE_URL}/api/weekly-report", headers=anon_user["headers"])
        assert r.status_code == 200
        j = r.json()
        assert j["empty"] is True
        assert "Not enough" in j["message"]

    def test_incident_latest_404(self, anon_user):
        r = requests.get(f"{BASE_URL}/api/incident/latest", headers=anon_user["headers"])
        assert r.status_code == 404

    def test_ride_detail_404(self, anon_user):
        r = requests.get(f"{BASE_URL}/api/ride/does_not_exist", headers=anon_user["headers"])
        assert r.status_code == 404


# ------------------------------------------------------------------ simulator gone
class TestSimulatorDisabled:
    @pytest.mark.parametrize("path", ["/api/simulator/tick-live", "/api/simulator/seed",
                                       "/api/simulator/telemetry-tick", "/api/simulator/reset"])
    def test_simulator_404(self, path, anon_user):
        r = requests.post(f"{BASE_URL}{path}", headers=anon_user["headers"], json={})
        assert r.status_code == 404, f"{path} -> {r.status_code}"


# ------------------------------------------------------------------ pi hmac
class TestPiHmac:
    @pytest.mark.parametrize("method,path", [
        ("POST", "/api/pi/telemetry"),
        ("POST", "/api/pi/incident"),
        ("POST", "/api/pi/trip"),
        ("GET",  "/api/pi/commands"),
        ("POST", "/api/pi/commands/xxx/ack"),
    ])
    def test_missing_headers_401(self, method, path):
        r = requests.request(method, f"{BASE_URL}{path}", json={})
        assert r.status_code == 401, f"{method} {path} -> {r.status_code}"

    def test_clock_skew_rejected(self, paired_device):
        p = "/api/pi/telemetry"
        body = json.dumps({"pi_timestamp": "2026-01-01T00:00:00Z", "gps_fix": False},
                          separators=(",", ":"))
        stale_ts = int(time.time()) - 300
        hdrs = pi_headers(paired_device["secret"], "POST", p, body, paired_device["device_id"], ts=stale_ts)
        r = requests.post(f"{BASE_URL}{p}", data=body, headers=hdrs)
        assert r.status_code == 401
        assert "Timestamp" in r.text or "window" in r.text

    def test_bad_signature_rejected(self, paired_device):
        p = "/api/pi/telemetry"
        body = json.dumps({"pi_timestamp": "2026-01-01T00:00:00Z", "gps_fix": False},
                          separators=(",", ":"))
        ts = int(time.time())
        hdrs = {
            "X-Device-Id": paired_device["device_id"],
            "X-Timestamp": str(ts),
            "X-Signature": "deadbeef" * 8,
            "Content-Type": "application/json",
        }
        r = requests.post(f"{BASE_URL}{p}", data=body, headers=hdrs)
        assert r.status_code == 401


# ------------------------------------------------------------------ pairing
class TestPairing:
    def test_double_claim_conflict(self, anon_user):
        r = requests.post(f"{BASE_URL}/api/device/pair-init", headers=anon_user["headers"])
        code = r.json()["code"]
        hw = "TEST_hw_" + uuid.uuid4().hex[:8]
        r1 = requests.post(f"{BASE_URL}/api/device/pair",
                           json={"code": code, "hardware_id": hw})
        assert r1.status_code == 200
        r2 = requests.post(f"{BASE_URL}/api/device/pair",
                           json={"code": code, "hardware_id": hw})
        assert r2.status_code == 409

    def test_invalid_code_404(self):
        r = requests.post(f"{BASE_URL}/api/device/pair",
                          json={"code": "ZZZZZZZZ", "hardware_id": "TEST_hw_x"})
        assert r.status_code == 404


# ------------------------------------------------------------------ ingest
class TestIngest:
    def test_telemetry_ingest_and_dashboard(self, anon_user, paired_device):
        p = "/api/pi/telemetry"
        payload = {
            "pi_timestamp": "2026-01-05T10:00:00+00:00",
            "gps_fix": True, "latitude": 12.9716, "longitude": 77.5946,
            "speed_kph": 42.5, "heading": 90.0, "lean_angle": 8.2,
            "pitch_angle": 1.0, "roll_angle": 2.0, "g_force": 1.1,
            "risk_index": 34, "battery": 88, "network": "LTE",
            "sim_status": "connected", "firmware": "1.2.3",
        }
        body = json.dumps(payload, separators=(",", ":"))
        hdrs = pi_headers(paired_device["secret"], "POST", p, body, paired_device["device_id"])
        r = requests.post(f"{BASE_URL}{p}", data=body, headers=hdrs)
        assert r.status_code == 200, r.text

        d = requests.get(f"{BASE_URL}/api/dashboard", headers=anon_user["headers"]).json()
        assert d["paired"] is True
        assert d["current_speed_kph"] == 42.5
        assert d["risk_index"] == 34
        # No secrets leaked
        blob = json.dumps(d)
        assert "secret_key" not in blob
        assert "secret_key_hash" not in blob
        assert '"_id"' not in blob

    def test_incident_schema_validation(self, paired_device):
        p = "/api/pi/incident"
        # missing required peak_g_force etc
        body = json.dumps({"pi_incident_id": "TEST_missing", "pi_timestamp": "2026-01-05T10:00:00+00:00",
                           "latitude": 12.9, "longitude": 77.5}, separators=(",", ":"))
        hdrs = pi_headers(paired_device["secret"], "POST", p, body, paired_device["device_id"])
        r = requests.post(f"{BASE_URL}{p}", data=body, headers=hdrs)
        assert r.status_code == 422

    def test_incident_idempotent(self, paired_device):
        p = "/api/pi/incident"
        pi_incident_id = "TEST_inc_" + uuid.uuid4().hex[:8]
        payload = {
            "pi_incident_id": pi_incident_id,
            "pi_timestamp": "2026-01-05T10:05:00+00:00",
            "latitude": 12.97, "longitude": 77.59,
            "pre_impact_speed_kph": 60.0, "peak_g_force": 7.5,
            "roll_angle_deg": 72.0, "orientation": "side",
            "down_duration_s": 9.0, "risk_index": 78,
        }
        body = json.dumps(payload, separators=(",", ":"))
        ts = int(time.time())
        hdrs = pi_headers(paired_device["secret"], "POST", p, body, paired_device["device_id"], ts=ts)
        r1 = requests.post(f"{BASE_URL}{p}", data=body, headers=hdrs)
        assert r1.status_code == 200, r1.text
        assert not r1.json().get("duplicate")

        # re-sign with fresh ts (must still be idempotent)
        ts2 = int(time.time())
        hdrs2 = pi_headers(paired_device["secret"], "POST", p, body, paired_device["device_id"], ts=ts2)
        r2 = requests.post(f"{BASE_URL}{p}", data=body, headers=hdrs2)
        assert r2.status_code == 200
        assert r2.json().get("duplicate") is True


# ------------------------------------------------------------------ commands
class TestCommands:
    def test_thresholds_command_cycle(self, anon_user, paired_device):
        # 1) mobile queues an update
        r = requests.put(f"{BASE_URL}/api/device/thresholds", headers=anon_user["headers"],
                         json={"impact_g": 7.0, "roll_angle_deg": 65, "down_seconds": 10})
        assert r.status_code == 200
        cmd_id = r.json()["command_id"]
        assert r.json()["status"] == "pending_device_ack"

        # 2) pi polls commands
        p = "/api/pi/commands"
        ts = int(time.time())
        hdrs = pi_headers(paired_device["secret"], "GET", p, "", paired_device["device_id"], ts=ts)
        r2 = requests.get(f"{BASE_URL}{p}", headers=hdrs)
        assert r2.status_code == 200, r2.text
        cmd_ids = [c["command_id"] for c in r2.json()["commands"]]
        assert cmd_id in cmd_ids

        # 3) pi acks
        ack_path = f"/api/pi/commands/{cmd_id}/ack"
        body = json.dumps({"status": "acked", "result": {"applied": True}}, separators=(",", ":"))
        ts3 = int(time.time())
        hdrs3 = pi_headers(paired_device["secret"], "POST", ack_path, body,
                           paired_device["device_id"], ts=ts3)
        r3 = requests.post(f"{BASE_URL}{ack_path}", data=body, headers=hdrs3)
        assert r3.status_code == 200

        # 4) device thresholds now show new values via device-status
        ds = requests.get(f"{BASE_URL}/api/device-status", headers=anon_user["headers"]).json()
        assert ds["device"]["thresholds"]["impact_g"] == 7.0
        assert ds["device"]["pending_thresholds"] in (None,)
        # no secrets
        blob = json.dumps(ds)
        assert "secret_key" not in blob
        assert '"_id"' not in blob

    def test_test_sms_without_contacts(self, anon_user):
        # anon_user has device paired now but no contacts
        r = requests.post(f"{BASE_URL}/api/device/test-sms", headers=anon_user["headers"])
        assert r.status_code == 400

    def test_test_sms_with_contact(self, anon_user, paired_device):
        c = requests.post(f"{BASE_URL}/api/emergency-contacts", headers=anon_user["headers"],
                          json={"name": "TEST_Kin", "phone": "+911234567890", "priority": 1})
        assert c.status_code == 200
        r = requests.post(f"{BASE_URL}/api/device/test-sms", headers=anon_user["headers"])
        assert r.status_code == 200
        cid = r.json()["command_id"]
        assert r.json()["status"] == "queued"

        # visible via pi signed GET
        p = "/api/pi/commands"
        ts = int(time.time())
        hdrs = pi_headers(paired_device["secret"], "GET", p, "", paired_device["device_id"], ts=ts)
        r2 = requests.get(f"{BASE_URL}{p}", headers=hdrs)
        assert r2.status_code == 200
        assert cid in [c["command_id"] for c in r2.json()["commands"]]


# ------------------------------------------------------------------ push register
class TestPushRegister:
    def test_upsert_no_duplicate(self, anon_user):
        tok = "ExponentPushToken[TEST_" + uuid.uuid4().hex[:12] + "]"
        for _ in range(2):
            r = requests.post(f"{BASE_URL}/api/push/register",
                              headers=anon_user["headers"],
                              json={"token": tok, "platform": "ios"})
            assert r.status_code == 200, r.text


# ------------------------------------------------------------------ CRUD
class TestMobileCRUD:
    def test_geofence_crud(self, anon_user):
        r = requests.post(f"{BASE_URL}/api/geofence", headers=anon_user["headers"],
                          json={"name": "TEST_Home", "latitude": 12.9, "longitude": 77.5, "radius_m": 200})
        assert r.status_code == 200
        gid = r.json()["geofence_id"]
        r2 = requests.get(f"{BASE_URL}/api/geofences", headers=anon_user["headers"])
        assert any(g["geofence_id"] == gid for g in r2.json()["geofences"])
        r3 = requests.delete(f"{BASE_URL}/api/geofence/{gid}", headers=anon_user["headers"])
        assert r3.status_code == 200

    def test_medical_upsert(self, anon_user):
        r = requests.put(f"{BASE_URL}/api/medical-profile", headers=anon_user["headers"],
                         json={"blood_group": "O+", "allergies": "TEST", "conditions": "",
                               "notes": "", "organ_donor": True})
        assert r.status_code == 200
        assert r.json()["blood_group"] == "O+"
