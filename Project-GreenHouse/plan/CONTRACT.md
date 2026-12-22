# Greenhouse Contract v1

The single source of truth for what the Node, the server and the web app say to each other. Firmware, server and UI are built to this file; terms are defined in [`GLOSSARY.md`](GLOSSARY.md). Decisions behind it: [ADR 0001](adr/0001-rules-on-server-safety-on-node.md), [ADR 0002](adr/0002-raw-readings-are-never-altered.md).

Status: **v1**, checked against the board on 2026-12-18 (P0, see `p0-hardware-log.md`), cross-checked again on 2026-12-19 and against the code on 2026-12-20 (Stop All switches Rules and Schedules off; Manual › Schedule › Threshold; `running` in the state). Values still marked *(tune in P0)* are starting points that need more board time.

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

Broker: Mosquitto, **TLS only on port 8883**, server certificate signed by our own CA, clients verify the CA and the host name. No anonymous access. The Node reaches the MacBook by the address in its `secrets.h` (the Mac's own `.local` name, or an IP) and checks the certificate against the name `greenhouse.local`, which every certificate from `make-certs.sh` carries; so a new IP needs no new certificate for the Node (browsers still need one, item 4.1).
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
- A Reading is formed at each report tick from the newest Uno sample. `ageMs` is the time from that tick to sending (near 0 live, large for a Replay); `sensor.sampleAgeMs` is how old the Uno sample already was at the tick.
- `sensor.error`: `null`, `I2C_TIMEOUT` (Uno did not answer), `SENSOR_ERROR` (Uno reported a failed DHT11 read), `OUT_OF_RANGE` (outside the DHT11 datasheet range, see §6). With `I2C_TIMEOUT` and `SENSOR_ERROR`, `temperature` and `humidity` are `null`; with `OUT_OF_RANGE` the Node still sends the values as read, because Raw Values are always kept ([ADR 0002](adr/0002-raw-readings-are-never-altered.md)). Any non-`null` error makes the Reading invalid for Pump safety. The Uno answers `0x7FFF` (32767) in a field while it has no reading yet (seen in P0 right after it restarts); the Node maps that to `SENSOR_ERROR`, never to a value.
- `sensor.rain`: `{ "wetPercent": 0–100 }`, or `null` when there is no rain reading. The rain sensor is on the Uno (A2); the Uno forwards its 10-bit ADC value in I2C bytes 5–6 (big-endian, confirmed in P0 on 2026-12-19: wet 153–208, dry 1018–1023). The firmware sends `wetPercent = round((1023 − adc) × 100 / 1023)`, the same scale as the Uno's own `WET:` line. If the Uno answers only 4 bytes (the instructor's original format), temperature and humidity still work and `rain` is `null`. The web shows a rain tile only when it is not `null`, as "Khô" or "Mưa" in a "Thời tiết" tile next to the humidity (≥ 50 % is "Mưa"; the measured gap is 0–1 % dry against 80–85 % wet). Rules never use rain. Rain is display-only: the server passes the newest telemetry's `rain` into the state, never stores it and never replays it; once the Node's readings are stale or it is offline the web adds "Lần cuối" under the tile.
- `actuators` always lists every Actuator id. `source` is who switched it on last (`null` when off).
- `diag.maxLoopMs`: the longest single pass of the control loop since the previous telemetry message; `diag.freeHeap`: free heap bytes now (CONSTRAINTS: ≤ 50 ms, ≥ 40 000).
- `alerts`: active Node-side codes: `SENSOR_FAULT`, `PUMP_FAULT`. The server adds its own: `NODE_OFFLINE`, `DATA_STALE`, `RULE_NO_EFFECT`, `RULE_NO_HEAT` (§3; these two carry `ruleKind` `RULE` or `SCHEDULE`, `ruleId`, `ruleName`). `SENSOR_FAULT` (and its events `SENSOR_FAULT` / `SENSOR_RECOVERED`) needs two samples in a row, so a single bad read does not flood the log; Pump safety does not wait: the first invalid sample already counts.

**Replay (store and forward).** While the broker is unreachable the Node keeps one Reading per period in a RAM ring buffer of 120 entries *(tune in P0)*; when full it drops the **oldest** and counts it in `buffer.dropped`. After reconnecting it sends them oldest first, at most 10 per loop, on `T/telemetry`, and all of them before the next live Reading, so the server filters them in the order they were measured:

```json
{ "v": 1, "bootId": "a1b2c3d4", "seq": 4, "ageMs": 40000, "replay": true,
  "sensor": { "temperature": 28.0, "humidity": 60.0, "error": null } }
```
A replay has no `actuators`, `settings` or `alerts` and is never shown as the live Reading and never makes a Rule act.

