# Greenhouse

Monitoring and control of one shared Farm House greenhouse board (ESP32 + Arduino Uno) from a web app served on the student's MacBook. Code uses the English term; the Vietnamese label is what the web shows.

## Language

### Hardware

**Node** (UI: "Nhà kính"):
The ESP32 on the greenhouse board; it talks to the server and is the last word on what any actuator does.
_Avoid_: gateway, controller, device

**P0 Serial Bridge** (UI: "cầu nối thử (P0)"):
A program on the server computer that stands in for the Node's firmware until it exists: it reads the real sensors through the ESP32's diagnostic firmware over USB and reports them as the Node. It switches nothing.
_Avoid_: simulator (the Simulator's readings are made up; the bridge's are real)

**Uno**:
The Arduino Uno on the same board that reads the DHT11 and the rain sensor and answers the Node over I2C with 6 bytes (temperature, humidity, rain). Its firmware is someone else's and is never changed.
_Avoid_: sensor board, slave

**Actuator** (UI: "Thiết bị"):
An output people or Rules can switch: the Ceiling Light and the Pump.
_Avoid_: device, load, relay

**Pump** (UI: "Máy bơm"):
The DC motor channel that drives the water pump. The other motor channel (the fan) is broken and is not part of the system.
_Avoid_: motor, fan

**Ceiling Light** (UI: "Đèn sưởi"; renamed from "Đèn trần" on 2026-12-20, the user uses it as a heat lamp):
The light strip mounted on the greenhouse roof.
_Avoid_: array LED, grow light, heater lamp

**Buzzer** (UI: "Còi báo"):
The 5 V piezo buzzer on the Node. It plays tones and short melodies, never speech.
_Avoid_: speaker, loa

**Board Display** (UI: "Màn hình"):
The character LCD on the board (I2C address 0x27) that shows the temperature and humidity.
_Avoid_: LCD, OLED, monitor

**Status LEDs** (UI: "Đèn báo"):
The red and green LEDs; the Node drives them itself to show connection and Alert state.
_Avoid_: red/green actuator

### Data

**Reading** (UI: "Số đo"):
One temperature and humidity sample taken by the sensor at one moment, identified by the Node's boot and sequence number. The rain plate's wetness travels in the same message but is only shown live ("Khô" / "Mưa"): it is not part of a Reading, not stored and never used by Rules.
_Avoid_: data, record, telemetry value

**Humidity Band** (UI: "Độ ẩm không khí", from "Khô" on the left to "Ẩm" on the right):
Where the newest GOOD humidity sits against the first enabled humidity Rule that drives the Pump: below its low limit is "Khô", above its high limit "Ẩm", in between "Phù hợp". With no such Rule nothing is shown. Shown only.
_Avoid_: dryness index, comfort score, VPD

**Raw Value** (UI: "Giá trị gốc"):
The number exactly as the sensor reported it; never changed after it is stored.
_Avoid_: original, unfiltered

**Filtered Value** (UI: "Giá trị đã lọc"):
A value derived from recent Raw Values to suppress noise; what charts and Rules use.
_Avoid_: smoothed, cleaned, corrected

**Quality** (UI: "Chất lượng"):
The label every Reading carries: `GOOD` (usable), `SUSPECT` (implausible, kept but not acted on) or `MISSING` (no usable value).
_Avoid_: valid flag, status

**Rejected Message** (UI: "Bản tin bị loại"):
An incoming message whose shape breaks the contract; it is kept apart with its reason and never becomes a Reading.
_Avoid_: bad data, error record

**Stale** (UI: "Dữ liệu đã cũ"):
Said of the latest Reading when it is older than the freshness limit; the system stops trusting it for decisions.
_Avoid_: offline, expired

**Reference Thermometer** (UI: "Nhiệt kế tham chiếu"):
A separate, trusted thermometer/hygrometer placed next to the DHT11 to measure how far the sensor is off.
_Avoid_: room temperature, standard

**Calibration Offset** (UI: "Hệ số hiệu chỉnh"):
The correction learned from comparing with a Reference Thermometer; stored alongside, never baked into Raw Values.
_Avoid_: fix, adjustment

### Control

