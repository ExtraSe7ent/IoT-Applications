# Constraints

Last reviewed: 2026-12-19 (no number lowered since they were agreed with the project owner on 2026-12-18). Every check **blocks**: work that fails a row is not done.

Status column: **planned** rows get their tool installed in the phase named, and are trial-run against a deliberate violation and a clean control before being marked **active**. Rows marked **active** have passed that trial.

## Floor (always enforced)

- No new suppression comments: `@ts-ignore`, `@ts-expect-error` without a reason, `eslint-disable`, `istanbul ignore`, `nosemgrep`, `gitleaks:allow`, `// NOLINT`.
- No unimplemented stubs: `throw new Error("Not implemented")`, empty `catch {}`, a `TODO` where the behaviour should be.
- No skipped or deleted tests without a reason in the commit message.
- No secrets in source: Wi-Fi passwords, MQTT passwords, private keys and session secrets live only in ignored files (`secrets.h`, `.env`, `BE/broker/certs/`, `BE/broker/secrets/`), with a committed `*.example`.
- Raw Readings are never altered ([ADR 0002](adr/0002-raw-readings-are-never-altered.md)); simulator data is never mixed with real data.
- This file does not get weakened to make a change pass.

## Enforced with numbers

| Dimension | Rule | Why this number | Checked by | Runs at | Status |
|---|---|---|---|---|---|
| Types | Zero errors, `strict: true` | — | `npm run typecheck` (`tsc`, all workspaces) | every edit | **active** 2026-12-19 |
| Lint | Zero errors, zero warnings | — | `npm run lint` (oxlint: correctness set + `no-explicit-any`, `eqeqeq`, `no-empty` and others in `.oxlintrc.json`). Not ESLint: `typescript-eslint` does not support TypeScript 7 | every edit | **active** 2026-12-19. `jsx-a11y/prefer-tag-over-role` is off; axe judges the real page instead |
| Firmware static | Zero high-severity defects | — | `pio check -e esp32 --severity=high` | task end | planned P6 |
| Tests | All pass: unit, server-with-fakes, web, firmware `native` | — | `npm test`, `pio test -e native` | task end | **active** 2026-12-19 for contract, BE, FE_web; firmware planned P6 |
| Coverage | Changed lines ≥ 80 % covered. Until the first commit gives a baseline to compare with: every workspace ≥ 80 % of all lines | Forces a test for new logic, leaves room for wiring | `npm test` (vitest thresholds). Not counted: `main.ts`, `create-user.ts`, `seams.ts`, `main.tsx`, `scene.ts`, which need a real broker, terminal or browser | task end, phase end | **active** 2026-12-19 for all lines; changed lines planned after the first commit |
| Contract | Every fixture in `contract/fixtures` accepted or rejected as labelled by **both** zod and firmware `Protocol` | The two sides cannot drift | `npm test -w contract`, `pio test -e native -f test_protocol` | task end | **active** 2026-12-19 for zod; firmware planned P6 |
| Module seams | `quality`, `automation` import no I/O and no Node built-ins; `FE_web` never imports `BE` or `DB` and takes only constants (no zod schemas) from `contract` at run time; no import cycles | Keeps the deepest logic pure and testable; keeps the page small | `npm run check:seams` (dependency-cruiser) | task end | **active** 2026-12-19: planted imports were caught |
| Secrets | No findings outside the git-ignored secret stores | A leaked broker password breaks TLS + ACL | `npm run check:secrets` (gitleaks 8.30, `.gitleaks.toml`) | task end | **active** 2026-12-18: a planted private key was caught |
| Dependencies | Nothing at high or above; install scripts stay blocked (`.npmrc ignore-scripts`); new packages at least 7 days old | Below high is mostly noise; a brand-new release has had no time to be caught if hijacked | `npm run check:deps` (osv-scanner 2.8) | task end | **active** 2026-12-18 |
| Code security | No finding at all (stricter than "high or above") | — | `npm run check:security` (semgrep 1.182.0 `p/default` + `p/typescript`; pinned because later versions have no Intel Mac build) | task end | **active** 2026-12-19: a planted `eval` / `execSync` hole was caught |
| Accessibility | Zero axe violations of any level, WCAG 2.2 AA tags + best practice, every page at 1280 and 390 px, with forms, dialog, popup and offline state open | External standard, not judged by our own tests | `npm run check:browser` (its own server with test data) | phase end | **active** 2026-12-19: a planted violation was caught |
| Web on a phone | LCP ≤ 2500 ms, CLS ≤ 0.1 on a mobile profile; the 3D model loads after the page and never blocks it | Core Web Vitals "good" | `npm run check:browser` (Lighthouse, simulated phone) | phase end | **active** 2026-12-19; a real phone is still to be tried |
| Command latency | Click → "Đã thực hiện" ≤ 2 s for 95 % of 50 commands on the phone hotspot | TH06 expires a command at 5 s; 2 s leaves margin | `npm run measure:latency` (reads `commands` timestamps) | P7 on the real greenhouse; P4 with the simulator | planned P4 |
| Reading latency | Server receive → web shows it ≤ 2 s (95 %) | Feels live | `npm run measure:latency` (WebSocket timestamps) | P4 with the simulator; P7 on the real greenhouse | planned P4 |
| Persistence | 0 Readings lost across a server restart; 0 duplicates after replay | The old code's suspected failure; TH05, TH09 | `npm run test:persistence` (simulator sends N, kill + restart server, count by `(bootId, seq)`) | phase end | planned P4 |
| Concurrent load | API p95 ≤ 300 ms with 10 simultaneous web clients | TH05 concurrent test | `npm run test:load` (autocannon) | phase end | planned P4 |
| Broker security | Every case in `BE/broker/test` passes: TLS only on 8883, foreign CA and wrong host name refused, no anonymous or wrong-password login, ACL per account, 16 KB packet cap, refusals logged | Lab TH08 | `npm run test:broker` (broker running) | task end | **active** 2026-12-18: fails when the Node is given write on `cmd` and when anonymous login is enabled |
| Firmware timing | `diag.maxLoopMs` ≤ 50 and `diag.freeHeap` ≥ 40 000 over a 30-minute run | Chimes and the display must never delay safety | `npm run check:firmware-diag` (reads telemetry from the DB) | P6, P7 | planned P6 |