**Kept until the broker confirms it (2026-12-21).** A Reading sent live or as a replay stays on the Node until its QoS 1 PUBACK arrives (at most 20 waiting; no new Reading is sent while 20 wait). When the broker link is lost, or a PUBACK has not come within 30 s, every unconfirmed Reading goes back to the front of the replay buffer, oldest first, and is sent again as a replay. The broker may already have some of them: the server drops the copies by (`bootId`, `seq`). This closes the gap seen on the board on 2026-12-21 (seq 112–113 lost in the seconds before the Node noticed the link was gone). It does not cover the server being down while the broker is up: the broker confirms those Readings, and the server's clean session means nobody keeps them (accepted by the user, 2026-12-21). Events are not covered (same gap, rarer).

### 2.3 `cmd`

Every Command has a `cmdId` (UUID, one per intent, chosen by the web app for manual Commands and by the server for Rule Commands), a `type`, and `expiresAt` (epoch ms, issue time + 10 s). If the Node's clock is synced (NTP) and the time is past `expiresAt`, it rejects with `EXPIRED`.

```json
{ "v": 1, "cmdId": "6f1c…", "type": "SET_ACTUATOR", "actuator": "pump", "power": 60, "source": "MANUAL", "expiresAt": 1766050000000 }
{ "v": 1, "cmdId": "…", "type": "SET_ACTUATOR", "actuator": "ceilingLight", "power": 80, "source": "SCHEDULE", "leaseS": 90, "quiet": true, "expiresAt": … }
{ "v": 1, "cmdId": "…", "type": "STOP_ALL", "source": "MANUAL", "expiresAt": … }
{ "v": 1, "cmdId": "…", "type": "SET_CONFIG", "runLimitS": 15, "cooldownS": 10, "pumpMinPower": 60, "chimesEnabled": true, "reportPeriodS": 5, "expiresAt": … }
{ "v": 1, "cmdId": "…", "type": "LOCATE", "expiresAt": … }
```

- `SET_ACTUATOR.power` 0–100; `0` means off. For the Pump the only valid values are `0` and `pumpMinPower`–100 (default 60, measured on the real board on 2026-12-18). The server rejects 1 to `pumpMinPower − 1` with `422 VALIDATION_ERROR`, and the Node, as a last guard, raises any such value to `pumpMinPower`. Starting the Pump always begins with a 300 ms kick at 100 %.
- **Pump scale on the web (display only, decided 2026-12-19):** people choose and read the Pump's Power as 1–100 %, like the light. The web maps it onto the real Power before sending: `real = round(pumpMinPower + (shown − 1) × (100 − pumpMinPower) / 99)`, so with 60: 1 → 60, 25 → 70, 50 → 80, 75 → 90, 100 → 100; it maps back the same way to show a real Power (Commands, Rules, Schedules, logs, toasts). Commands, the API, the database and the Node only ever carry the real Power. For the Ceiling Light the two scales are the same. The light's 1 % is 1 % PWM duty (8-bit, 20 kHz), not a measured brightness.
- Every `SET_ACTUATOR` with `power > 0` **requires** `leaseS` (10–3615; was 30–300 before 2026-12-20), whatever its `source`; a `MANUAL` "on" without one is refused `LEASE_REQUIRED` since 2026-12-20 (before, only automatic ones were). For a `MANUAL` "on" the server sends the admin's connection check `manualLeaseS` + `CHECK_GRACE_S` (15 s), decided 2026-12-20. If no renewal (a repeat of the same Command with a new `cmdId`) arrives before the Lease ends, the Node switches the Actuator off and emits `LEASE_EXPIRED`. A renewal never restarts the Pump's Run Limit clock. Every renewal of an "on" carries `renew: true` (2026-12-20): the Node applies it only while that Actuator is still on, and otherwise answers `REJECTED` `LEASE_ENDED`, so a device its Lease already switched off never comes back by itself when the link returns (the server may still be acting on a report that was queued while it was frozen or cut off). A person's own "on" never carries `renew`.
- **Run Limit applies to `RULE` and `SCHEDULE` runs only** (decided 2026-12-20). A person's Pump run has none: it runs until a person switches it off, or until its Lease ends because the server stopped renewing it. Its `runRemainingMs` is 0.
- `quiet` (optional boolean, only ever set by the server for a Rule or Schedule whose "Báo hiệu bằng còi khi chạy" is off): the Node plays no on/off chime for this Command. Other chimes (rejected, alert, `LOCATE`) are unchanged, and the global `chimesEnabled` still silences everything.
- A new `power` for an Actuator that is already on only changes its Power; the Pump's Run Limit clock keeps running.
- `STOP_ALL` switches every Actuator off; it is accepted in every state. When a person sends it, the server also switches every Rule and Schedule off (`isEnabled: false`, audited as `STOP_ALL` with their names), so nothing starts again until a person switches them back on. If the Node cannot be reached (`409 NODE_OFFLINE`), nothing is switched off. Locate (`PUT /api/locate`) is not touched by `STOP_ALL` (decided 2026-12-20: it stops manual use, Rules and Schedules only).
- `SET_CONFIG`: any subset of the fields. Ranges: `runLimitS` 5–600, `cooldownS` 1–120 (both widened 2026-12-19; the Node stores `runLimitS` under the NVS key `runLimit16` and reads the old one-byte `runLimitS` key once), `pumpMinPower` 0–100 (the web no longer offers it since 2026-12-21; it stays 60), `reportPeriodS` one of 5, 10, 30, 60 (the Uno refreshes its sample only about every 2.4 s; a faster report would send one sample twice, and a repeated spike would pass the two-sample confirmation of §6). Saved to flash, survives reboot.
- `LOCATE` plays a short tune (5 s) so people can find the board. On the web "Tìm nhà kính" is a switch (2026-12-20): while it is on, the server sends `LOCATE` at once and again every 8 s (the tune, then 3 s quiet), as repeats left out of the Command list, until a person switches it off or the Node goes offline. Nothing changes in the firmware.

