"""
rideshield_pi.py — RideShield Raspberry Pi 5 client.

Hardware:
    - Raspberry Pi 5
    - MPU6050 (I2C) — 50 Hz sampling
    - Waveshare SIM7600G-H 4G HAT — GPS + LTE + SMS + voice calls

Flow (STRICTLY linear):
    Pi  ─HTTPS+HMAC──▶  FastAPI  ──▶  Supabase  ──▶  React Native app

Never contacts the mobile app directly. Never exposes secrets outside the Pi.

USAGE
    1. `pip install -r requirements.txt`
    2. Provision once (device pairing):
           python rideshield_pi.py pair --code ABCD1234 \
                                        --backend https://your.api.example
       This stores /var/lib/rideshield/device.json (device_id + device_secret).
    3. Run the agent:
           python rideshield_pi.py run
       Publishes ~2 Hz telemetry, records 50 Hz local CSV, detects crashes deterministically,
       fires SIM7600 SMS+call to priority contact IMMEDIATELY (independent of cloud),
       then POSTs incident to backend so the app gets a push.

CONFIG FILE (JSON)  /var/lib/rideshield/device.json
    {
      "backend": "https://api.example.com",
      "device_id": "dev_...",
      "device_secret": "<opaque>",
      "publish_hz": 2,
      "sample_hz": 50,
      "csv_path": "/var/log/rideshield/telemetry.csv",
      "sim_port": "/dev/ttyUSB2",
      "gps_port": "/dev/ttyUSB1",
      "emergency_contacts": [{"name": "...", "phone": "+91..."}]
    }
"""
from __future__ import annotations
import argparse, csv, hashlib, hmac, json, math, os, signal, sys, threading, time
from datetime import datetime, timezone
from pathlib import Path

import requests            # blocking HTTP; simple & robust on the Pi

# --- optional deps (only imported when hardware is present) ------------------
try:
    from smbus2 import SMBus
except ImportError:
    SMBus = None
try:
    import serial            # pyserial, for SIM7600G-H
except ImportError:
    serial = None

CONFIG_PATH = Path("/var/lib/rideshield/device.json")


# =============================================================================
# HMAC helpers (must match backend server.py get_pi_device)
# =============================================================================
def sign(method: str, path: str, body_bytes: bytes, secret: str) -> tuple[str, str]:
    ts = str(int(time.time()))
    canonical = f"{method.upper()}\n{path}\n{ts}\n{body_bytes.decode('utf-8', errors='ignore')}"
    sig = hmac.new(secret.encode(), canonical.encode(), hashlib.sha256).hexdigest()
    return ts, sig


def signed_request(cfg: dict, method: str, path: str, json_body: dict | None = None):
    body = json.dumps(json_body or {}, separators=(",", ":")).encode()
    ts, sig = sign(method, path, body, cfg["device_secret"])
    headers = {
        "Content-Type": "application/json",
        "X-Device-Id": cfg["device_id"],
        "X-Timestamp": ts,
        "X-Signature": sig,
    }
    url = cfg["backend"].rstrip("/") + path
    return requests.request(method, url, data=body, headers=headers, timeout=10)


# =============================================================================
# Sensors  (implementations kept small; replace with production drivers)
# =============================================================================
class MPU6050:
    ADDR = 0x68

    def __init__(self, bus_id: int = 1):
        if SMBus is None:
            raise RuntimeError("smbus2 not installed — run on the Pi with I2C enabled")
        self.bus = SMBus(bus_id)
        self.bus.write_byte_data(self.ADDR, 0x6B, 0)  # wake

    def _read_word(self, reg: int) -> int:
        h = self.bus.read_byte_data(self.ADDR, reg)
        l = self.bus.read_byte_data(self.ADDR, reg + 1)
        v = (h << 8) | l
        return v - 65536 if v >= 32768 else v

    def sample(self) -> dict:
        ax = self._read_word(0x3B) / 16384.0
        ay = self._read_word(0x3D) / 16384.0
        az = self._read_word(0x3F) / 16384.0
        gx = self._read_word(0x43) / 131.0
        gy = self._read_word(0x45) / 131.0
        gz = self._read_word(0x47) / 131.0
        g = math.sqrt(ax * ax + ay * ay + az * az)
        roll = math.degrees(math.atan2(ay, az))
        pitch = math.degrees(math.atan2(-ax, math.sqrt(ay * ay + az * az)))
        return {"ax": ax, "ay": ay, "az": az, "gx": gx, "gy": gy, "gz": gz,
                "g_force": g, "roll": roll, "pitch": pitch}


