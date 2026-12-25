"""
step1_telemetry.py — RideShield Pi 4 client (Step 1 + Step 2).

Scope after Step 2:
    - Read real MPU6050 over I2C   (Step 1, unchanged)
    - Compute ax_g, ay_g, az_g, gx_dps, gy_dps, gz_dps, total_g, roll_deg, pitch_deg
    - Read real GNSS from SIM7600G-H over /dev/ttyUSB2 using AT+CGNSSINFO   (Step 2, NEW)
    - Parse latitude / longitude / speed_kph / heading / altitude / fix status
    - POST /api/pi/telemetry ~1 Hz using the existing X-Device-Id / X-Timestamp / X-Signature HMAC

Still out of scope (do NOT touch):
    - No crash detection, no risk calc, no AI, no SMS/calls, no Supabase migration.
    - No mobile UI changes.
    - real1.py CSV logger is not touched.

Config (env vars, NEVER hardcoded):
    BACKEND_URL       e.g. https://your-backend.example
    DEVICE_ID         from pairing (dev_xxxxxxxxxxxx)
    DEVICE_SECRET     from pairing
    PUBLISH_HZ        default 1
    I2C_BUS           default 1
    MPU_ADDR          default 0x68
    FIRMWARE          default 'step2-1.0.0'
    GNSS_PORT         default '/dev/ttyUSB2'
    GNSS_BAUD         default 115200
    GNSS_ENABLE_AT    default '1'  (send AT+CGNSSPWR=1 on startup; harmless if already on)
"""
from __future__ import annotations
import hashlib, hmac, json, math, os, signal, sys, threading, time
from datetime import datetime, timezone

import requests
import serial
from smbus2 import SMBus

# --- MPU6050 register map (unchanged from Step 1) --------------------------
PWR_MGMT_1   = 0x6B
ACCEL_XOUT_H = 0x3B
GYRO_XOUT_H  = 0x43
ACC_SCALE    = 16384.0
GYR_SCALE    = 131.0


class MPU6050:
    def __init__(self, bus_id: int, addr: int):
        self.bus = SMBus(bus_id)
        self.addr = addr
        self.bus.write_byte_data(self.addr, PWR_MGMT_1, 0)  # wake

    def _read_word(self, reg: int) -> int:
        hi = self.bus.read_byte_data(self.addr, reg)
        lo = self.bus.read_byte_data(self.addr, reg + 1)
        v = (hi << 8) | lo
        return v - 65536 if v >= 32768 else v

    def sample(self) -> dict:
        ax = self._read_word(ACCEL_XOUT_H)     / ACC_SCALE
        ay = self._read_word(ACCEL_XOUT_H + 2) / ACC_SCALE
        az = self._read_word(ACCEL_XOUT_H + 4) / ACC_SCALE
        gx = self._read_word(GYRO_XOUT_H)      / GYR_SCALE
        gy = self._read_word(GYRO_XOUT_H + 2)  / GYR_SCALE
        gz = self._read_word(GYRO_XOUT_H + 4)  / GYR_SCALE
        total_g   = math.sqrt(ax * ax + ay * ay + az * az)
        roll_deg  = math.degrees(math.atan2(ay, az))
        pitch_deg = math.degrees(math.atan2(-ax, math.sqrt(ay * ay + az * az)))
        return {
            "ax_g": ax, "ay_g": ay, "az_g": az,
            "gx_dps": gx, "gy_dps": gy, "gz_dps": gz,
            "total_g": total_g, "roll_deg": roll_deg, "pitch_deg": pitch_deg,
        }


