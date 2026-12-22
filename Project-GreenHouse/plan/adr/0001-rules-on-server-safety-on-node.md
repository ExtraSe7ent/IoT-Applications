# Rules run on the server; safety is enforced on the Node

Rules (thresholds, schedules) are evaluated by the server and only ever produce Commands; the Node checks every Command against its own Pump State, Run Limit, Cooldown and Lease and can refuse it. This follows lab TH07 ("luật chạy trên PC/VPS… lệnh phải đi qua máy trạng thái an toàn ở node") and keeps Rules editable from the web with a full Decision Log, while the board stays safe when Wi-Fi, the broker or the server dies.

## Considered Options

- Rules on the Node (what the old code did): works offline, but every Rule change needs a firmware round trip, Rules cannot be logged centrally, and the lab explicitly places them on the server.

## Consequences

- An automatic "on" carries a Lease and the server renews it; if renewals stop, the Node switches the Actuator off by itself.
- A Rule can never extend a Pump run past the Run Limit: re-sending "on" does not restart the clock.
