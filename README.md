# RideShield

Motorcycle safety app: Raspberry Pi -> FastAPI backend -> MongoDB -> Expo mobile app.

- `backend/`  FastAPI server (`server.py`), requirements, tests
- `frontend/` Expo / React Native app
- `pi_client/` Raspberry Pi telemetry client (MPU6050 + SIM7600G-H GNSS), see `pi_client/README.md`

Secret files (`.env`) are not included. Create `backend/.env` (MONGO_URL, DB_NAME, EMERGENT_LLM_KEY, ...) and `frontend/.env` (EXPO_PUBLIC_BACKEND_URL) yourself.