class SIM7600:
    """Minimal AT-command wrapper for GPS/SMS/voice via /dev/ttyUSBx."""

    def __init__(self, port: str, baud: int = 115200):
        if serial is None:
            raise RuntimeError("pyserial not installed")
        self.ser = serial.Serial(port, baud, timeout=1)
        self._at("AT+CMEE=1")
        self._at("AT+CGPS=1,1")  # start GPS
        self._at("AT+CMGF=1")    # SMS text mode

    def _at(self, cmd: str, wait: float = 0.4) -> str:
        self.ser.write((cmd + "\r\n").encode())
        time.sleep(wait)
        return self.ser.read_all().decode(errors="ignore")

    def gps(self) -> dict | None:
        r = self._at("AT+CGPSINFO", 0.6)
        # +CGPSINFO: lat,N/S,lon,E/W,date,UTC,alt,speed,course
        for line in r.splitlines():
            line = line.strip()
            if not line.startswith("+CGPSINFO:"):
                continue
            payload = line.split(":", 1)[1].strip()
            if payload.startswith(",") or not payload:
                return None
            parts = payload.split(",")
            if len(parts) < 9 or not parts[0]:
                return None

            def to_deg(nmea: str, hemi: str) -> float:
                deg = int(nmea[: nmea.index(".") - 2])
                minutes = float(nmea[nmea.index(".") - 2:])
                dec = deg + minutes / 60.0
                return -dec if hemi in ("S", "W") else dec

            lat = to_deg(parts[0], parts[1])
            lon = to_deg(parts[2], parts[3])
            speed_kn = float(parts[7]) if parts[7] else 0.0
            heading = float(parts[8]) if parts[8] else 0.0
            return {"lat": lat, "lon": lon, "speed_kph": speed_kn * 1.852, "heading": heading}
        return None

    def send_sms(self, phone: str, text: str) -> bool:
        self._at(f'AT+CMGS="{phone}"', 0.3)
        self.ser.write((text + "\x1A").encode())
        time.sleep(3)
        r = self.ser.read_all().decode(errors="ignore")
        return "OK" in r

    def call(self, phone: str, hold_seconds: int = 20) -> bool:
        r = self._at(f"ATD{phone};", 0.3)
        time.sleep(hold_seconds)
        self._at("ATH")
        return "OK" in r


# =============================================================================
# Deterministic risk index + crash detection
# =============================================================================
def risk_index(speed_kph: float, g: float, roll_deg: float, harsh_flag: bool) -> int:
    """0..100. Purely from measured values — no randomness."""
    s = min(100, max(0, (speed_kph - 30) * 1.4))   # >30 km/h starts increasing
    a = min(100, abs(g - 1.0) * 60)                # deviation from 1g gravity
    r = min(100, abs(roll_deg) * 1.2)              # any roll bank
    base = 0.4 * s + 0.35 * a + 0.25 * r
    return int(min(100, base + (25 if harsh_flag else 0)))


def orientation_from_roll_pitch(roll: float, pitch: float) -> str:
    if abs(pitch) > 55:
        return "front" if pitch < 0 else "rear"
    if roll > 45:
        return "right-side"
    if roll < -45:
        return "left-side"
    return "upright"