### 2.4 `ack`

```json
{ "v": 1, "cmdId": "6f1c…", "status": "APPLIED", "reason": null, "details": null, "actuators": { "…": "same shape as telemetry" } }
```

`status`: `APPLIED`, `REJECTED`, `DUPLICATE`. The ack is sent **after** the outputs are written.

| `reason` (when `REJECTED`) | Meaning |
|---|---|
| `COOLDOWN` | Pump is resting; `details.remainingMs` says how long. Only for Commands from Rules and Schedules: a person's Command never waits for the Cooldown (decided 2026-12-19) |
| `FAULT` | Pump is in FAULT |
| `SENSOR_INVALID` | Pump start refused, from any source including manual, because the latest Reading is not valid |
| `LEASE_REQUIRED` | An "on" without `leaseS` (any source since 2026-12-20) |
| `LEASE_ENDED` | A renewal (`renew: true`) for an Actuator that is already off: its Lease ended before the renewal arrived (2026-12-20). The web says "thiết bị đã tự tắt vì mất kết nối trước khi được gia hạn" |
| `EXPIRED` | Arrived after `expiresAt` |
| `INVALID_VALUE` | A field is out of range |
| `UNKNOWN_ACTUATOR`, `UNKNOWN_COMMAND`, `MALFORMED` | As named |
| `READ_ONLY_BRIDGE` | Only from the P0 serial bridge (`BE/scripts/p0-serial-bridge.ts`), a stand-in that publishes real readings before the product firmware exists and drives nothing. It sends `rssi: 0` and zeros in `diag`, which it cannot measure |

The Node remembers the last 32 `cmdId`s; a repeat gets `DUPLICATE` and changes nothing (it does not restart any timer). A message with no usable `cmdId` (not JSON, missing, empty or longer than 64 characters) cannot be answered and is dropped; the server sees it as `EXPIRED`. Checks run in this order: duplicate, then the reasons above that come from reading the message (`MALFORMED`, `UNKNOWN_COMMAND`, `UNKNOWN_ACTUATOR`, `INVALID_VALUE`, `LEASE_REQUIRED`), then `EXPIRED`, then the Pump's state (`FAULT`, then `SENSOR_INVALID`, then `COOLDOWN` for automatic Commands only).

### 2.5 `event`

```json
{ "v": 1, "bootId": "a1b2c3d4", "level": "WARN", "code": "PUMP_RUN_LIMIT", "message": "pump stopped after 15 s", "actuator": "pump", "ageMs": 0 }
```
`level`: `INFO`, `WARN`, `ERROR`. Codes: `BOOT`, `WIFI_CONNECTED`, `BROKER_CONNECTED`, `BROKER_LOST`, `FAILSAFE_ENTERED`, `FAILSAFE_CLEARED`, `ACTUATOR_CHANGED`, `PUMP_RUN_LIMIT`, `PUMP_FAULT`, `PUMP_FAULT_CLEARED`, `LEASE_EXPIRED`, `SENSOR_FAULT`, `SENSOR_RECOVERED`, `SETTINGS_CHANGED`, `REPLAY_STARTED`, `REPLAY_DONE`.
An event that changes an Actuator also carries `actuators` (same shape as telemetry), so the web does not wait for the next report to show it. `ACTUATOR_CHANGED` is raised when a Command switches an Actuator on or off, never for a new Power or a Lease renewal (the ack already reports those). Events raised while the broker is unreachable are kept (the last 20) and sent after the replays, with their `ageMs`.

