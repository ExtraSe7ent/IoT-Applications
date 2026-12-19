# Greenhouse Contract v1

The single source of truth for what the Node, the server and the web app say to each other. Firmware, server and UI are built to this file; terms are defined in [`GLOSSARY.md`](GLOSSARY.md). Decisions behind it: [ADR 0001](adr/0001-rules-on-server-safety-on-node.md), [ADR 0002](adr/0002-raw-readings-are-never-altered.md).

Status: **v1**, checked against the board on 2026-12-18 (P0, see `p0-hardware-log.md`), cross-checked again on 2026-12-19. Values still marked *(tune in P0)* are starting points that need more board time.

## 0. Conventions

- JSON everywhere, `camelCase` keys, `UPPER_SNAKE` enum values.
- Times on the wire between server and web: ISO-8601 UTC strings. The web shows them in Vietnam time (UTC+7).
- The Node never sends wall-clock times for data. Each message carries `ageMs` (how long before sending it was measured); the server stores `measuredAt = receivedAt − ageMs` and keeps `receivedAt` too (lecture 3: "giữ riêng thời điểm đo").
- Temperature in °C, humidity in %RH, Power in % (integer 0–100, step 1).
- Fields are only ever **added**, never renamed, retyped or removed. Consumers ignore fields they do not know. Every MQTT payload carries `"v": 1`.
- A value that does not exist is `null`, never `0`.

## 1. Identifiers

| Thing | Values |
|---|---|
| Node id | `farmhouse-01` (the real board), `sim-01` (the simulator). The server serves one Node, set in its configuration; Readings from an id starting with `sim-` are stored with `isSimulated = true` |
| Actuator ids | `pump` (motor 1: GPIO5/GPIO17, confirmed in P0), `ceilingLight` (port J13: GPIO12, confirmed in P0 on 2026-12-19) |
| Command sources | `MANUAL` (a person), `RULE` (a Threshold Rule), `SCHEDULE` (a Schedule Rule) |
| Pump States | `STOPPED`, `RUNNING`, `FAULT` |
| Roles | `VIEWER`, `OPERATOR`, `ADMIN` |
| Quality | `GOOD`, `SUSPECT`, `MISSING` |

Node-owned outputs (Status LEDs, Buzzer, Board Display) are **not** Actuators: nobody switches them directly. They follow Node state and settings.

## 2. MQTT

Broker: Mosquitto, **TLS only on port 8883**, server certificate signed by our own CA, clients verify the CA and the host name. No anonymous access.
Base topic `T = greenhouse/<node id>`, e.g. `greenhouse/farmhouse-01`.

| Topic | Publisher | QoS | Retained | Purpose |
|---|---|---|---|---|
| `T/status` | Node (and its Last Will) | 1 | yes | Online / offline |
| `T/telemetry` | Node | 1 | no | Readings and Actuator state, every report period; also replays |
| `T/event` | Node | 1 | no | Things that happened on the Node |
| `T/cmd` | Server only | 1 | **no** | Commands |
| `T/ack` | Node | 1 | no | One answer per Command |

Accounts and ACL:

| Account | May publish | May subscribe |
|---|---|---|
| `node-farmhouse-01` | `T/status`, `T/telemetry`, `T/event`, `T/ack` | `T/cmd` |
| `node-sim-01` *(added to the broker together with the simulator, P4)* | the same four topics under `greenhouse/sim-01` | `greenhouse/sim-01/cmd` |
| `server` | `greenhouse/+/cmd` | `greenhouse/#` |
| `monitor` (read-only, for tests and debugging) | nothing | `greenhouse/#` |

The Node connects with **clean session**, so the broker never delivers Commands queued while it was away (lab TH06: "không thực thi lệnh cũ sau khi nối lại").

### 2.1 `status`