# --- SIM7600G-H GNSS reader (Step 2) ---------------------------------------
def _dm_to_decimal(raw: str, hemi: str) -> float:
    """Convert NMEA ddmm.mmmmmm / dddmm.mmmmmm + N/S/E/W to signed decimal degrees."""
    v = float(raw)
    deg = int(v // 100)
    minutes = v - deg * 100
    dd = deg + minutes / 60.0
    if hemi in ("S", "W"):
        dd = -dd
    return dd


def parse_cgnssinfo(line: str) -> dict:
    """Parse a single '+CGNSSINFO:' response line into a fix dict.

    Example fix line:
      +CGNSSINFO: 2,04,02,01,2300.187766,N,07232.321298,E,270926,090227.0,74.8,0.0,,2.4,2.1,1.0
      idx 0: mode (2/3 = fix, 0 = none)
          1..3: sats GPS/GLO/BDS
          4/5: lat ddmm.mmmmmm / hemi
          6/7: lon dddmm.mmmmmm / hemi
          8:   date DDMMYY UTC
          9:   time HHMMSS.S UTC
          10:  altitude (m)
          11:  speed (knots)
          12:  course (deg, may be blank)
          13/14/15: PDOP / HDOP / VDOP
    A blank fix line is '+CGNSSINFO: ,,,,,,,,,,,,,,' → no fix.
    """
    if ":" not in line:
        return {"gps_fix": False}
    _, data = line.split(":", 1)
    parts = [p.strip() for p in data.split(",")]
    # Need at least the lat/lon fields to consider it a fix
    if len(parts) < 8 or not parts[4] or not parts[6] or not parts[5] or not parts[7]:
        return {"gps_fix": False}
    try:
        lat = _dm_to_decimal(parts[4], parts[5])
        lon = _dm_to_decimal(parts[6], parts[7])
    except ValueError:
        return {"gps_fix": False}

    def _f(idx):
        if idx >= len(parts) or parts[idx] == "":
            return None
        try:
            return float(parts[idx])
        except ValueError:
            return None

    altitude    = _f(10)
    speed_knots = _f(11)
    heading     = _f(12)
    speed_kph   = speed_knots * 1.852 if speed_knots is not None else None
    return {
        "gps_fix": True,
        "latitude": lat,
        "longitude": lon,
        "speed_kph": speed_kph,
        "heading": heading,
        "altitude": altitude,
    }


class Sim7600Gnss:
    """Talks to the SIM7600G-H AT port (default /dev/ttyUSB2) and returns GNSS fixes."""

    def __init__(self, port: str, baud: int, enable_gnss: bool):
        self.port = port
        self.baud = baud
        self.lock = threading.Lock()
        self.ser = serial.Serial(port, baud, timeout=1)
        # Drain any boot noise
        try:
            self.ser.reset_input_buffer()
        except Exception:
            pass
        # Warm up + optionally power on the GNSS engine (idempotent, safe if already on)
        self._at("AT")
        if enable_gnss:
            self._at("AT+CGNSSPWR=1", wait=0.5)  # SIM7600 A/E/G

    def _at(self, cmd: str, wait: float = 0.3) -> str:
        with self.lock:
            self.ser.reset_input_buffer()
            self.ser.write((cmd + "\r\n").encode())
            time.sleep(wait)
            try:
                return self.ser.read(4096).decode(errors="ignore")
            except Exception:
                return ""

    def sample(self) -> dict:
        out = self._at("AT+CGNSSINFO", wait=0.4)
        for line in out.splitlines():
            line = line.strip()
            if line.startswith("+CGNSSINFO"):
                return parse_cgnssinfo(line)
        return {"gps_fix": False}


# --- HMAC (unchanged from Step 1) ------------------------------------------
def signed_post(backend: str, device_id: str, secret: str, path: str, payload: dict):
    body = json.dumps(payload, separators=(",", ":")).encode()
    ts = str(int(time.time()))
    canonical = f"POST\n{path}\n{ts}\n{body.decode()}"
    sig = hmac.new(secret.encode(), canonical.encode(), hashlib.sha256).hexdigest()
    headers = {
        "Content-Type": "application/json",
        "X-Device-Id":  device_id,
        "X-Timestamp":  ts,
        "X-Signature":  sig,
    }
    return requests.post(backend.rstrip("/") + path, data=body, headers=headers, timeout=8)


def require(env: str) -> str:
    v = os.environ.get(env, "").strip()
    if not v:
        sys.exit(f"Missing required env var: {env}")
    return v


def main():
    backend       = require("BACKEND_URL")
    device_id     = require("DEVICE_ID")
    device_secret = require("DEVICE_SECRET")
    publish_hz    = float(os.environ.get("PUBLISH_HZ", "1"))
    i2c_bus       = int(os.environ.get("I2C_BUS", "1"))
    mpu_addr      = int(os.environ.get("MPU_ADDR", "0x68"), 0)
    firmware      = os.environ.get("FIRMWARE", "step2-1.0.0")
    gnss_port     = os.environ.get("GNSS_PORT", "/dev/ttyUSB2")
    gnss_baud     = int(os.environ.get("GNSS_BAUD", "115200"))
    gnss_enable   = os.environ.get("GNSS_ENABLE_AT", "1") == "1"

    mpu = MPU6050(i2c_bus, mpu_addr)
    print(f"[step2] MPU6050 online on bus {i2c_bus} @0x{mpu_addr:02X}")

    try:
        gnss = Sim7600Gnss(gnss_port, gnss_baud, gnss_enable)
        print(f"[step2] SIM7600 GNSS opened on {gnss_port} @ {gnss_baud} baud")
    except Exception as e:
        gnss = None
        print(f"[step2] WARN: could not open GNSS ({e}) — sending gps_fix=false only.")

    print(f"[step2] Publishing to {backend}/api/pi/telemetry as {device_id} @ {publish_hz} Hz")

    stopped = {"v": False}
    signal.signal(signal.SIGTERM, lambda *_: stopped.update(v=True))
    signal.signal(signal.SIGINT,  lambda *_: stopped.update(v=True))

    period = 1.0 / publish_hz
    while not stopped["v"]:
        t0 = time.time()
        s = mpu.sample()

        fix = {"gps_fix": False, "latitude": None, "longitude": None,
               "speed_kph": None, "heading": None, "altitude": None}
        if gnss is not None:
            try:
                got = gnss.sample()
                # Merge into fix so absent keys stay None (do NOT invent values)
                fix.update({k: got.get(k) for k in fix.keys()})
                fix["gps_fix"] = bool(got.get("gps_fix"))
            except Exception as e:
                print(f"[step2] gnss read error: {e}")

        payload = {
            "pi_timestamp": datetime.now(timezone.utc).isoformat(),
            "trip_id": None,
            "gps_fix":   fix["gps_fix"],
            "latitude":  fix["latitude"],
            "longitude": fix["longitude"],
            "speed_kph": fix["speed_kph"],
            "heading":   fix["heading"],
            "lean_angle": s["roll_deg"],
            "pitch_angle": s["pitch_deg"],
            "roll_angle": s["roll_deg"],
            "g_force": s["total_g"],
            "risk_index": None,     # STEP 2: still no risk logic
            "battery": None,
            "network": None,
            "sim_status": None,
            "firmware": firmware,
        }
        try:
            r = signed_post(backend, device_id, device_secret, "/api/pi/telemetry", payload)
            if fix["gps_fix"]:
                spd = "None" if fix["speed_kph"] is None else f"{fix['speed_kph']:.2f}"
                hdg = "None" if fix["heading"]   is None else f"{fix['heading']:.1f}"
                alt = "None" if fix["altitude"]  is None else f"{fix['altitude']:.1f}"
                print(f"[step2] {r.status_code} gps=fix "
                      f"lat={fix['latitude']:.6f} lon={fix['longitude']:.6f} "
                      f"spd={spd}kph hdg={hdg}° alt={alt}m "
                      f"total_g={s['total_g']:.3f} "
                      f"roll={s['roll_deg']:+.1f}° pitch={s['pitch_deg']:+.1f}°")
            else:
                print(f"[step2] {r.status_code} gps=NO_FIX "
                      f"total_g={s['total_g']:.3f} "
                      f"roll={s['roll_deg']:+.1f}° pitch={s['pitch_deg']:+.1f}°")
            if r.status_code >= 400:
                print("  body:", r.text[:200])
        except Exception as e:
            print(f"[step2] backend unreachable: {e}")

        time.sleep(max(0.0, period - (time.time() - t0)))


if __name__ == "__main__":
    main()