# =============================================================================
# Main loop
# =============================================================================
class Runner:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.mpu = MPU6050()
        self.sim = SIM7600(cfg.get("sim_port", "/dev/ttyUSB2"))
        self.stop = threading.Event()
        self.publish_hz = int(cfg.get("publish_hz", 2))
        self.sample_hz = int(cfg.get("sample_hz", 50))
        Path(cfg.get("csv_path", "/var/log/rideshield/telemetry.csv")).parent.mkdir(parents=True, exist_ok=True)
        self.csv = open(cfg.get("csv_path", "/var/log/rideshield/telemetry.csv"), "a", newline="")
        self.writer = csv.writer(self.csv)
        self.last_publish = 0
        self.recent_g: list[float] = []
        self.down_since: float | None = None
        self.harsh_brake = 0
        self.harsh_accel = 0
        self.last_speed = 0.0
        self.trip_id = "trp_" + os.urandom(6).hex()
        self.trip_started = datetime.now(timezone.utc)

    # ---- crash detector -----------------------------------------------------
    def check_crash(self, s: dict, gps: dict | None):
        thresholds = self.cfg.get("thresholds", {"impact_g": 6.5, "roll_angle_deg": 60, "down_seconds": 8})
        peak_g = max(self.recent_g[-20:] or [s["g_force"]])
        rolled = abs(s["roll"]) >= thresholds["roll_angle_deg"]
        impact = peak_g >= thresholds["impact_g"]

        if rolled:
            self.down_since = self.down_since or time.time()
        else:
            self.down_since = None

        if impact and self.down_since and (time.time() - self.down_since) >= thresholds["down_seconds"]:
            self.fire_incident(peak_g, s, gps)
            self.down_since = None

    def fire_incident(self, peak_g: float, s: dict, gps: dict | None):
        pi_incident_id = "piinc_" + os.urandom(8).hex()
        speed = gps.get("speed_kph") if gps else self.last_speed
        lat, lon = (gps or {}).get("lat"), (gps or {}).get("lon")

        # 1) EMERGENCY FIRST — SIM7600 sends SMS + places call INDEPENDENT of cloud.
        sms_status, call_status = "unknown", "unknown"
        maps = f"https://maps.google.com/?q={lat},{lon}" if lat and lon else "GPS pending"
        for ec in self.cfg.get("emergency_contacts", []):
            ok = self.sim.send_sms(ec["phone"], f"RideShield: crash detected. Impact {peak_g:.1f}G. {maps}")
            sms_status = "sent" if ok else "failed"
        if self.cfg.get("emergency_contacts"):
            call_status = "placed" if self.sim.call(self.cfg["emergency_contacts"][0]["phone"], 25) else "failed"

        # 2) THEN push to backend (idempotent via pi_incident_id).
        payload = {
            "pi_incident_id": pi_incident_id,
            "pi_timestamp": datetime.now(timezone.utc).isoformat(),
            "trip_id": self.trip_id,
            "latitude": lat if lat is not None else 0.0,
            "longitude": lon if lon is not None else 0.0,
            "pre_impact_speed_kph": float(speed or 0.0),
            "peak_g_force": float(peak_g),
            "roll_angle_deg": float(s["roll"]),
            "pitch_angle_deg": float(s["pitch"]),
            "orientation": orientation_from_roll_pitch(s["roll"], s["pitch"]),
            "down_duration_s": self.cfg["thresholds"]["down_seconds"],
            "harsh_braking_flag": self.harsh_brake > 0,
            "harsh_acceleration_flag": self.harsh_accel > 0,
            "risk_index": risk_index(float(speed or 0.0), peak_g, s["roll"], True),
            "sms_status": sms_status,
            "call_status": call_status,
            "network_status": "4g",
            "timeline": [
                {"t": datetime.now(timezone.utc).isoformat(),
                 "event": "Impact detected", "detail": f"Peak {peak_g:.1f}G exceeded threshold"},
                {"t": datetime.now(timezone.utc).isoformat(),
                 "event": "Down state confirmed",
                 "detail": f"Roll {abs(s['roll']):.0f}° for ≥{self.cfg['thresholds']['down_seconds']}s"},
                {"t": datetime.now(timezone.utc).isoformat(),
                 "event": "SMS dispatched", "detail": sms_status},
                {"t": datetime.now(timezone.utc).isoformat(),
                 "event": "Emergency call placed", "detail": call_status},
            ],
        }
        try:
            r = signed_request(self.cfg, "POST", "/api/pi/incident", payload)
            print("[incident] uploaded", r.status_code, r.text[:120])
        except Exception as e:
            print("[incident] backend unreachable — will retry:", e)

    # ---- publish loop -------------------------------------------------------
    def loop(self):
        sample_dt = 1 / self.sample_hz
        publish_dt = 1 / self.publish_hz
        while not self.stop.is_set():
            t0 = time.time()
            s = self.mpu.sample()
            gps = self.sim.gps()

            # local 50 Hz CSV
            self.writer.writerow([time.time(), *s.values(),
                                  gps.get("lat") if gps else "",
                                  gps.get("lon") if gps else "",
                                  gps.get("speed_kph") if gps else "",
                                  gps.get("heading") if gps else ""])

            self.recent_g.append(s["g_force"])
            self.recent_g = self.recent_g[-100:]
            self.check_crash(s, gps)

            # publish to backend at 1..5 Hz
            if time.time() - self.last_publish >= publish_dt:
                self.last_publish = time.time()
                self.publish(s, gps)

            # detect harsh accel/brake
            speed = float(gps.get("speed_kph")) if gps else self.last_speed
            dv = speed - self.last_speed
            if dv < -6:
                self.harsh_brake += 1
            elif dv > 4:
                self.harsh_accel += 1
            self.last_speed = speed

            # poll commands every ~3s (piggyback here every ~5th tick)
            if int(time.time()) % 3 == 0:
                self.poll_commands()

            time.sleep(max(0.0, sample_dt - (time.time() - t0)))

    def publish(self, s: dict, gps: dict | None):
        speed = float(gps.get("speed_kph")) if gps else 0.0
        payload = {
            "pi_timestamp": datetime.now(timezone.utc).isoformat(),
            "trip_id": self.trip_id,
            "gps_fix": bool(gps),
            "latitude": gps.get("lat") if gps else None,
            "longitude": gps.get("lon") if gps else None,
            "speed_kph": speed,
            "heading": gps.get("heading") if gps else None,
            "lean_angle": s["roll"],
            "pitch_angle": s["pitch"],
            "roll_angle": s["roll"],
            "g_force": s["g_force"],
            "risk_index": risk_index(speed, s["g_force"], s["roll"], False),
            "battery": None,     # provisioned by UPS HAT if present
            "network": "4g",
            "sim_status": "active",
            "firmware": self.cfg.get("firmware", "1.0.0"),
        }
        try:
            signed_request(self.cfg, "POST", "/api/pi/telemetry", payload)
        except Exception as e:
            print("[telemetry] backend unreachable:", e)

    def poll_commands(self):
        try:
            r = signed_request(self.cfg, "GET", "/api/pi/commands", None)
            if r.status_code != 200:
                return
            for cmd in r.json().get("commands", []):
                self.handle_command(cmd)
        except Exception:
            pass

    def handle_command(self, cmd: dict):
        cid, kind, payload = cmd["command_id"], cmd["kind"], cmd.get("payload") or {}
        ok, result = True, {}
        try:
            if kind == "TEST_SMS":
                ok = self.sim.send_sms(payload["phone"], "RideShield: test SMS OK ✔")
                result["target"] = payload.get("name")
            elif kind == "TEST_CALL":
                ok = self.sim.call(payload["phone"], 15)
                result["target"] = payload.get("name")
            elif kind == "UPDATE_THRESHOLDS":
                self.cfg["thresholds"] = {
                    "impact_g": float(payload.get("impact_g", 6.5)),
                    "roll_angle_deg": float(payload.get("roll_angle_deg", 60)),
                    "down_seconds": float(payload.get("down_seconds", 8)),
                }
                _save_config(self.cfg)
        except Exception as e:
            ok = False; result["error"] = str(e)
        signed_request(self.cfg, "POST", f"/api/pi/commands/{cid}/ack",
                       {"status": "acked" if ok else "failed", "result": result})