```json
{ "v": 1, "state": "ONLINE", "bootId": "a1b2c3d4", "firmware": "1.0.0", "ip": "172.20.10.4" }
```
Last Will: `{ "v": 1, "state": "OFFLINE" }`. Before a deliberate disconnect the Node publishes the offline payload itself.

### 2.2 `telemetry`

```json
{
  "v": 1,
  "bootId": "a1b2c3d4",
  "seq": 1042,
  "ageMs": 120,
  "uptimeMs": 5200123,
  "reportPeriodS": 5,
  "rssi": -61,
  "sensor": { "temperature": 27.5, "humidity": 61.0, "error": null, "sampleAgeMs": 800, "rain": null },
  "actuators": {
    "pump": {
      "power": 60, "isOn": true, "source": "MANUAL",
      "state": "RUNNING", "runRemainingMs": 9400, "cooldownRemainingMs": 0,
      "leaseRemainingMs": null, "faultReason": null
    },
    "ceilingLight": { "power": 0, "isOn": false, "source": null, "leaseRemainingMs": null }
  },
  "settings": { "runLimitS": 15, "cooldownS": 10, "pumpMinPower": 60, "chimesEnabled": true },
  "buffer": { "pending": 0, "dropped": 0 },
  "diag": { "maxLoopMs": 12, "freeHeap": 152340 },
  "alerts": []
}
```

- `(bootId, seq)` names a Reading uniquely. `bootId` is random per boot; `seq` starts at 1 and counts every Reading (one per report period), including those buffered during an outage. The Node asks the Uno for a new sample every 2.5 s whatever the report period is, so its own safety checks never wait for the next report.
- `sensor.error`: `null`, `I2C_TIMEOUT` (Uno did not answer), `SENSOR_ERROR` (Uno reported a failed DHT11 read), `OUT_OF_RANGE` (outside the DHT11 datasheet range, see §6). With `I2C_TIMEOUT` and `SENSOR_ERROR`, `temperature` and `humidity` are `null`; with `OUT_OF_RANGE` the Node still sends the values as read, because Raw Values are always kept ([ADR 0002](adr/0002-raw-readings-are-never-altered.md)). Any non-`null` error makes the Reading invalid for Pump safety. The Uno answers `0x7FFF` (32767) in a field while it has no reading yet (seen in P0 right after it restarts); the Node maps that to `SENSOR_ERROR`, never to a value.
- `sensor.rain`: `{ "wetPercent": 0–100 }`, or `null` when there is no rain reading. The rain sensor is on the Uno (A2); the Uno forwards its 10-bit ADC value in I2C bytes 5–6 (big-endian, confirmed in P0 on 2026-12-19: wet 153–208, dry 1018–1023). The firmware sends `wetPercent = round((1023 − adc) × 100 / 1023)`, the same scale as the Uno's own `WET:` line. The web shows a rain tile only when it is not `null`, as "Khô" or "Ướt" (≥ 50 % is "Ướt"; the measured gap is 0–1 % dry against 80–85 % wet). Rules never use rain.
- `actuators` always lists every Actuator id. `source` is who switched it on last (`null` when off).
- `diag.maxLoopMs`: the longest single pass of the control loop since the previous telemetry message; `diag.freeHeap`: free heap bytes now (CONSTRAINTS: ≤ 50 ms, ≥ 40 000).
- `alerts`: active Node-side codes: `SENSOR_FAULT`, `PUMP_FAULT`. The server adds its own: `NODE_OFFLINE`, `DATA_STALE`, `RULE_NO_EFFECT` (§3).

**Replay (store and forward).** While the broker is unreachable the Node keeps one Reading per period in a RAM ring buffer of 120 entries *(tune in P0)*; when full it drops the **oldest** and counts it in `buffer.dropped`. After reconnecting it sends them oldest first, at most 10 per loop, on `T/telemetry`, and all of them before the next live Reading, so the server filters them in the order they were measured:

```json
{ "v": 1, "bootId": "a1b2c3d4", "seq": 4, "ageMs": 40000, "replay": true,
  "sensor": { "temperature": 28.0, "humidity": 60.0, "error": null } }
```
A replay has no `actuators`, `settings` or `alerts` and is never shown as the live Reading and never makes a Rule act.

### 2.3 `cmd`

Every Command has a `cmdId` (UUID, one per intent, chosen by the web app for manual Commands and by the server for Rule Commands), a `type`, and `expiresAt` (epoch ms, issue time + 10 s). If the Node's clock is synced (NTP) and the time is past `expiresAt`, it rejects with `EXPIRED`.

```json
{ "v": 1, "cmdId": "6f1c…", "type": "SET_ACTUATOR", "actuator": "pump", "power": 60, "source": "MANUAL", "expiresAt": 1766050000000 }
{ "v": 1, "cmdId": "…", "type": "SET_ACTUATOR", "actuator": "ceilingLight", "power": 80, "source": "SCHEDULE", "leaseS": 90, "expiresAt": … }
{ "v": 1, "cmdId": "…", "type": "STOP_ALL", "source": "MANUAL", "expiresAt": … }
{ "v": 1, "cmdId": "…", "type": "SET_CONFIG", "runLimitS": 15, "cooldownS": 10, "pumpMinPower": 60, "chimesEnabled": true, "reportPeriodS": 5, "expiresAt": … }
{ "v": 1, "cmdId": "…", "type": "LOCATE", "expiresAt": … }
```

- `SET_ACTUATOR.power` 0–100; `0` means off. For the Pump the only valid values are `0` and `pumpMinPower`–100 (default 60, measured on the real board on 2026-12-18). The web never offers 1 to `pumpMinPower − 1`; the server rejects them with `422 VALIDATION_ERROR`, and the Node, as a last guard, raises any such value to `pumpMinPower`. Starting the Pump always begins with a 300 ms kick at 100 %.
- `source` `RULE` or `SCHEDULE` with `power > 0` **requires** `leaseS` (30–300). If no renewal (a repeat of the same Command with a new `cmdId`) arrives before the Lease ends, the Node switches the Actuator off and emits `LEASE_EXPIRED`. A renewal never restarts the Pump's Run Limit clock.
- A new `power` for an Actuator that is already on only changes its Power; the Pump's Run Limit clock keeps running.
- `STOP_ALL` switches every Actuator off; it is accepted in every state.
- `SET_CONFIG`: any subset of the fields. Ranges: `runLimitS` 5–30, `cooldownS` 5–120, `pumpMinPower` 0–100, `reportPeriodS` one of 5, 10, 30, 60 (the Uno refreshes its sample only about every 2.4 s; a faster report would send one sample twice, and a repeated spike would pass the two-sample confirmation of §6). Saved to flash, survives reboot.
- `LOCATE` plays a short tune so people can find the board.

### 2.4 `ack`

```json
{ "v": 1, "cmdId": "6f1c…", "status": "APPLIED", "reason": null, "details": null, "actuators": { "…": "same shape as telemetry" } }
```

`status`: `APPLIED`, `REJECTED`, `DUPLICATE`. The ack is sent **after** the outputs are written.

| `reason` (when `REJECTED`) | Meaning |
|---|---|
| `COOLDOWN` | Pump is resting; `details.remainingMs` says how long |
| `FAULT` | Pump is in FAULT |
| `SENSOR_INVALID` | Pump start refused, from any source including manual, because the latest Reading is not valid |
| `LEASE_REQUIRED` | Automatic "on" without `leaseS` |
| `EXPIRED` | Arrived after `expiresAt` |
| `INVALID_VALUE` | A field is out of range |
| `UNKNOWN_ACTUATOR`, `UNKNOWN_COMMAND`, `MALFORMED` | As named |
| `READ_ONLY_BRIDGE` | Only from the P0 serial bridge (`BE/scripts/p0-serial-bridge.ts`), a stand-in that publishes real readings before the product firmware exists and drives nothing. It sends `rssi: 0` and zeros in `diag`, which it cannot measure |

