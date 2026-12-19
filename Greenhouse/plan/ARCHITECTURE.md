# Architecture v1

How the code is split into Modules, where the Seams are, and how each part is tested. Wire formats are in [CONTRACT.md](CONTRACT.md); terms in [GLOSSARY.md](GLOSSARY.md). Vocabulary (Module, Interface, Seam, Adapter, Depth) follows the `codebase-design` skill.

Rule of thumb used throughout: **decisions are pure functions; side effects sit behind a Seam with two Adapters (real and fake)**. A Seam with only one Adapter is not created.

## Repository layout

```
New/
  BE/              Node.js + TypeScript: ingest, commands, automation, auth, HTTP + WebSocket
    broker/        Mosquitto (Docker): TLS config, accounts, ACL, certificate script, security tests
    scripts/       p0-serial-bridge: temporary stand-in for the firmware until P6 (real readings from the ESP32 diagnostic firmware over USB, published as the Node; drives nothing)
  DB/              SQL migrations, backup/restore scripts; the SQLite file lives in DB/data/ (not committed)
  FE_web/          React + Vite + TypeScript, Vietnamese UI for computer and phone browsers, 3D greenhouse
  FE_android/      Android app, built only after the web is done and only when asked
  contract/        shared TypeScript: zod schemas + types for every MQTT/REST/WS message, and golden JSON fixtures
  simulator/       a fake Node speaking MQTT exactly like the ESP32 under its own id `sim-01`, with fault injection (P4, deferred: not created yet)
  firmware/esp32/  PlatformIO, Arduino framework (P6, not written yet)
  firmware/esp32-diag/  throwaway diagnostic firmware for P0 hardware tests
  firmware/uno/backup/  read-only backup of the shared Uno (never reflashed, decided in P0)
  Plan/            plan, contract, glossary, constraints, ADRs, P0 log, open-issues list, research
```

npm workspaces tie `contract`, `BE`, `FE_web` (and `simulator` once it exists) together so all of them import the same schemas.

## Server Modules (`BE/`)

| Module | Interface (what callers use) | Behind it | Depth |
|---|---|---|---|
| **quality** (pure) | `assess(history, raw) → { quality, reason, filtered, nextHistory }` per metric | range check, Hampel + floor + level-shift confirmation, 5-sample mean, calibration | Deep: the whole of CONTRACT §6 in one call; tested with the study data in `research/filter-study` |
| **ingest** | `handle(topic, payload, receivedAt)` | shape check, duplicate check, `quality.assess`, storing Readings / events / acks, rejected-message log, telling **commands** about acks and **live** about changes | Deep |
| **commands** | `submit(input, actor) → CommandRecord`, `onAck(ack)`, `expireDue(now)` | idempotency on `cmdId`, role check, Node-online check, outcome state machine (PENDING → CONFIRMED/REJECTED/DUPLICATE/EXPIRED → LATE_*), publish | Deep |
| **automation** (pure core) | `decide(snapshot, now) → Decision[]` | Modes, Auto Hold-off, Threshold Rules with Hysteresis Band, Schedule Rules with Bursts and window merging, priority ladder, stale/quality gating, "on" spacing, Lease renewal, no-effect check, missed windows | Deepest Module; no I/O at all, so every scenario is a table-driven test |
| **automation runner** | starts/stops | builds the snapshot on each Reading and every second, sends Decisions to `commands.submit` as `RULE`/`SCHEDULE`, writes the Decision Log when a decision changes | Thin on purpose |
| **auth** | `login`, `logout`, `sessionFor(cookie)`, `can(actor, capability)` | scrypt hashes, session cookies, 5-tries lockout, audit log incl. denials, last-admin guard | Deep |
| **store** | repository functions per table | SQLite (WAL) via the `node:sqlite` built into Node 24 (no native package, so install scripts stay blocked), migrations | Tests use the same Adapter on `:memory:`, so no Seam |
| **http** | routes, `/api/live` WebSocket | zod validation at the boundary, error shape, maps to the Modules above | Thin Adapter |

