// Accessibility (axe) and phone speed (Lighthouse) of the built web app in a real browser.
// The server runs in memory with a fake Node, so no account, database or greenhouse is touched.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { AxeResults } from "axe-core";
import lighthouse from "lighthouse";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { createApp } from "../../BE/src/app.ts";
import { hashToken } from "../../BE/src/auth.ts";
import { systemClock } from "../../BE/src/seams.ts";
import { Store } from "../../BE/src/store.ts";
import { FakeBroker, FakeNode, NODE } from "../../BE/test/fakes.ts";

const BROWSERS = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"];
const executablePath = BROWSERS.find((p) => p && existsSync(p));
if (!executablePath) throw new Error("No Chrome or Brave found; set CHROME_PATH.");
const LIMIT = { lcpMs: 2500, cls: 0.1 };

const store = new Store(":memory:");
const token = randomUUID();
store.insertUser("kiem-tra", "ADMIN", "-", Date.now());
store.insertSession(hashToken(token), "kiem-tra", Date.now() + 3_600_000);
const broker = new FakeBroker();
const app = await createApp({ store, broker, clock: systemClock, nodeId: NODE, webRoot: join(import.meta.dirname, "../dist") });
const node = new FakeNode(broker);
node.online();
for (let i = 1; i <= 700; i++) node.replay(i, (705 - i) * 5000, i % 190 ? 60 + Math.round(3 * Math.sin(i / 40)) : 95);
node.seq = 700;
node.telemetry();
const reporting = setInterval(() => node.telemetry(), 5000);
const url = await app.http.listen({ port: 0, host: "127.0.0.1" });
const origin = url.replace("127.0.0.1", "localhost");
const post = (path: string, body: object) => fetch(`${url}/api${path}`, { method: "POST", headers: { "content-type": "application/json", origin: url.replace("http:", "https:"), cookie: `__Host-session=${token}` }, body: JSON.stringify(body) }).then((r) => { if (!r.ok) throw new Error(`${path} ${r.status}`); });
await post("/rules", { name: "Giữ ẩm cho cây", isEnabled: true, targets: [{ actuator: "pump", power: 70 }], metric: "HUMIDITY", onWhen: "BELOW", onAt: 40, offAt: 45, burstS: 10, restS: 20 });
await post("/schedules", { name: "Chiếu sáng buổi sớm", isEnabled: false, targets: [{ actuator: "ceilingLight", power: 80 }, { actuator: "pump", power: 60 }], chime: false, days: ["MON"], start: "03:15", end: "05:45", burstS: 10, restS: 300 });

// One browser per screen size: a tab in the background freezes halfway through a colour change.
const launch = () => puppeteer.launch({ executablePath, headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const session = { name: "__Host-session", value: token, domain: "localhost", path: "/", secure: true };
const browser = await launch();
const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
let failures = 0;

async function open(browser: Browser, path: string, width: number, height: number, isAway = false): Promise<Page> {
  const page = await browser.newPage();
  await page.setViewport({ width, height, isMobile: width < 500, hasTouch: width < 500 });
  await page.evaluateOnNewDocument("localStorage.clear()");
  await page.goto(origin + path, { waitUntil: "load" });
  await page.waitForSelector("h1");
  // Also wait for the 3D model: while it loads the page is busy and colours are still changing.
  if (!isAway) await page.waitForFunction("!document.querySelector('.connection.bad, [aria-busy=true], .model-wait[role=status]')", { timeout: 60_000 });
  await new Promise((r) => setTimeout(r, 900));
  return page;
}
async function check(name: string, page: Page) {
  await page.evaluate(axe);
  const r = await page.evaluate("axe.run({ runOnly: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice'] })") as AxeResults;
  const wide = await page.evaluate("document.documentElement.scrollWidth > innerWidth");
  const grave = r.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  failures += grave.length + (wide ? 1 : 0);
  console.log(`${grave.length || wide ? "FAIL" : "ok  "} ${name}${wide ? " scrolls sideways" : ""}`);
  for (const v of r.violations) console.log(`     ${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join(" | ")}`);
  await page.close();
}
const press = (page: Page, text: string) => page.evaluate((t) => { [...document.querySelectorAll("button")].find((b) => b.textContent!.trim() === t)!.click(); }, text).then(() => new Promise((r) => setTimeout(r, 300)));

await check("login", await open(browser, "/", 390, 844));
await browser.setCookie(session);
// Both sizes at the same time; the speed run below has the machine to itself.
await Promise.all(([[1280, 800], [390, 844]] as const).map(async ([w, h]) => {
  const own = await launch();
  await own.setCookie(session);
  for (const path of ["/", "/dieu-khien", "/luat", "/lich", "/lich-su", "/nhat-ky", "/quan-tri", "/them"]) await check(`${path} ${w}px`, await open(own, path, w, h));
  for (const [path, button] of [["/luat", "Sửa"], ["/lich", "Thêm lịch"], ["/luat", "Xóa"], ["/dieu-khien", "Bật"]] as const) { const p = await open(own, path, w, h); await press(p, button); await check(`${path} after "${button}" ${w}px`, p); }
  await own.close();
}));
node.offline();
await check("/ while the Node is away 390px", await open(browser, "/", 390, 844, true));
node.online();

// The 3D model must load under the server's own CSP: no WebAssembly, no fetch() of blob: URLs.
{
  const p = await browser.newPage();
  const problems: string[] = [];
  // This in-memory server speaks plain HTTP and the live link only ever uses wss:, so that one error is expected here.
  p.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("WebSocket connection")) problems.push(m.text()); });
  await p.setViewport({ width: 1280, height: 800 });
  await p.goto(`${origin}/`, { waitUntil: "load" });
  const isLoaded = await p.waitForFunction("document.querySelector('.model canvas') && !document.querySelector('.model-wait')", { timeout: 30_000 }).then(() => true, () => false);
  if (!isLoaded || problems.length) failures++;
  console.log(`${isLoaded && !problems.length ? "ok  " : "FAIL"} 3D model loads under the CSP${isLoaded ? "" : " (did not finish)"}${problems.length ? `: ${problems.slice(0, 3).join(" | ")}` : ""}`);
  await p.close();
}

const page = await browser.newPage();
const result = await lighthouse(origin, { disableStorageReset: true, onlyCategories: ["performance"], formFactor: "mobile", logLevel: "error" }, undefined, page as never);
const a = result!.lhr.audits;
const lcp = a["largest-contentful-paint"]!.numericValue!, cls = a["cumulative-layout-shift"]!.numericValue!;
const isFast = lcp <= LIMIT.lcpMs && cls <= LIMIT.cls;
if (!isFast) failures++;
console.log(`${isFast ? "ok  " : "FAIL"} phone profile: LCP ${Math.round(lcp)} ms (≤ ${LIMIT.lcpMs}), CLS ${cls.toFixed(3)} (≤ ${LIMIT.cls}), blocked ${Math.round(a["total-blocking-time"]!.numericValue!)} ms, score ${Math.round(result!.lhr.categories.performance!.score! * 100)}`);
if (!isFast) console.log(JSON.stringify((a["layout-shifts"] ?? a["cls-culprits-insight"])?.details, null, 1)?.slice(0, 3000));

await browser.close();
clearInterval(reporting);
await app.close();
process.exit(failures ? 1 : 0);