### 2.6 What the Node promises

- **Boot:** every Actuator off as the first statement, then restore saved settings. Before that statement runs (reset and ROM bootloader, a fraction of a second) the Pump can blip: GPIO5 is a strapping pin pulled high by the chip, which firmware cannot prevent (P0).
- **Pump State:** `STOPPED → RUNNING` on an accepted start; `RUNNING → STOPPED` on off, Run Limit or Lease end, then Cooldown; `RUNNING → FAULT` when the Reading becomes invalid while running; `FAULT → STOPPED` 3 s after the cause clears, then Cooldown. FAULT and time-outs always win over any Command.
- **Two guards, each for what the Node can know (2026-12-21):** (1) **Failsafe**, a limit the Node keeps itself: 30 s without the broker (which the Node notices at once), Actuators switched on by `RULE`/`SCHEDULE` go off (`FAILSAFE_ENTERED`); a person's stay on until their Lease ends. (2) **Lease**: every "on", a person's, a Rule's and a Schedule's alike (Pump Bursts included), carries `manualLeaseS` + 15 s (default 105 s) and is renewed every `manualLeaseS`. It is the only guard when the server is gone but the broker is up (the Node cannot tell; it only stops getting renewals), and the guard for a person's "on" in every case. A Rule's or Schedule's Pump Burst is cut by the Run Limit first. The Node never stores `manualLeaseS`: a new value reaches it with the next "on" or renewal. (Removed for a moment on 2026-12-21 and put back after reading TH03/TH07: the Node must keep the last safety limit itself.)
- **Status LEDs:** green steady = broker connected and no alert; green blinking = not connected; red = any alert or Pump FAULT.
- **Chimes** (only when `chimesEnabled`): on → two rising notes; off → two falling (neither for a Command with `quiet: true`); rejected → two low; alert → three short beeps, repeated three times; boot → short tune. `LOCATE` → tune for 5 s **even when chimes are off**, because a person asked for it (the Board Display also shows `Tim nha kinh`). Never blocks the control loop.
- **Board Display:** temperature and humidity only (owner's choice, 2026-12-21): `Nhiet do: 23.4C` / `Do am:    50%`, or dashes (`--.-C`, `--%`) without a valid Reading. No pages, event screens or alerts: the web, the LEDs and the buzzer carry those (the locate Command now only sounds the buzzer). ASCII only (no Vietnamese accents on a 16×2 LCD).

## 3. Server rules for Commands and Modes

- **Feedback:** every outcome change is pushed to the web app. For a person's own Command it shows a Toast at each step: sending (spinner, "Chờ nhà kính trả lời.") → done (✓ and what was done, no "đã thực hiện"; a screen reader still hears "đang gửi" / "đã xong") / rejected with the reason in Vietnamese / not confirmed after 5 s. A settings Command names what changed ("Đổi chu kỳ gửi số đo thành 30 giây"); Stop All adds "Mọi yêu cầu đã dừng lại.". Commands from Rules appear in the Decision Log; a Toast is shown only when one is rejected, once per reason until the reason changes. Lease renewals never raise a Toast.
- **Command Outcome:** `PENDING` → `CONFIRMED` | `REJECTED` | `DUPLICATE`; `PENDING` → `EXPIRED` after **5 s** without an ack; a late ack turns `EXPIRED` into `LATE_CONFIRMED` or `LATE_REJECTED`. `EXPIRED` means "effect unknown", never "failed" (the Node may still carry the Command out until its `expiresAt`, 10 s after it was issued). Nothing is ever re-sent automatically.
- Commands are only published while the Node is `ONLINE` and the server itself is connected to the broker; otherwise the API answers `409 NODE_OFFLINE` and nothing reaches the broker.
- **Modes** live on the server, per Actuator: `AUTO` or `MANUAL`.
  - A manual `power > 0` sets the Actuator to `MANUAL` once the Node has applied it; a rejected Command leaves the Mode as it was. While a manual Command is `PENDING`, Rules wait.
  - A manual `power = 0`, `STOP_ALL` (for every Actuator), or a manually started Actuator going off on its own (Lease end, FAULT, Node restart) starts an **Auto Hold-off** (default 10 min, admin setting). The Mode is `MANUAL` during it; when it ends the Actuator is `AUTO` again. "Back to auto now" (UI: "Trả về chế độ tự động") ends the hold-off at once.
- **Arbitration**, highest first: Node safety › Manual (a person's Command; the Actuator is `MANUAL`) › Schedule Rule inside its window › Threshold Rule › off (decided 2026-12-20; before that a Threshold Rule outranked a Schedule). While a Schedule Rule's window is open it decides, even when a Threshold Rule has reached its off limit. A Threshold Rule decides only outside every window: outside its Hysteresis Band it switches; inside the band it keeps what it was doing (on stays on until `offAt`; off stays off). Its state is still tracked during a window, so it picks up where it is when the window closes. After a server restart it starts as off.
- **Which Readings count:** Threshold Rules use the Calibrated Value (the number people see on the web) of the newest `GOOD` Reading; `SUSPECT` and `MISSING` ones are skipped. When that Reading is Stale (older than 30 s or 3 report periods, whichever is longer) the Rule turns off and has no opinion. Schedule Rules need no Reading, but the Node still refuses to start the Pump without a valid one.
- Rules are evaluated on every new Reading and every second (so Bursts end on time), separately for each Actuator: a Rule or Schedule that switches both acts on each with its own Power. Two "on" Commands for the same Actuator from Rules are at least 10 s apart, while an "off" is never delayed. An automatic "on" for the Ceiling Light is renewed every `manualLeaseS` with `leaseS` = `manualLeaseS` + 15 (2026-12-20; it was every 30 s with 90). Every Command of a Rule or Schedule whose `chime` is `false` carries `quiet: true`, its "off" included.
- **Bursts:** for the Pump the server sends "on", then "off" after `burstS`, waits `restS`, and decides again. A Burst never runs longer than the Run Limit, and the rest is at least Cooldown + 1 s. Every Burst is sent with `leaseS` = `manualLeaseS` + 15 (2026-12-21; before: 30, or 45 renewed every 30 s); one longer than `manualLeaseS` is renewed every `manualLeaseS` (the shorter of the old and new period after a change), which never restarts the Run Limit clock. If the server dies during a Burst, the Lease or the Run Limit stops the Pump, whichever comes first.
- **No-effect check** (Pump Threshold Rules on `HUMIDITY` with `onWhen: "BELOW"`, and since 2026-12-21 every Schedule that drives the Pump, judged on the humidity even though a Schedule does not follow it): if `noEffectBursts` Bursts in a row (admin, 2–10, default 3) leave the Calibrated Value less than `noEffectRise` %RH (admin, 1–20, default 2; both since 2026-12-20) above where it was before the first one, the server pauses the Rule or Schedule (`pausedReason: "NO_EFFECT"`), raises the Alert `RULE_NO_EFFECT` and shows a Toast with "Bật lại luật" / "Bật lại lịch". It judges when the rest after the last counted Burst ends; the count belongs to one Rule or Schedule as saved and starts again when humidity has risen by `noEffectRise` %RH, when that Rule or Schedule stops driving the Pump (Rule off, window over, another one takes over), or when it is edited or resumed; without a fresh humidity value a new count does not start. A paused Rule or Schedule has `isEnabled: false`; `PATCH /api/rules/:id` or `/api/schedules/:id` with `isEnabled: true` resumes it and clears `pausedReason`. Admin can switch the check off (`noEffectCheckEnabled`, default `true`), because the real Pump only circulates water and never raises humidity.
- **Heater check** (2026-12-21; the Ceiling Light driven by a Threshold Rule on `TEMPERATURE` with `onWhen: "BELOW"`, or by any Schedule): once the light has been wanted on for `heatCheckMinutes` (admin, 2–60, default 10) without the Calibrated temperature rising `heatRise` °C (admin, 1–10, default 1) above where it was when the wait started, the server switches the light off and pauses that Rule or Schedule (`pausedReason: "NO_HEAT"`, decision `PAUSED` / `NO_HEAT` with `baseline`, `temperature`, `minutes`, `rise`), raises `RULE_NO_HEAT` and shows a Toast with "Bật lại luật" / "Bật lại lịch". Each rise of `heatRise` °C starts the wait again from the new value; no fresh temperature value, another Rule or Schedule, an edit, a person taking over or the Node going offline also starts it again. Admin switch `heatCheckEnabled` (default `true`): switch it off when the light only lights.
- **Done:** when the Rule an Actuator followed reaches its off limit (`REACHED_OFF_LIMIT`), or the window of the Schedule it followed ends (`WINDOW_ENDED`, also for a Pump resting between Bursts), the server writes a decision `DONE` (2026-12-21). Not when the data went stale, a person took over, the Node went offline, or the Rule or Schedule was switched off, paused or deleted. The web shows "Luật “X” hoàn thành" / "Lịch “Y” hoàn thành" once, even for one that drives both devices, and no longer pops up the Node's `PUMP_RUN_LIMIT` event (it only ever ends a Rule's or Schedule's Burst; the Logs page still lists it).
- **Decision Log:** an entry is written only when the decision changes. `outcome`: `ON`, `OFF`, `KEEP`, `WAIT`, `BLOCKED` (the Node refused), `PAUSED`, `MISSED`, `DONE`. Decision reasons: `BELOW_ON_LIMIT`, `ABOVE_ON_LIMIT`, `IN_BAND_KEEPS_ON`, `IN_BAND_STAYS_OFF`, `REACHED_OFF_LIMIT`, `SCHEDULE_ACTIVE`, `NOTHING_ACTIVE`, `BURST_END`, `DATA_STALE`, `NODE_OFFLINE`, `MANUAL_MODE`, `NO_EFFECT`, `NO_HEAT`, `WINDOW_ENDED`, `SERVER_WAS_OFF`, or the Node's own reason from §2.4 when it refused.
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
| `POST /api/sessions` | public | `{username, password}` → cookie. 5 failures for one username from one address, or 30 from one address → locked 60 s (429). The address is the visitor's: for requests through the Tailscale Funnel on the Mac it comes from `X-Forwarded-For`, which is trusted only from loopback; the audit log stores the same address |
| `DELETE /api/sessions/current` | any | Log out |
| `GET /api/me` | any | `{username, role}` |
| `GET /api/state` | viewer | Node status, latest Reading with Quality and Stale flag, Actuators, Modes and hold-offs, active Alerts, pending Commands, server time, `isBrokerConnected`, `running` (the Rules and Schedules driving a device now: `{kind: RULE or SCHEDULE, id, name, actuators, pumpBurst?}`, one entry per Rule; `pumpBurst` `{phase: ON or REST, until}` when it drives the pump, so the Control page counts down the Burst ("tự tắt sau", capped by the Run Limit) and the rest ("tự bật lại sau"), and shows the Burst and rest as the user set them ("bơm 10 giây, nghỉ 10 giây mỗi lần"; the server's extra 1 s of rest is not shown, decided 2026-12-20); for the light it says "tự tắt lúc <Schedule end>" or "tự tắt khi <metric> lên/xuống tới <offAt>"; empty while the Node is offline or the device is in manual mode; the web lists devices a person switched on by hand first (Actuator on and Mode `MANUAL`), then these, then the other enabled Rules and Schedules as waiting; three show and the list scrolls from the fourth on) |
| `POST /api/commands` | operator (`SET_CONFIG` except `chimesEnabled`: admin) | Body: a §2.3 Command with `cmdId` but without `v`, `source`, `leaseS` and `expiresAt`; the server fills those in, always as `MANUAL`, so nobody can pass a Command off as a Rule's. → `202 {cmdId, outcome: "PENDING"}`. Same `cmdId` + same body → the existing record; different body → `422 IDEMPOTENCY_KEY_REUSED` (unique constraint on `cmdId`). `STOP_ALL` also switches every Rule and Schedule off (see §2.3) |
| `GET /api/commands`, `GET /api/commands/:cmdId` | admin (since 2026-12-21: every log is admin-only) | Command records with outcome, source, who, timestamps, ack. Lease renewals are stored but left out of the list |
| `PUT /api/locate` | operator | `{isOn: boolean}`: switches the repeating find-me tune on or off; 409 `NODE_OFFLINE` when switching on while the Node is away; audited as `LOCATE`. `GET /api/state` carries `isLocating` |
| `PUT /api/maintenance` | admin | `{isOn: boolean}` → `{maintenance, isStopSent}`. The Maintenance Lock (decided 2026-12-21). On: like a person's Stop All (every Rule and Schedule switched off, the find-me tune off, `STOP_ALL` sent when the Node is online; when it is away the lock is still set and its devices end with their Lease), audited as `MAINTENANCE_ON` with the names. While on, every non-GET route an operator may use answers **423 `MAINTENANCE`** to anyone but an admin (audited as denied); reading stays open. Off (`MAINTENANCE_OFF`): nothing restarts. Kept in the settings table, so a restart never lifts it. `GET /api/state` carries `maintenance: {since, by} \| null` |
| `PUT /api/actuators/:id/mode` | operator | `{mode: "AUTO"}` = back to auto now |
| `GET /api/readings` | viewer | `?from&to&resolution=RAW\|MINUTE`; each point has raw, filtered, calibrated, quality, reason, `measuredAt`, `receivedAt`, `isSimulated`. → `{ "data": [...] }`. At most 1 day of `RAW` or 31 days of `MINUTE`, otherwise `422 RANGE_TOO_LARGE` |
| `GET /api/readings/export` | viewer | `?from&to` (at most 366 days) → CSV with every stored Reading |
| `GET/POST /api/rules`, `PATCH/DELETE /api/rules/:id` | viewer reads, operator writes | Threshold Rules |
| `GET/POST /api/schedules`, `PATCH/DELETE /api/schedules/:id` | viewer reads, operator writes | Schedule Rules |
| `GET /api/decisions` | admin | Decision Log |
| `GET /api/events` | admin | Node events, `?level=` |
| `GET /api/rejected-messages` | admin | Messages that broke the contract, with reason |
| `GET /api/settings`, `PATCH /api/settings` | viewer reads, admin writes | Server settings: hold-off minutes, stale seconds, Calibration Offsets, `noEffectCheckEnabled`, `noEffectBursts` (2–10, default 3) and `noEffectRise` (1–20 %RH, default 2) of the no-effect check (§3), `heatCheckEnabled`, `heatCheckMinutes` (2–60, default 10) and `heatRise` (1–10 °C, default 1) of the heater check (§3), `manualLeaseS` (10–3600 s, default 90; UI "Kiểm tra kết nối mỗi (giây)"): while a person's device stays on in `MANUAL` mode the server checks in (renews it) every `manualLeaseS`, quietly, as the same person, with a Lease of `manualLeaseS` + 15 s, so a slightly late check never switches it off. Only the server → Node direction decides: the Node counts down and switches off when checks stop (server down or Node off the network); the Node → server direction is the telemetry, used only to show the Node offline. Renewals are left out of the Command list. The same period drives a Ceiling Light kept on by a Rule or Schedule (renewed every `manualLeaseS`, Lease + 15 s). When the admin changes the period while a device is on, the next renewal comes after the shorter of the old and the new period, so the Lease already on the Node never runs out first. The server stops renewing at once when a person switches the device off or presses Stop All, even before the Node acknowledges it, and it does not renew when, by the last report, the Lease on the Node has already run out (then the Node's report decides; see `renew` in §2.3) (all 2026-12-20). The web shows "Kiểm tra kết nối trong N giây" only while a device is on by hand, or the light by automation, counting down to the next check (reported Lease − 15 s); a device that is off, or a short pump Burst, shows none |
| `GET/POST /api/users`, `PATCH/DELETE /api/users/:username` | admin | Accounts; cannot delete or demote the last admin (409) |
| `GET /api/audit` | admin | Who did what, including denied attempts. `detail` is the request's JSON without passwords, cut at 1000 characters; a `PATCH` or `DELETE` of a Rule or Schedule also carries its `name`, read before the change so a deleted one stays named (since 2026-12-21) |
| `POST /api/watch-tokens` | viewer (cookie) | → `201 {token, expiresAt}`: a **Watch Token** for the Android app's phone notifications (2026-12-21). Random 32 bytes, stored only as SHA-256 like a session, valid 30 days, removed with its user and when the user's password changes |
| `DELETE /api/watch-tokens/current` | Watch Token | The app stops watching → 204 |
| `GET /api/watch/alerts?after=<id>` | Watch Token | → `{data: [{id, at, kind, level: "alert"\|"ok", title, body}], lastId}`, at most 50, oldest first. The **alert log**: the server adds a line each time an Alert of `GET /api/state` appears (`alert`) or clears (`ok`), with the Vietnamese texts of the web; nothing for the first 30 s after a start; kept 30 days |
| `GET /api/watch/stream` | Watch Token | Server-Sent Events: `id: <id>` / `event: alert` / `data: <one alert log line>` for each new line, and a `: ping` comment every 15 s. At most 20 streams; a stream ends when its token stops being valid |

Watch Token routes take `Authorization: Bearer <token>` and no cookie. A browser never adds that header by itself, so they need no `Origin` check; the token reads the alert log and nothing else (every other route answers 401 to it).

Threshold Rule body: `{ name, isEnabled, targets: [{ actuator, power }], chime?, metric: "HUMIDITY"|"TEMPERATURE", onWhen: "BELOW"|"ABOVE", onAt, offAt, burstS?, restS? }` (one Rule, two limits: with `BELOW`, `onAt` is the lower limit and `offAt` the upper one; with `ABOVE` it is the other way round; the wrong order is refused with 422; they must leave a band of at least 2 %RH or 1 °C and lie inside the sensor range of §6, because a limit the sensor can never report would never act). `targets` holds 1 or 2 entries, each Actuator at most once (otherwise 422 on `targets`), each with its own `power` 1–100; a Pump `power` below `pumpMinPower` is refused with 422 on `power`. A Pump `burstS` above the Node's `runLimitS` or `restS` below its `cooldownS` is refused with 422; while the Node has not reported its settings since the server started, setting `burstS` or `restS` on a Pump Rule or Schedule is refused with `409 NODE_SETTINGS_UNKNOWN` (2026-12-20); everything else still saves. At most one Threshold Rule per Actuator, so a Rule that switches both takes both (otherwise 409). `chime` defaults to `true`; a `PATCH` without it keeps the stored value. Responses add `pausedReason` (`null`, `NO_EFFECT` or `NO_HEAT`); `targets` always come back Pump first.
Schedule Rule body: `{ name, isEnabled, targets: [{ actuator, power }], chime?, days: ["MON",…], start: "03:15", end: "05:45", burstS?, restS? }`, with `targets` and `chime` as above; several Schedules may share an Actuator. `days` are the days a window starts; an `end` earlier than `start` means the next day (22:00–02:00), and equal times are refused (422). Where windows for one Actuator overlap they run as one, with the Power and Bursts of the window that started first until it ends.
Bursts (both Rule kinds, apply to the Pump only): `burstS` and `restS` at least 1 s, defaults 15 and 300. For a Rule or Schedule that drives the Pump, saving a `burstS` above the Node's Run Limit or a `restS` below its Cooldown is refused with 422 (`{field: "burstS", max}` / `{field: "restS", min}`), for an operator and an admin alike (decided 2026-12-20; the form shows "Từ 1 đến <Run Limit> giây", "Tối thiểu <Cooldown> giây" and "Ngưỡng an toàn tối thiểu của Quản trị."). Checked only when those fields are being set, so a Rule saved before an admin tightened the limits can still be switched on and off. The server still caps each run at the Run Limit and rests at least Cooldown + 1 s, so the Node limits win for such older Rules. There is no separate hourly pump budget. Web forms (2026-12-20): every browser form message is in Vietnamese ("Vui lòng điền ô này.", "Tối đa 60.", …); the Rule form refuses, with a Vietnamese line under the field and a popup, a limit outside the sensor range ("Từ -20 đến 60 °C") and a power outside 1–100 %, and sends nothing. A pump "on" shown as 1 % is never sent as 0, even with a minimum of 0.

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
   **After a server restart:** the history is rebuilt from the last stored Readings only when the newest one is no older than `staleS`; otherwise it starts empty (2026-12-21), so fresh Readings are never judged against old air.

4. **Filtered Value:** mean of the last 5 `GOOD` Raw Values (lab TH02). **Calibrated Value** = Filtered Value + the current Calibration Offset (0 until measured against a Reference Thermometer).

Why this design and not a median, EMA or Kalman filter, with the numbers: [`research/loc-nhieu.md`](research/loc-nhieu.md).

Raw Values are never changed and never deleted automatically (no retention limit); charts show gaps for `MISSING`, mark `SUSPECT` points, and can toggle raw / filtered. Simulator data is stored with `isSimulated = true` and is never mixed into real-data charts or tests.

## 7. Roles

| Capability | Viewer | Operator | Admin |
|---|:-:|:-:|:-:|
| See state, history, rules, schedules | ✓ | ✓ | ✓ |
| Switch Actuators, set Power, Stop all, back to auto, Locate | | ✓ | ✓ |
| Turn chimes on/off | | ✓ | ✓ |
| Create, edit, enable and delete Threshold Rules and Schedule Rules | | ✓ | ✓ |
| Edit Run Limit, Cooldown, Pump minimum power, report period, hold-off, calibration, no-effect check | | | ✓ |
| Manage accounts, read every log (commands, decisions, events, audit, rejected messages) | | | ✓ |

## 8. Out of scope (v1)

Fan (broken), heater (not fitted), servo, outputs wired to the Uno (J12/J6 LED strips); rain in Rules (it is display-only, §2.2 `sensor.rain`); Wi-Fi changes from the web; exposing the broker to the internet (only the web goes public, through Tailscale Funnel); firmware updates over Wi-Fi (OTA: the board is shared and re-flashed over USB each session; see item 4.14 in `van-de-can-kiem-tra-va-khac-phuc.md`).
