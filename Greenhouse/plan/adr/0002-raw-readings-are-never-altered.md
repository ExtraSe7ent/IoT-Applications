# Raw Values are never altered; quality is a label and filtering is derived

Every Reading is stored exactly as received and labelled `GOOD`, `SUSPECT` or `MISSING` with a reason; Filtered Values and any Calibration Offset are stored beside it, never in place of it. Lecture 3 and lab TH05 require keeping the original data and not "fixing" out-of-range values, and keeping the raw stream is what lets us later compare filters (or an anomaly detector) against a baseline on the same data.

## Consequences

- Charts and Rules read Filtered Values and skip anything not `GOOD`; a missing value is shown as a gap, never as 0.
- Messages that break the contract are not Readings at all: they go to a separate rejected-messages store with the reason.