## When checks run

The project owner chose correctness over speed: there is **no time cap** on checks.

| Stage | What |
|---|---|
| Every edit | types and lint on changed files |
| Task end (`npm run check`) | **every check that does not need the real greenhouse**: the floor, types, lint, all tests, coverage, contract, seams, secrets, firmware static, security scans, plus the simulator-based persistence, load and latency checks once they exist |
| Phase end (`npm run check:full`) | the above + accessibility and Lighthouse against the running web app, and the on-board checks when the greenhouse is connected |

## Measured, not yet enforced

| Metric | Today | Direction |
|---|---|---|
| Project coverage (lines, 2026-12-19) | contract 95.3 %, BE 93.4 %, FE_web 94.2 % | must not fall |
| `FE_web` main bundle (gzip, 2026-12-19) | 97.1 kB JS + 5.4 kB CSS; 3D model 148.2 kB, loaded later. Was 95.6 + 5.3: the P5 review added the power box and quick buttons the plan asked for, and the fallback that fetches a Command's outcome | must not grow without a reason |
| Phone profile (2026-12-19) | LCP 2203 ms, CLS 0.000, Lighthouse score 72, main thread blocked 1626 ms (after the P5 review; was 2137 ms, 74, 1390 ms) | LCP has little room left: no more code in the main bundle |
| Command latency (2026-12-19) | 50 of 50 confirmed, p95 167 ms | With a stand-in Node that answers after 120 ms, on one computer. **Not** a measurement of the greenhouse |
| API with 10 clients (2026-12-19) | p95 34 ms | Same condition |
| Real greenhouse readings stored (2026-12-19) | 64 of 64, `seq` 1–64 with no gap and no duplicate, all `GOOD` | Through the P0 serial bridge, not the product firmware; about 5 minutes of a still greenhouse |
| Server killed with SIGKILL (2026-12-19) | 183 Readings before, 183 after, 0 duplicates; logins survive | Same condition. Replay after a network loss is still to be measured |

## Exceptions

| ID | Rule | Path | Reason | Owner | Expires |
|---|---|---|---|---|---|
| — | | | | | |
