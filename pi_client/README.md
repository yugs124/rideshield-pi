# RideShield Pi client

Runs on a Raspberry Pi 5 wired to an MPU6050 (I2C) and a Waveshare SIM7600G-H HAT (USB / UART).

## Install
```bash
sudo raspi-config nonint do_i2c 0        # enable I2C
sudo apt install -y python3-pip
pip install -r requirements.txt
sudo mkdir -p /var/lib/rideshield /var/log/rideshield
```

## Pair with your account
1. Open the RideShield mobile app → Settings → **Pair new device** → copy the 8-char code.
2. On the Pi:
   ```bash
   python rideshield_pi.py pair --code ABCDEF12 --backend https://your-backend.example
   ```
   This writes `/var/lib/rideshield/device.json` (chmod 600) with `device_id` + `device_secret`.

## Run as a service
```bash
sudo cp systemd/rideshield.service /etc/systemd/system/
sudo systemctl enable --now rideshield
journalctl -u rideshield -f
```

## What the Pi does
| Rate         | Action                                                                          |
|--------------|---------------------------------------------------------------------------------|
| 50 Hz        | Sample MPU6050; append to local CSV (`/var/log/rideshield/telemetry.csv`)       |
| 2 Hz         | POST `/api/pi/telemetry` (HMAC signed)                                          |
| on impact    | **Immediately** SMS + call priority contact via SIM7600G-H, then POST incident  |
| every 3 s    | Poll `GET /api/pi/commands` for `TEST_SMS` / `TEST_CALL` / `UPDATE_THRESHOLDS`  |

The Pi **never** talks to the mobile app; every message goes through FastAPI.
