// The Node on the Mac, for the demo: the real lib/core (Safety, Protocol, SensorTrack, decodeUno, Chimes),
// run in the same loop order as src/main.cpp. Only the hardware is stood in for:
//   - the Uno answers the same fixed 6 bytes every time (argv: temperature, humidity, rain ADC);
//   - pins, LEDs, LCD and buzzer write nothing (LOCATE and chimes are printed to stderr);
//   - the network is stdin/stdout, carried to the real broker by BE/scripts/node-sim.ts:
//       in:  "UP" / "DOWN" (broker state), "CMD <json>"
//       out: "PUB <topic> <retain 0|1> <json>"
// Build and run through `npm run demo:node` (see Plan/PLAN.md); never flashed anywhere.
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <iostream>
#include <mutex>
#include <random>
#include <string>
#include <thread>

#include "feedback.h"
#include "protocol.h"
#include "ring.h"
#include "safety.h"
#include "sensor_track.h"
#include "uno_decode.h"

using namespace gh;

namespace {

constexpr char NODE[] = "farmhouse-01";
constexpr char FIRMWARE[] = "1.0.0-sim";
constexpr size_t REPLAY_SLOTS = 120, OFFLINE_EVENTS = 20, REPLAYS_PER_LOOP = 10, EVENTS_PER_LOOP = 5, CMD_MAX_BYTES = 768;

const auto started = std::chrono::steady_clock::now();
uint32_t millisNow() {
  return static_cast<uint32_t>(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - started).count());
}
int64_t epochMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

// ---- network stand-in ----
std::mutex mu;
std::deque<std::string> inbox;
bool brokerUp = false, justConnected = false, justLost = false;

void readStdin() {
  std::string line;
  while (std::getline(std::cin, line)) {
    std::lock_guard<std::mutex> g(mu);
    if (line == "UP") { if (!brokerUp) justConnected = true; brokerUp = true; }
    else if (line == "DOWN") { if (brokerUp) justLost = true; brokerUp = false; }
    else if (line.rfind("CMD ", 0) == 0 && line.size() - 4 < CMD_MAX_BYTES && inbox.size() < 4) inbox.push_back(line.substr(4));
  }
  std::exit(0);  // the bridge is gone
}
bool up() { std::lock_guard<std::mutex> g(mu); return brokerUp; }
bool publish(const char* topic, const char* json, size_t n, bool retain) {
  if (!up()) return false;
  std::printf("PUB %s/%s %d %.*s\n", "greenhouse/farmhouse-01", topic, retain ? 1 : 0, static_cast<int>(n), json);
  std::fflush(stdout);
  return true;
}

// ---- the Uno stand-in: the same 6 bytes every read ----
uint8_t unoBytes[6];
void setUno(float t, float h, int adc) {
  const int16_t v[3] = {static_cast<int16_t>(t * 10), static_cast<int16_t>(h * 10), static_cast<int16_t>(adc)};
  for (int i = 0; i < 3; i++) { unoBytes[2 * i] = static_cast<uint8_t>((v[i] >> 8) & 0xFF); unoBytes[2 * i + 1] = static_cast<uint8_t>(v[i] & 0xFF); }
}

struct KeptReading { uint32_t seq = 0, atMs = 0; Sample sample; };
struct KeptEvent { NodeEvent event; uint32_t atMs = 0; bool hasActuators = false; ActuatorsView actuators; };

char bootId[9];
Safety safety;
SensorTrack sensor;
Chimes chimes;
Ring<KeptReading, REPLAY_SLOTS> replays;
Ring<KeptEvent, OFFLINE_EVENTS> events;
uint32_t seq = 0, lastSampleMs = 0, lastReportMs = 0, maxLoopMs = 0;
bool replaying = false;
char out[1536];
uint8_t lastPump = 255, lastLight = 255;

void raise(const NodeEvent& e, uint32_t now, bool withActuators) {
  KeptEvent k; k.event = e; k.atMs = now; k.hasActuators = withActuators;
  if (withActuators) k.actuators = safety.view(now);
  events.push(k);
  std::fprintf(stderr, "[event] %s %s: %s\n", toString(e.level), e.code, e.message);
}
void raise(Level level, const char* code, const char* message, uint32_t now) {
  NodeEvent e; e.level = level; e.code = code; std::snprintf(e.message, sizeof e.message, "%s", message);
  raise(e, now, false);
}
void writeOutputs(uint32_t now) {  // the pins: only printed when they change
  const uint8_t p = safety.pumpOutput(now), l = safety.lightOutput();
  if (p != lastPump || l != lastLight) std::fprintf(stderr, "[out] pump %u %%, light %u %%\n", p, l);
  lastPump = p; lastLight = l;
}
void chime(Chime c, uint32_t now) { if (safety.settings().chimesEnabled) chimes.play(c, now); }

void drainSafetyEvents(uint32_t now) {
  NodeEvent e;
  while (safety.popEvent(e)) {
    raise(e, now, e.withActuators);
    if (std::strcmp(e.code, "PUMP_FAULT") == 0) chime(Chime::ALERT, now);
  }
  safety.takeSettingsChanged();  // the board saves to flash; nothing to keep here
}

void handleNetwork(uint32_t now) {
  bool connected, lost;
  { std::lock_guard<std::mutex> g(mu); connected = justConnected; lost = justLost; justConnected = justLost = false; }
  if (lost) raise(Level::WARN, "BROKER_LOST", "broker connection lost", now);
  if (connected) {
    const size_t n = writeStatusOnline(out, sizeof out, bootId, FIRMWARE, "127.0.0.1");
    if (n) publish("status", out, n, true);
    raise(Level::INFO, "BROKER_CONNECTED", "broker connected", now);
  }
}