The Node remembers the last 32 `cmdId`s; a repeat gets `DUPLICATE` and changes nothing (it does not restart any timer).

### 2.5 `event`

```json
{ "v": 1, "bootId": "a1b2c3d4", "level": "WARN", "code": "PUMP_RUN_LIMIT", "message": "pump stopped after 15 s", "actuator": "pump", "ageMs": 0 }
```
`level`: `INFO`, `WARN`, `ERROR`. Codes: `BOOT`, `WIFI_CONNECTED`, `BROKER_CONNECTED`, `BROKER_LOST`, `FAILSAFE_ENTERED`, `FAILSAFE_CLEARED`, `ACTUATOR_CHANGED`, `PUMP_RUN_LIMIT`, `PUMP_FAULT`, `PUMP_FAULT_CLEARED`, `LEASE_EXPIRED`, `SENSOR_FAULT`, `SENSOR_RECOVERED`, `SETTINGS_CHANGED`, `REPLAY_STARTED`, `REPLAY_DONE`.
An event that changes an Actuator also carries `actuators` (same shape as telemetry), so the web does not wait for the next report to show it. Events raised while the broker is unreachable are kept (the last 20) and sent after the replays, with their `ageMs`.

### 2.6 What the Node promises

- **Boot:** every Actuator off as the first statement, then restore saved settings. Before that statement runs (reset and ROM bootloader, a fraction of a second) the Pump can blip: GPIO5 is a strapping pin pulled high by the chip, which firmware cannot prevent (P0).
- **Pump State:** `STOPPED → RUNNING` on an accepted start; `RUNNING → STOPPED` on off, Run Limit or Lease end, then Cooldown; `RUNNING → FAULT` when the Reading becomes invalid while running; `FAULT → STOPPED` 3 s after the cause clears, then Cooldown. FAULT and time-outs always win over any Command.
- **Failsafe:** 30 s without the broker: Actuators switched on by `RULE`/`SCHEDULE` go off (their Leases also end); a manual Pump run still ends at its Run Limit; a Ceiling Light switched on by hand stays on.
- **Status LEDs:** green steady = broker connected and no alert; green blinking = not connected; red = any alert or Pump FAULT.
- **Chimes** (only when `chimesEnabled`): on → two rising notes; off → two falling; rejected → two low; alert → three short beeps, repeated three times; boot → short tune; `LOCATE` → tune for 5 s. Never blocks the control loop.
- **Board Display:** pages rotate every 4 s (Reading and time · Actuators · connection and next schedule); an event takes over for 5 s (`Bom: BAT (Lich)`); an alert stays until it clears.

## 3. Server rules for Commands and Modes

- **Feedback:** every outcome change is pushed to the web app. For a person's own Command it shows a Toast at each step: sending → done / rejected with the reason in Vietnamese / not confirmed after 5 s. Commands from Rules appear in the Decision Log; a Toast is shown only when one is rejected, once per reason until the reason changes. Lease renewals never raise a Toast.
- **Command Outcome:** `PENDING` → `CONFIRMED` | `REJECTED` | `DUPLICATE`; `PENDING` → `EXPIRED` after **5 s** without an ack; a late ack turns `EXPIRED` into `LATE_CONFIRMED` or `LATE_REJECTED`. `EXPIRED` means "effect unknown", never "failed" (the Node may still carry the Command out until its `expiresAt`, 10 s after it was issued). Nothing is ever re-sent automatically.
- Commands are only published while the Node is `ONLINE` and the server itself is connected to the broker; otherwise the API answers `409 NODE_OFFLINE` and nothing reaches the broker.
- **Modes** live on the server, per Actuator: `AUTO` or `MANUAL`.
  - A manual `power > 0` sets the Actuator to `MANUAL` once the Node has applied it; a rejected Command leaves the Mode as it was. While a manual Command is `PENDING`, Rules wait.
  - A manual `power = 0`, `STOP_ALL` (for every Actuator), or a manually started Actuator going off on its own (Run Limit, FAULT, Node restart) starts an **Auto Hold-off** (default 10 min, admin setting). The Mode is `MANUAL` during it; when it ends the Actuator is `AUTO` again. "Back to auto now" ends the hold-off at once.
