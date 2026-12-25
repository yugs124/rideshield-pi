# RideShield
### Shielding Every Ride with Intelligence

RideShield is a connected two-wheeler safety platform designed to help reduce the delay between a road incident and emergency assistance. It combines a Raspberry Pi-based device, motion sensing, GNSS/cellular communication, a FastAPI backend and a React Native / Expo companion application.

The core design goal is to detect potentially serious riding incidents and communicate useful information—especially the rider's location—to configured emergency contacts, including situations where the rider may not be able to operate a smartphone.

> **Project status:** This repository contains prototype software, a mobile application codebase, backend code, a riding-data CSV and an analysis workbook. Feature availability depends on the connected hardware, backend configuration and deployment. Proposed future capabilities are identified as such and should not be treated as validated production features.

---

## 1. Project highlights

- **Motion monitoring:** MPU6050 accelerometer and gyroscope data acquisition.
- **Location and connectivity:** SIM7600G-H cellular/GNSS HAT integration, with a separate GPS module in the hardware configuration where applicable.
- **Emergency workflow:** Device-side incident logic, rider cancellation workflow and emergency-contact notification paths.
- **Connected backend:** FastAPI endpoints for device pairing, telemetry, incidents, ride information and application services.
- **Companion application:** React Native / Expo app with Home, Live, Rides, Coach and Device areas, plus emergency contacts, medical profile, geofences and notifications screens.
- **Data analysis:** A recorded ride dataset and an Excel workbook for exploring sensor time-series and distributions.

## 2. System architecture

```text
 MPU6050 IMU                 GPS module (if fitted)
      |                              |
      +------------+-----------------+
                   |
             Raspberry Pi 4
                   |
        SIM7600G-H 4G HAT
        (cellular communication)
                   |
           HTTPS + HMAC signing
                   |
             FastAPI backend
                   |
       Database adapter / storage
                   |
        React Native / Expo app
                   |
       Rider dashboard and safety
       information / notifications
```

The Raspberry Pi communicates with the backend. The mobile application communicates with the backend; it does not directly connect to the Raspberry Pi. Server-side credentials and device secrets must not be placed in the mobile application.

### Main hardware

| Component | Role |
|---|---|
| Raspberry Pi 4 Model B (4GB) | Main prototype processing unit |
| MPU6050 IMU | Acceleration and angular-velocity sensing |
| Waveshare SIM7600G-H 4G HAT | Cellular connectivity and GNSS capability |
| Separate GPS module | Additional GNSS receiver, if used in the assembled configuration |
| Active buzzer | Local audible alert |
| Emergency SOS push button | Manual emergency trigger |
| Raspberry Pi CSI camera | Image capture / visual evidence, subject to software integration |
| Regulated power supply | Powers the Pi and connected peripherals |

**Hardware note:** The SIM7600G-H includes GNSS capability. If a separate GPS module is also installed, document its exact model and UART wiring in the as-built hardware guide. Do not connect or power modules based only on a conceptual diagram. Confirm the exact HAT revision, pinout, voltage requirements and current capacity before wiring. Use a suitable driver circuit for a buzzer if its current exceeds safe GPIO limits.

---

## 3. Repository structure

```text
rideshield-pi-main/
├── backend/
│   ├── server.py
│   ├── requirements.txt
│   ├── migrations/
│   │   └── 001_init.sql
│   └── tests/
├── frontend/
│   ├── app/
│   ├── assets/
│   ├── src/
│   │   ├── api/
│   │   ├── auth/
│   │   ├── components/
│   │   └── notifications/
│   ├── app.json
│   └── package.json
├── pi_client/
│   ├── rideshield_pi.py
│   ├── step1_telemetry.py
│   ├── requirements.txt
│   ├── step1.env.example
│   └── systemd/
├── Ride_2026-09-27_11-52-23.csv
├── Ride_Accident_Risk_Dashboard.xlsx
└── README.md
```

---

## 4. Software requirements

### Backend