void handleCommands(uint32_t now) {
  for (int i = 0; i < 4; i++) {
    std::string json;
    { std::lock_guard<std::mutex> g(mu); if (inbox.empty()) return; json = inbox.front(); inbox.pop_front(); }
    const ParsedCommand p = parseCommand(json.c_str(), json.size());
    if (!p.hasCmdId) continue;
    const Ack ack = safety.handle(p, now, epochMs(), sensor.valid(now));
    writeOutputs(now);
    drainSafetyEvents(now);
    const size_t n = writeAck(out, sizeof out, p.cmd.cmdId, ack, safety.view(now));
    if (n) publish("ack", out, n, false);
    const char* reason = toString(ack.reason);
    std::fprintf(stderr, "[cmd] %s -> %s%s%s\n", p.cmd.cmdId, toString(ack.status), reason ? " " : "", reason ? reason : "");
    if (safety.takeLocate()) { chimes.play(Chime::LOCATE, now); std::fprintf(stderr, "[locate] tune plays\n"); }
  }
}

void sampleUno(uint32_t now) {
  if (now - lastSampleMs < SensorTrack::SAMPLE_EVERY_MS) return;
  lastSampleMs = now;
  const Sample s = decodeUno(unoBytes, sizeof unoBytes);
  switch (sensor.update(s, now)) {
    case SensorTrack::Change::FAULT: raise(Level::ERROR, "SENSOR_FAULT", "no valid reading", now); break;
    case SensorTrack::Change::RECOVERED: raise(Level::INFO, "SENSOR_RECOVERED", "readings valid again", now); break;
    default: break;
  }
}

bool sendLive(const KeptReading& r, uint32_t now) {
  LiveReport l;
  l.bootId = bootId; l.seq = r.seq; l.ageMs = now - r.atMs; l.uptimeMs = now;
  l.reportPeriodS = safety.settings().reportPeriodS; l.rssi = -50;
  l.sample = r.sample; l.sampleAgeMs = sensor.ageMs(r.atMs);
  l.actuators = safety.view(now); l.settings = safety.settings();
  l.pending = replays.size(); l.dropped = replays.dropped(); l.maxLoopMs = maxLoopMs; l.freeHeap = 200000;
  l.sensorFault = sensor.alert(); l.pumpFault = safety.hasPumpFault();
  const size_t n = writeTelemetry(out, sizeof out, l);
  if (n == 0 || !publish("telemetry", out, n, false)) return false;
  maxLoopMs = 0;
  return true;
}

void report(uint32_t now) {
  if (now - lastReportMs < safety.settings().reportPeriodS * 1000u) return;
  lastReportMs = now;
  KeptReading r; r.seq = ++seq; r.atMs = now; r.sample = sensor.latest();
  if (!(up() && replays.empty() && sendLive(r, now))) replays.push(r);
}

void sendKept(uint32_t now) {
  if (!up()) return;
  if (!replays.empty() && !replaying) { replaying = true; raise(Level::INFO, "REPLAY_STARTED", "readings kept while offline", now); }
  for (size_t i = 0; i < REPLAYS_PER_LOOP && !replays.empty(); i++) {
    const KeptReading& k = replays.front();
    ReplayReport r; r.bootId = bootId; r.seq = k.seq; r.ageMs = now - k.atMs; r.sample = k.sample;
    const size_t n = writeReplay(out, sizeof out, r);
    if (n > 0 && !publish("telemetry", out, n, false)) return;
    replays.pop();
  }
  if (!replays.empty()) return;
  if (replaying) { replaying = false; raise(Level::INFO, "REPLAY_DONE", "all kept readings sent", now); }
  for (size_t i = 0; i < EVENTS_PER_LOOP && !events.empty(); i++) {
    const KeptEvent& k = events.front();
    const size_t n = writeEvent(out, sizeof out, bootId, k.event, now - k.atMs, k.hasActuators ? &k.actuators : nullptr);
    if (n > 0 && !publish("event", out, n, false)) return;
    events.pop();
  }
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 4) { std::fprintf(stderr, "usage: node_sim <temperature °C> <humidity %%> <rain ADC 0-1023>\n"); return 2; }
  setUno(std::strtof(argv[1], nullptr), std::strtof(argv[2], nullptr), std::atoi(argv[3]));
  std::snprintf(bootId, sizeof bootId, "%08x", static_cast<unsigned>(std::random_device{}()));
  std::thread(readStdin).detach();
  const uint32_t now0 = millisNow();
  sensor.update(decodeUno(unoBytes, sizeof unoBytes), now0);
  lastSampleMs = lastReportMs = now0;
  raise(Level::INFO, "BOOT", "firmware 1.0.0-sim", now0);
  std::fprintf(stderr, "[boot] %s sim, boot %s\n", NODE, bootId);
  for (;;) {
    const uint32_t start = millisNow();
    handleNetwork(start);
    handleCommands(start);
    sampleUno(start);
    safety.tick(start, sensor.valid(start), up());
    drainSafetyEvents(start);
    writeOutputs(start);
    report(start);
    sendKept(start);
    const uint32_t took = millisNow() - start;
    if (took > maxLoopMs) maxLoopMs = took;
    std::this_thread::sleep_for(std::chrono::milliseconds(5));
  }
}