- **Arbitration** for an `AUTO` Actuator, highest first: Node safety › Threshold Rule outside its Hysteresis Band › Schedule Rule › off. Inside its band a Threshold Rule keeps what it was doing: if it is on it stays on until `offAt`; if it is off it has no opinion and the Schedule Rule decides. After a server restart it starts as off.
- **Which Readings count:** Threshold Rules use the Calibrated Value (the number people see on the web) of the newest `GOOD` Reading; `SUSPECT` and `MISSING` ones are skipped. When that Reading is Stale (older than 30 s or 3 report periods, whichever is longer) the Rule turns off and has no opinion. Schedule Rules need no Reading, but the Node still refuses to start the Pump without a valid one.
- Rules are evaluated on every new Reading and every second (so Bursts end on time); two "on" Commands for the same Actuator from Rules are at least 10 s apart, while an "off" is never delayed. An automatic "on" for the Ceiling Light is renewed every 30 s with `leaseS: 90`.
- **Bursts:** for the Pump the server sends "on", then "off" after `burstS`, waits `restS`, and decides again. A Burst is never renewed; if the server dies during one, the Run Limit stops the Pump.
- **No-effect check** (Pump Threshold Rules on `HUMIDITY` with `onWhen: "BELOW"`): if 3 Bursts in a row leave the Calibrated Value less than 2 %RH above where it was before the first one, the server pauses the Rule (`pausedReason: "NO_EFFECT"`), raises the Alert `RULE_NO_EFFECT` and shows a Toast with "Bật lại luật". It judges when the rest after the third Burst ends; the count starts again when humidity has risen by 2 %RH, when the Rule turns off, or when it is edited or resumed. A paused Rule has `isEnabled: false`; `PATCH /api/rules/:id` with `isEnabled: true` resumes it and clears `pausedReason`. Admin can switch the check off (`noEffectCheckEnabled`, default `true`), because the real Pump only circulates water and never raises humidity.
- **Decision Log:** an entry is written only when the decision changes. `outcome`: `ON`, `OFF`, `KEEP`, `WAIT`, `BLOCKED` (the Node refused), `PAUSED`, `MISSED`. Decision reasons: `BELOW_ON_LIMIT`, `ABOVE_ON_LIMIT`, `IN_BAND_KEEPS_ON`, `IN_BAND_STAYS_OFF`, `REACHED_OFF_LIMIT`, `SCHEDULE_ACTIVE`, `NOTHING_ACTIVE`, `BURST_END`, `DATA_STALE`, `NODE_OFFLINE`, `MANUAL_MODE`, `NO_EFFECT`, `SERVER_WAS_OFF`, or the Node's own reason from §2.4 when it refused.
- **Missed schedules:** Rules run only while the server runs. When it starts inside a window, the rest of that window runs; a window that has fully passed is never made up, only written to the Decision Log as missed.

## 4. REST API (server ↔ web app)