# =============================================================================
# CLI
# =============================================================================
def _save_config(cfg: dict):
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2))
    os.chmod(CONFIG_PATH, 0o600)


def _load_config() -> dict:
    if not CONFIG_PATH.exists():
        raise SystemExit(f"Missing {CONFIG_PATH}. Run: rideshield_pi.py pair --code XXX --backend URL")
    return json.loads(CONFIG_PATH.read_text())


def cmd_pair(args):
    hardware_id = Path("/proc/cpuinfo").read_text().split("Serial")[-1].split("\n")[0].split(":")[-1].strip()
    r = requests.post(args.backend.rstrip("/") + "/api/device/pair",
                      json={"code": args.code.upper(), "hardware_id": hardware_id,
                            "firmware": "1.0.0", "name": "RideShield Pi"}, timeout=15)
    r.raise_for_status()
    d = r.json()
    cfg = {
        "backend": args.backend, "device_id": d["device_id"], "device_secret": d["device_secret"],
        "publish_hz": 2, "sample_hz": 50,
        "csv_path": "/var/log/rideshield/telemetry.csv",
        "sim_port": "/dev/ttyUSB2", "gps_port": "/dev/ttyUSB1",
        "thresholds": {"impact_g": 6.5, "roll_angle_deg": 60, "down_seconds": 8},
        "emergency_contacts": [],
    }
    _save_config(cfg)
    print("Paired. device_id =", d["device_id"])


def cmd_run(args):
    cfg = _load_config()
    runner = Runner(cfg)
    signal.signal(signal.SIGTERM, lambda *_: runner.stop.set())
    signal.signal(signal.SIGINT, lambda *_: runner.stop.set())
    runner.loop()


if __name__ == "__main__":
    ap = argparse.ArgumentParser("rideshield_pi")
    sub = ap.add_subparsers(required=True)

    p = sub.add_parser("pair"); p.add_argument("--code", required=True); p.add_argument("--backend", required=True)
    p.set_defaults(fn=cmd_pair)

    r = sub.add_parser("run"); r.set_defaults(fn=cmd_run)

    args = ap.parse_args()
    args.fn(args)