**Command** (UI: "Lệnh"):
A person's or a Rule's request to the Node, usually to change an Actuator, identified by a unique command id.
_Avoid_: action, request, instruction

**Ack** (UI: "Xác nhận"):
The Node's answer to one Command: applied, rejected or duplicate.
_Avoid_: response, reply

**Command Outcome** (UI: "Trạng thái lệnh"):
Where a Command stands: Pending ("Đang chờ"), Confirmed ("Đã xác nhận"), Rejected ("Bị từ chối"), Duplicate ("Trùng"), Expired ("Quá hạn": no Ack in time, effect unknown), Late-Confirmed ("Xác nhận muộn") or Late-Rejected ("Từ chối muộn").
_Avoid_: failed, timeout, success

**Mode** (UI: "Chế độ"):
Per Actuator: `AUTO` (UI: "Tự động", Rules decide) or `MANUAL` (UI: "Thủ công", people decide). A manual Command applied while an Actuator is `AUTO` switches it to `MANUAL` and cancels what the Rules had ordered. Who wins, highest first: a person (Manual) › a Schedule Rule inside its window › a Threshold Rule (decided 2026-12-20).
_Also_: "Đang chạy" on the Overview lists what is on in that order: devices switched on by hand ("Thủ công · công suất X %"), then the Schedules and Rules driving a device, then the enabled ones still waiting.
_Avoid_: state, override, "bằng tay"

**Rule** (UI: "Luật tự động"):
A user-defined instruction the server follows to issue Commands; either a Threshold Rule or a Schedule Rule. One Rule may switch the Pump, the Ceiling Light or both, each at its own Power, and can be set to switch without a Chime.
_Avoid_: automation, scenario, script

**Stop All** (UI: "Dừng tất cả"):
A person's emergency stop: every Actuator goes off and every Rule and Schedule is switched off. Nothing starts again until a person switches a Rule or Schedule back on, or turns a device on by hand.
_Avoid_: reset, pause, kill switch

**Maintenance Lock** (UI: "Khóa bảo trì"):
An admin's switch for upgrades and repairs of the server, the broker or the greenhouse. Switching it on does a Stop All; while it is on, only an admin may control anything, and everyone sees who locked it and since when. Switching it off restarts nothing.
_Avoid_: maintenance mode, read-only mode

**Threshold Rule** (UI: "Luật ngưỡng"):
A Rule that switches its Actuators on when a Calibrated Value crosses one limit and off only after it crosses the other. The web calls the two limits "Ngưỡng dưới" and "Ngưỡng trên". The Pump runs in Bursts.
_Avoid_: trigger, condition

**Hysteresis Band** (UI: "Dải trễ"):
The gap between a Threshold Rule's on-limit and off-limit that stops rapid on/off flapping.
_Avoid_: deadband, margin

**Schedule Rule** (UI: "Lịch hẹn giờ"):
A Rule that acts on chosen days of the week within a time window given to the minute, e.g. Mon/Wed/Fri 03:00–05:30. The Ceiling Light stays on for the whole window; the Pump runs in Bursts.
_Avoid_: timer, cron, alarm

**Burst** (UI: "Lượt bơm"; "lượt" replaced "đợt" everywhere on the web 2026-12-20):
One Pump run ordered by a Rule: a few seconds on (never more than the Run Limit), then a rest before the next one. Both lengths are set per Rule; the rest is never shorter than the Cooldown.
_Avoid_: cycle, pulse, interval

**Paused Rule** (UI: "Luật tạm dừng" / "Lịch tạm dừng"):
A Threshold Rule or Schedule the server switched off by itself because its device had no effect: several Bursts in a row did not raise the humidity, or the Ceiling Light stayed on for some minutes without warming the greenhouse (the admin sets the numbers for both). A person has to switch it on again.
_Avoid_: failed rule, disabled rule

**Power** (UI: "Công suất"):
How hard an Actuator works: brightness for the Ceiling Light (0–100 %), speed for the Pump (off, or from the Pump Minimum Power up to 100 %). 0 % means off. People always see and choose 1–100 % for both: for the Pump, 1 % stands for the Pump Minimum Power and 100 % for full Power.
_Avoid_: duty, level, intensity