- Python 3.10+ recommended
- MongoDB for the current default backend configuration
- FastAPI and Uvicorn (dependencies listed in `backend/requirements.txt`)

The backend code also contains a PostgreSQL/Supabase adapter path. Use it only after configuring the required database URL and applying the SQL migration. The default `DB_BACKEND` in the current code is `mongo`; do not assume that a deployed instance uses PostgreSQL.

### Mobile application

- Node.js LTS
- npm or Yarn
- Expo SDK version specified in `frontend/package.json`
- Android Studio / Android emulator or a compatible physical device for Android testing

### Raspberry Pi client

- Raspberry Pi OS
- Python 3
- I²C enabled for the MPU6050
- Connected and correctly configured SIM7600G-H HAT
- Required antennas and SIM/service plan for cellular/GNSS functions

---

## 5. Backend setup

From the repository root:

```bash
cd backend
python -m venv .venv
```

Activate the environment:

**Windows**
```powershell
.venv\Scripts\Activate.ps1
```

**Linux / Raspberry Pi**
```bash
source .venv/bin/activate
```

Install dependencies:

```bash
pip install -r requirements.txt
```

Create `backend/.env` locally. Do not commit this file:

```env
DB_BACKEND=mongo
MONGO_URL=mongodb://127.0.0.1:27017
DB_NAME=rideshield
EMERGENT_LLM_KEY=
ENABLE_SIMULATOR=false
SUPABASE_DATABASE_URL=
EXPO_ACCESS_TOKEN=
```

Set `MONGO_URL` and `DB_NAME` to the values for your own database. Keep API keys and tokens private. The optional variables should only be configured when the corresponding service is actually used.

Start the API from the `backend` directory:

```bash
uvicorn server:app --host 0.0.0.0 --port 8000
```

When running locally, the API base is typically:

```text
http://127.0.0.1:8000
```

FastAPI's interactive API documentation is normally available at:

```text
http://127.0.0.1:8000/docs
```

For a phone or Raspberry Pi on the same local network, replace `127.0.0.1` with the development computer's LAN IP address. Do not expose a development server publicly without appropriate security and deployment configuration.

---

## 6. Mobile application setup

Open a second terminal:

```bash
cd frontend
npm install
```

Create a local `frontend/.env` file containing the backend base URL:

```env
EXPO_PUBLIC_BACKEND_URL=http://YOUR_BACKEND_HOST:8000
```

Replace `YOUR_BACKEND_HOST` with the reachable backend hostname or LAN IP. The frontend API client appends `/api` to this base URL.

Start Expo:

```bash
npx expo start
```

Useful commands:

```bash
npm run android
npm run ios
npm run web
npm run lint
```

The iOS command requires an appropriate Apple development environment. Some native features may require a development build rather than Expo Go. Test the app against a backend configured for the same environment.

---

## 7. Raspberry Pi client setup

Connect the MPU6050 to the Pi's I²C bus according to the sensor board's verified pinout. Enable I²C:

```bash
sudo raspi-config
```

Install system and Python requirements:

```bash
sudo apt update
sudo apt install -y python3-pip python3-venv i2c-tools
cd pi_client
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Check that the sensor is visible on the I²C bus:

```bash
i2cdetect -y 1
```

The MPU6050 commonly appears at address `0x68`, depending on the AD0 pin state and wiring.

Create a protected configuration file based on the example:

```bash
sudo mkdir -p /etc/rideshield
sudo cp step1.env.example /etc/rideshield/step1.env
sudo chmod 600 /etc/rideshield/step1.env
```

Edit the file and set the backend URL and device credentials generated by the device-pairing workflow. Do not use the example placeholders as real credentials.

The Pi client supports device pairing using the command documented in `pi_client/README.md`:

```bash
python rideshield_pi.py pair --code YOUR_PAIRING_CODE --backend https://YOUR_BACKEND_HOST
```

After pairing, follow the instructions in `pi_client/README.md` and the service file to configure the runtime. Verify the correct serial port for the SIM7600G-H on the actual Pi and HAT revision before enabling GNSS or modem operations.

**Important:** Do not run test SMS or call commands against real contacts without their permission. Use a controlled test number and clearly identify test messages.

---

## 8. Data and analysis files

The repository includes:

- `Ride_2026-09-27_11-52-23.csv` — a recorded riding dataset containing sensor/time-series fields such as acceleration, gyroscope readings, total G-force, roll and pitch.
- `Ride_Accident_Risk_Dashboard.xlsx` — a workbook for reviewing the recorded data through dashboard, time-series, distribution, raw-data and methodology/notes sheets.

The dataset is included as development and analysis material. It should not be interpreted as a labelled crash dataset unless crash/no-crash labels and event ground truth have been established. Do not infer detection accuracy from plots or unlabelled sensor readings alone.

Before sharing datasets publicly, check that they do not contain personal identifiers, precise home/work locations, phone numbers or other sensitive information. Remove or anonymise such fields where necessary.

---

## 9. Application areas

The platform is intended to support:

- Automatic accident/fall alerting for two-wheeler riders.
- Location-aware emergency notifications to trusted contacts.
- Manual SOS use cases, subject to hardware and software validation.
- Ride history and safety monitoring through the companion application.
- Future fleet-safety and incident-record workflows.
- Potential assistance in organising incident information for insurance claims.

RideShield does not approve insurance claims, determine claim eligibility or replace an insurer's documentation requirements.

### Proposed future enhancement: AI emergency assistant

An AI-assisted voice interaction is a proposed next-stage enhancement. It could help gather a small amount of essential information from a rider and communicate incident context to emergency contacts. It must not replace emergency services, diagnose injuries or delay a direct emergency alert. The core alert workflow should retain a fallback when AI services or internet connectivity are unavailable.

---

## 10. Testing and validation

Backend test files are provided under `backend/tests/`. From the backend directory, install dependencies and run:

```bash
pytest -q
```

Hardware validation should be performed in controlled conditions and documented separately. Recommended test categories include:

1. IMU sensor readout and stability.
2. GNSS fix acquisition and location validity.
3. Cellular network registration and SMS/call behaviour.
4. Telemetry delivery and backend persistence.
5. Incident trigger and cancellation behaviour.
6. SOS button operation.
7. Buzzer alert operation.
8. Camera capture and file handling, if enabled in the software.
9. Power stability and runtime under simultaneous peripheral load.
10. End-to-end notification delivery to consented test contacts.

Record test conditions, expected results, observed results and failures. Do not publish performance or accuracy claims without a repeatable evaluation method and supporting results.

---

## 11. Security and privacy

- Never commit `.env` files, database credentials, API keys, device secrets, pairing codes or access tokens.
- Use the provided environment example as a template and replace all placeholders locally.
- Restrict access to device credentials and protect files containing them.
- Use HTTPS for remote backend communication.
- Share location and ride data only with appropriate user consent and authorised contacts.
- Remove private location and personal information from public sample datasets.
- Rotate any credential that is accidentally exposed.

---

## 12. Known limitations and development status

RideShield is a prototype and development project. Actual capabilities depend on the hardware build, firmware, backend configuration and mobile app integration.

The following points should be verified on the exact submission build before being described as fully operational:

- Exact wiring and pin mapping for the separate GPS module and SIM7600G-H HAT.
- Camera capture integration and incident-image upload workflow.
- End-to-end SOS button operation.
- End-to-end incident detection performance and false-alert rate.
- Real SMS and voice-call delivery in the target network environment.
- AI emergency assistant integration.
- Production-grade security, battery endurance and enclosure/environmental testing.

The system is not a certified vehicle safety device or a substitute for emergency services.

---

## 13. Contribution and evaluation

This repository is provided to support technical review of the RideShield prototype. Evaluators can inspect the hardware client, backend, mobile application, data files and test code to understand the implementation and development approach.

For questions or evaluation feedback, refer to the project submission contact details supplied separately with the hackathon application.

---

**RideShield — Shielding Every Ride with Intelligence.**