### Seams on the server (each has two Adapters)

| Seam | Real Adapter | Fake Adapter (tests) | Why it is real |
|---|---|---|---|
| **Broker** `publish(topic, msg)`, `onMessage(cb)` | `mqtt.js` over TLS 8883 | in-memory bus | Lets `commands` + `ingest` be tested end to end without Mosquitto |
| **Clock** `now()`, `every(ms, fn)` | system time, Vietnam timezone for schedules | manual clock that tests advance | 5 s expiry, 10 min hold-off, 03:15 schedules must be tested in milliseconds |

## Web Modules (`FE_web/`)

| Module | Interface | Behind it |
|---|---|---|
| **api** | `api<T>(path, method, body)` | fetch, cookie, error shape; `text.ts` turns every code into Vietnamese |
| **live** | `useLive()`, `useNow()`, `useIsStale()` | WebSocket, reconnect, polling as a fallback, server clock offset, judging Stale even when the server is gone |
| **commands** | `useCommand()(command)` | creates `cmdId` once per click, follows the record over the live channel and, if that message is missed, asks `GET /api/commands/:cmdId` (every 0.7 s, at most 12 times), raises a Toast for every outcome change of the person's own Command (CONTRACT §3). At most 4 Toasts show; the oldest one without a button goes first |
| **GreenhouseModel** | `<GreenhouseModel state={confirmedState} />` | Three.js scene: orbit and zoom, light brightness, pump water, readings, Status LEDs, faded when Stale. Only ever fed **confirmed** state |
| pages | Tổng quan · Điều khiển · Luật tự động · Lịch hẹn giờ · Lịch sử · Nhật ký · Quản trị | composition only |

## Firmware Modules (`firmware/esp32/`)

| Module | Interface | Behind it | Tested where |
|---|---|---|---|
| **Safety** (pure C++) | `apply(cmd, now) → Ack`, `tick(now, sensorValid, brokerUp) → Outputs` | Pump State machine, Run Limit, Cooldown, kick-start, minimum power, Leases, Failsafe, duplicate `cmdId` ring | On the Mac: PlatformIO `native` env, no board needed |
| **Protocol** (pure) | `parseCommand(json) → Command \| Error`, `writeTelemetry(...)` | ArduinoJson, CONTRACT §2 | `native`, against `contract/fixtures` |
| **Outputs** | `write(Outputs)` | LEDC PWM on the motor driver and light port | Seam: real pins / fake recorder (two Adapters) |
| **SensorLink** | `read() → { t, h, rainAdc, error }` | I2C to Uno 0x08: 6 bytes, big-endian int16 each (t×10, h×10, rain ADC 0–1023; P0 2026-12-19), 0x7FFF, timeout | On the board |
| **Link** | `loop()`, `publish(...)`, `onCommand(cb)` | Wi-Fi, MQTT TLS with CA check, Last Will, ring buffer + replay | On the board + simulator scenarios |
| **Feedback** | `notify(event)` | non-blocking Chimes, Status LEDs, Board Display pages | On the board |

`main.cpp` only wires these together. Safety never calls hardware; it returns what the outputs should be.

## Keeping both sides of the contract in sync

`contract/fixtures/*.json` holds one example of every message (valid and deliberately invalid). The TypeScript side validates them with the zod schemas; the firmware `native` tests parse the same files with `Protocol`. Change a message and both test suites fail until both sides agree.

## Test layers

1. **Pure**: `quality`, `automation.decide`, firmware `Safety` and `Protocol`. Fast, many cases, no I/O.
2. **Server with fakes**: real `store` on `:memory:`, fake Broker and Clock. Covers command lifecycle, idempotency, late acks, persistence, roles.
3. **System with the simulator**: real Mosquitto with TLS + ACL, server, simulator Node with fault injection (drop, duplicate, delay, out-of-range, spike, disconnect).
4. **On the real greenhouse** (P7): the lab test cases.