**Pump Minimum Power** (UI: "Công suất tối thiểu của bơm"):
The lowest Power at which the Pump keeps pumping once started; below it the Pump stalls. 60 % on the real board.
_Avoid_: minimum duty, stall point

**Kick** (UI: none):
The short burst at full Power that starts the Pump before it settles at the chosen Power.
_Avoid_: boost, pulse

**Auto Hold-off** (UI: "Tạm hoãn tự động"):
The pause after a person switches an Actuator off by hand (or one they had switched on goes off on its own), during which Rules leave it alone before taking over again.
_Avoid_: snooze, cooldown (that is the Pump's rest)

**Decision Log** (UI: "Nhật ký luật"):
The record of what the Rules decided: inputs, condition, outcome and the Command produced, if any. An entry is written when a decision or its reason changes and when a Command is sent, not on every evaluation.
_Avoid_: rule history

### Safety (enforced on the Node)

**Pump State** (UI: "DỪNG / CHẠY / LỖI"):
The Pump's safety state machine: `STOPPED`, `RUNNING`, `FAULT`. A fault or time-out always leads back to STOPPED.
_Avoid_: status, phase

**Run Limit** (UI: "Thời gian chạy tối đa"):
The longest a Rule or Schedule may run the Pump in one go before the Node stops it on its own. A person's run has no Run Limit; it ends when a person switches it off or its Lease ends.
_Avoid_: timeout, max time

**Cooldown** (UI: "Thời gian nghỉ tối thiểu"):
The enforced rest after the Pump stops, during which Rules may not start it again. A person switching it by hand never waits for it.
_Avoid_: delay, pause

**Renewal**: the server repeating an "on" before its Lease ends (`renew: true` on the wire). It keeps a device that is on going; it never switches on a device that is already off (the Node refuses it with `LEASE_ENDED`).

**Lease** (UI: "Thời hạn lệnh tự động"; for a person's "on": "Kiểm tra kết nối", every period the admin sets, with 15 s to spare):
How long an "on" Command stays valid; if the server does not renew it, the Node switches the Actuator off. Automatic and manual "on" both carry one; the admin sets the manual one.
_Avoid_: TTL, keepalive

**Failsafe**:
What the Node does when it loses the broker: after 30 s it switches off what a Rule or Schedule switched on, by a limit it keeps itself; a person's device goes off when its Lease ends. When only the server is gone, the Leases (the admin's check period + 15 s) switch everything off.
_Avoid_: fallback, safe mode

**Replay** (UI: "gửi bù"):
A Reading the Node kept while it could not reach the broker, sent later in the order it was measured. It fills the history but is never shown as the current Reading and never makes a Rule act.
_Avoid_: resend, retry, backlog

### Feedback

**Toast** (UI: thông báo nổi):
A short message in the web app that follows one action of the person who made it, from "sent" to its Command Outcome. Its icon says the step (spinner while sending, ✓ when done); the words say only what was done, for example "Bật bơm 50 %" or "Đổi chu kỳ gửi số đo thành 30 giây".
_Avoid_: popup, alert, notification

**Alert** (UI: "Cảnh báo"):
A condition the whole system should notice (sensor fault, Pump FAULT, Node offline, data Stale, Paused Rule), shown to everyone until it clears.
_Avoid_: alarm, warning, notification

**Chime** (UI: "Âm báo"):
A short Buzzer pattern that marks an event on the board itself. Each Rule says whether switching by it chimes (UI: "Báo hiệu bằng còi khi chạy"); switching Chimes off for the whole board silences every Rule too.
_Avoid_: beep, sound, ringtone

### People

**Viewer** (UI: "Người xem"): reads only: state, history, Rules and Schedules, not the logs.
**Operator** (UI: "Vận hành"): also switches Actuators, changes Modes, turns Chimes on or off, and creates and edits Threshold Rules and Schedule Rules.
**Admin** (UI: "Quản trị"): also edits safety limits (Run Limit, Cooldown, Pump Minimum Power), calibration and other settings, manages accounts, and reads every log (the web "Nhật ký" page is admin-only since 2026-12-21).
_Avoid_: user (when a role is meant), guest, superuser