Same origin, HTTPS with a certificate from our own CA. A phone or computer without that CA shows a browser warning; installing `ca.crt` removes it. Session in an `HttpOnly; Secure; SameSite=Strict` cookie; state-changing requests must also carry a matching `Origin` header.
Errors always:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "…", "details": {} } }
```
400 malformed · 401 not logged in · 403 role too low · 404 not found · 409 conflict · 422 failed validation · 429 too many login attempts · 500 never with internals.
Lists: `?page=1&pageSize=50` → `{ "data": [...], "pagination": { "page", "pageSize", "totalItems", "totalPages" } }`.

| Method + path | Role | Purpose |
|---|---|---|
| `POST /api/sessions` | public | `{username, password}` → cookie. 5 failures for one username from one address, or 30 from one address → locked 60 s (429) |
| `DELETE /api/sessions/current` | any | Log out |
| `GET /api/me` | any | `{username, role}` |
| `GET /api/state` | viewer | Node status, latest Reading with Quality and Stale flag, Actuators, Modes and hold-offs, active Alerts, pending Commands, server time, `isBrokerConnected` |
| `POST /api/commands` | operator (`SET_CONFIG` except `chimesEnabled`: admin) | Body: a §2.3 Command with `cmdId` but without `v`, `source`, `leaseS` and `expiresAt`; the server fills those in, always as `MANUAL`, so nobody can pass a Command off as a Rule's. → `202 {cmdId, outcome: "PENDING"}`. Same `cmdId` + same body → the existing record; different body → `422 IDEMPOTENCY_KEY_REUSED` (unique constraint on `cmdId`) |
| `GET /api/commands`, `GET /api/commands/:cmdId` | viewer | Command records with outcome, source, who, timestamps, ack. Lease renewals are stored but left out of the list |
| `PUT /api/actuators/:id/mode` | operator | `{mode: "AUTO"}` = back to auto now |
| `GET /api/readings` | viewer | `?from&to&resolution=RAW\|MINUTE`; each point has raw, filtered, calibrated, quality, reason, `measuredAt`, `receivedAt`, `isSimulated`. → `{ "data": [...] }`. At most 1 day of `RAW` or 31 days of `MINUTE`, otherwise `422 RANGE_TOO_LARGE` |
| `GET /api/readings/export` | viewer | `?from&to` (at most 366 days) → CSV with every stored Reading |
| `GET/POST /api/rules`, `PATCH/DELETE /api/rules/:id` | viewer reads, operator writes | Threshold Rules |
| `GET/POST /api/schedules`, `PATCH/DELETE /api/schedules/:id` | viewer reads, operator writes | Schedule Rules |
| `GET /api/decisions` | viewer | Decision Log |
| `GET /api/events` | viewer | Node events, `?level=` |
| `GET /api/rejected-messages` | admin | Messages that broke the contract, with reason |
| `GET /api/settings`, `PATCH /api/settings` | viewer reads, admin writes | Server settings: hold-off minutes, stale seconds, Calibration Offsets, `noEffectCheckEnabled` |
| `GET/POST /api/users`, `PATCH/DELETE /api/users/:username` | admin | Accounts; cannot delete or demote the last admin (409) |
| `GET /api/audit` | admin | Who did what, including denied attempts |

Threshold Rule body: `{ name, isEnabled, actuator, metric: "HUMIDITY"|"TEMPERATURE", onWhen: "BELOW"|"ABOVE", onAt, offAt, power, burstS?, restS? }` (one Rule, two limits: with `BELOW`, `onAt` is the lower limit and `offAt` the upper one; with `ABOVE` it is the other way round; the wrong order is refused with 422; they must leave a band of at least 2 %RH or 1 °C and lie inside the sensor range of §6, because a limit the sensor can never report would never act; at most one Threshold Rule per Actuator, otherwise 409). Responses add `pausedReason` (`null` or `NO_EFFECT`).
Schedule Rule body: `{ name, isEnabled, actuator, days: ["MON",…], start: "03:15", end: "05:45", power, burstS?, restS? }` `days` are the days a window starts; an `end` earlier than `start` means the next day (22:00–02:00), and equal times are refused (422). Where windows for one Actuator overlap they run as one, with the Power and Bursts of the window that started first until it ends.
Bursts (both Rule kinds, Pump only): `burstS` from 5 s up to the Run Limit, default 15; `restS` from the Cooldown up to 3600 s, default 300. If an admin later lowers the Run Limit or raises the Cooldown past a Rule's values, the Node limits win. There is no separate hourly pump budget.

## 5. WebSocket

`GET /api/live`, authenticated by the same cookie. Server pushes only:

```json
{ "type": "STATE",    "data": { "…": "same as GET /api/state" } }
{ "type": "READING",  "data": { "…": "one /api/readings point" } }
{ "type": "COMMAND",  "data": { "…": "one Command record, on every outcome change" } }
{ "type": "EVENT",    "data": { "…" : "§2.5 plus receivedAt" } }
{ "type": "DECISION", "data": { "…": "one Decision Log entry" } }
```
Close code `4401` = the session ended. Where the WebSocket cannot open (for example iPhone Safari with a certificate it does not trust) the web app asks `GET /api/state` every 3 s instead.

## 6. Reading quality (server)

Every incoming telemetry message goes through, in order:

1. **Shape check.** Not JSON, wrong types, missing `bootId`/`seq`/`sensor` → stored only in rejected messages with the reason; never a Reading.
2. **Duplicate check.** `(bootId, seq)` already stored → ignored and counted.
3. **Quality label** (first match wins), per metric:

| Condition | Quality | Reason |
|---|---|---|
| The value is null (`sensor.error` is `I2C_TIMEOUT` or `SENSOR_ERROR`) | `MISSING` | the error code |
| Outside the DHT11 range: −20–60 °C, 5–95 %RH (Aosong V1.3 datasheet; the module is generic and unbranded, marked only "V128" (P0, 2026-12-19), so this is our chosen range, not its own datasheet's) | `SUSPECT` | `OUT_OF_RANGE` |
| \|value − m\| > max(3 × 1.4826 × MAD, floor), where m and MAD are the median and median absolute deviation of the last 5 `GOOD` values (only checked once there are at least 3); floor 3 °C and 4 %RH *(tune in P0)* | `SUSPECT` | `SPIKE` |
| Otherwise | `GOOD` | — |

   **Level shift:** if the previous Reading was `SPIKE` and this one is also beyond the threshold but within floor / 2 of it, the change is real: this Reading is `GOOD` and the previous value joins the `GOOD` history (its own stored label does not change).

4. **Filtered Value:** mean of the last 5 `GOOD` Raw Values (lab TH02). **Calibrated Value** = Filtered Value + the current Calibration Offset (0 until measured against a Reference Thermometer).

Why this design and not a median, EMA or Kalman filter, with the numbers: [`research/loc-nhieu.md`](research/loc-nhieu.md).

Raw Values are never changed and never deleted automatically (no retention limit); charts show gaps for `MISSING`, mark `SUSPECT` points, and can toggle raw / filtered. Simulator data is stored with `isSimulated = true` and is never mixed into real-data charts or tests.

## 7. Roles

| Capability | Viewer | Operator | Admin |
|---|:-:|:-:|:-:|
| See state, history, events, decisions, rules, schedules | ✓ | ✓ | ✓ |
| Switch Actuators, set Power, Stop all, back to auto, Locate | | ✓ | ✓ |
| Turn chimes on/off | | ✓ | ✓ |
| Create, edit, enable and delete Threshold Rules and Schedule Rules | | ✓ | ✓ |
| Edit Run Limit, Cooldown, Pump minimum power, report period, hold-off, calibration, no-effect check | | | ✓ |
| Manage accounts, read audit log and rejected messages | | | ✓ |

## 8. Out of scope (v1)

Fan (broken), heater (not fitted), servo, outputs wired to the Uno (J12/J6 LED strips); rain in Rules (it is display-only, §2.2 `sensor.rain`); Wi-Fi changes from the web; public internet exposure; firmware updates over Wi-Fi (OTA: the board is shared and re-flashed over USB each session; see item 4.14 in `van-de-can-kiem-tra-va-khac-phuc.md`).
