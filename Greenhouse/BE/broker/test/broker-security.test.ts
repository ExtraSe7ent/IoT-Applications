// Proves the broker refuses everything CONTRACT.md §2 does not allow (lab TH08).
// Needs the broker running: `npm run broker:up` from the repository root.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TLSSocket } from 'node:tls';
import mqtt, { type IClientOptions, type MqttClient } from 'mqtt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BROKER_DIR = fileURLToPath(new URL('..', import.meta.url));
const CA = readFileSync(join(BROKER_DIR, 'certs/ca.crt'));
const ACCOUNTS = Object.fromEntries(
  readFileSync(join(BROKER_DIR, 'secrets/accounts.env'), 'utf8')
    .split('\n')
    .filter((line) => line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
) as Record<string, string>;

const T = 'greenhouse/farmhouse-01';
const PORT = 8883;
const QUIET_MS = 1500; // how long we wait to be sure a message did NOT arrive

type Role = 'NODE' | 'SERVER' | 'MONITOR';
let seq = 0;

function account(role: Role): { username: string; password: string } {
  const username = ACCOUNTS[`${role}_USER`];
  const password = ACCOUNTS[`${role}_PASS`];
  if (!username || !password) throw new Error(`secrets/accounts.env has no ${role} account`);
  return { username, password };
}

function options(extra: Partial<IClientOptions> = {}): IClientOptions {
  return {
    protocol: 'mqtts',
    host: 'localhost',
    port: PORT,
    ca: CA,
    rejectUnauthorized: true,
    protocolVersion: 5,
    reconnectPeriod: 0,
    connectTimeout: 4000,
    clientId: `test-${process.pid}-${++seq}`,
    ...extra,
  };
}

function connect(opts: IClientOptions): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(opts);
    const fail = (err: Error) => {
      client.end(true);
      reject(err);
    };
    client.once('connect', () => resolve(client));
    client.once('error', fail);
    client.once('close', () => fail(new Error('connection closed before CONNACK')));
  });
}

const as = (role: Role, extra: Partial<IClientOptions> = {}) => connect(options({ ...account(role), ...extra }));

/** Resolves with the payloads seen on `topic` by `listener` during `ms`. */
function collect(listener: MqttClient, topic: string, ms = QUIET_MS): Promise<string[]> {
  const seen: string[] = [];
  const onMessage = (t: string, payload: Buffer) => {
    if (t === topic) seen.push(payload.toString());
  };
  listener.on('message', onMessage);
  return new Promise((resolve) =>
    setTimeout(() => {
      listener.off('message', onMessage);
      resolve(seen);
    }, ms),
  );
}

async function subscribe(client: MqttClient, topic: string): Promise<number> {
  const granted = await client.subscribeAsync(topic, { qos: 1 });
  const first = granted[0];
  if (!first) throw new Error('no SUBACK entry');
  return first.qos; // 0-2 granted, >= 0x80 refused
}

const open: MqttClient[] = [];
const track = (c: MqttClient) => (open.push(c), c);
let monitor: MqttClient;
let startedAt: string;

beforeAll(async () => {
  startedAt = new Date(Date.now() - 1000).toISOString();
  monitor = track(await as('MONITOR'));
  expect(await subscribe(monitor, 'greenhouse/#')).toBe(1);
});

afterAll(async () => {
  await Promise.all(open.map((c) => c.endAsync(true)));
});

describe('transport: TLS only, verified by our CA and host name', () => {
  it('serves only one listener, on 8883, and Docker publishes only 8883', () => {
    const conf = readFileSync(join(BROKER_DIR, 'config/mosquitto.conf'), 'utf8');
    expect(conf.match(/^listener\s+/gm)).toEqual(['listener ']);
    expect(conf).toMatch(/^listener 8883$/m);
    const ports = execFileSync('docker', ['port', 'gh-new-broker'], { encoding: 'utf8' });
    expect(ports.trim().split('\n').every((line) => line.startsWith('8883/tcp'))).toBe(true);
  });

  it('negotiates TLS 1.2 or newer', async () => {
    const client = track(await as('MONITOR'));
    const socket = client.stream as unknown as TLSSocket;
    expect(['TLSv1.2', 'TLSv1.3']).toContain(socket.getProtocol());
  });

  it('refuses plain MQTT on the TLS port', async () => {
    await expect(connect(options({ ...account('MONITOR'), protocol: 'mqtt' }))).rejects.toThrow();
  });

  it('a client trusting a different CA refuses the broker (no man-in-the-middle with a fake CA)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rogue-ca-'));
    try {
      execFileSync('openssl', [
        'req', '-x509', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes',
        '-keyout', join(dir, 'ca.key'), '-out', join(dir, 'ca.crt'), '-days', '1', '-subj', '/CN=Rogue CA',
      ], { stdio: 'ignore' });
      const rogue = readFileSync(join(dir, 'ca.crt'));
      await expect(connect(options({ ...account('MONITOR'), ca: rogue }))).rejects.toThrow(
        /self[- ]signed|unable to verify|certificate/i,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses when the broker name is not one the certificate was issued for', async () => {
    await expect(
      connect(options({ ...account('MONITOR'), host: '127.0.0.1', servername: 'attacker.example' })),
    ).rejects.toThrow(/altname|does not match|hostname/i);
  });
});

describe('authentication', () => {
  it('refuses anonymous clients', async () => {
    await expect(connect(options())).rejects.toThrow(/not authori[sz]ed|bad user name or password/i);
  });

  it('refuses a wrong password', async () => {
    const { username } = account('NODE');
    await expect(connect(options({ username, password: 'wrong-password' }))).rejects.toThrow(
      /not authori[sz]ed|bad user name or password/i,
    );
  });

  it('refuses an unknown user', async () => {
    await expect(connect(options({ username: 'intruder', password: 'x' }))).rejects.toThrow(
      /not authori[sz]ed|bad user name or password/i,
    );
  });
});

describe('authorisation (ACL): each account can do only its own job', () => {
  it('the Node can report telemetry, and the server and monitor receive it', async () => {
    const node = track(await as('NODE'));
    const server = track(await as('SERVER'));
    expect(await subscribe(server, `${T}/telemetry`)).toBe(1);
    const seenByServer = collect(server, `${T}/telemetry`);
    const seenByMonitor = collect(monitor, `${T}/telemetry`);
    await node.publishAsync(`${T}/telemetry`, '{"ok":1}', { qos: 1 });
    expect(await seenByServer).toContain('{"ok":1}');
    expect(await seenByMonitor).toContain('{"ok":1}');
  });

  it('only the server can send a command, and the Node receives it', async () => {
    const node = track(await as('NODE'));
    const server = track(await as('SERVER'));
    expect(await subscribe(node, `${T}/cmd`)).toBe(1);
    const seen = collect(node, `${T}/cmd`);
    await server.publishAsync(`${T}/cmd`, '{"cmd":"from-server"}', { qos: 1 });
    expect(await seen).toContain('{"cmd":"from-server"}');
  });

  it('a stolen Node account cannot send commands', async () => {
    const node = track(await as('NODE'));
    const seen = collect(monitor, `${T}/cmd`);
    await node.publishAsync(`${T}/cmd`, '{"cmd":"forged-by-node"}', { qos: 1 }).catch(() => undefined);
    expect(await seen).not.toContain('{"cmd":"forged-by-node"}');
  });

  it('the Node receives nothing outside its own command topic, even with a wildcard subscription', async () => {
    // Mosquitto grants the SUBSCRIBE itself and filters each message on delivery
    // against the read ACL, so what must be proven is that nothing is delivered.
    const node = track(await as('NODE'));
    const other = track(await as('NODE'));
    const server = track(await as('SERVER'));
    await subscribe(node, 'greenhouse/#');
    const seen: string[] = [];
    node.on('message', (topic) => seen.push(topic));
    await server.publishAsync('greenhouse/farmhouse-02/cmd', '{"cmd":"for-another-node"}', { qos: 1 });
    await other.publishAsync(`${T}/telemetry`, '{"t":1}', { qos: 1 });
    await other.publishAsync(`${T}/event`, '{"e":1}', { qos: 1 });
    await server.publishAsync(`${T}/cmd`, '{"cmd":"mine"}', { qos: 1 });
    await new Promise((r) => setTimeout(r, QUIET_MS));
    expect(seen).toEqual([`${T}/cmd`]);
  });

  it('the server cannot forge readings', async () => {
    const server = track(await as('SERVER'));
    const seen = collect(monitor, `${T}/telemetry`);
    await server.publishAsync(`${T}/telemetry`, '{"forged":"by-server"}', { qos: 1 }).catch(() => undefined);
    expect(await seen).not.toContain('{"forged":"by-server"}');
  });

  it('the monitor account cannot publish anything', async () => {
    const spy = track(await as('MONITOR'));
    const seen = collect(monitor, `${T}/cmd`);
    await spy.publishAsync(`${T}/cmd`, '{"cmd":"from-monitor"}', { qos: 1 }).catch(() => undefined);
    expect(await seen).not.toContain('{"cmd":"from-monitor"}');
  });

  it('the Node may leave a Last Will on its status topic but not on the command topic', async () => {
    const good = track(await as('NODE', { will: { topic: `${T}/status`, payload: Buffer.from('{"v":1,"state":"OFFLINE"}'), qos: 1, retain: true } })); // contract-valid: it may stay retained on the real topic
    expect(good.connected).toBe(true);
    const seen = collect(monitor, `${T}/cmd`);
    const sneaky = await as('NODE', { will: { topic: `${T}/cmd`, payload: Buffer.from('{"cmd":"via-will"}'), qos: 1, retain: false } })
      .then((c) => (c.stream.destroy(), c)) // drop the socket so the will would fire
      .catch(() => null);
    if (sneaky) track(sneaky);
    expect(await seen).not.toContain('{"cmd":"via-will"}');
  });
});

describe('abuse limits and audit trail', () => {
  it('drops a message larger than 16 KB', async () => {
    const node = track(await as('NODE'));
    const big = 'x'.repeat(20_000);
    const seen = collect(monitor, `${T}/event`);
    await node.publishAsync(`${T}/event`, big, { qos: 1 }).catch(() => undefined);
    expect((await seen).some((p) => p.length === big.length)).toBe(false);
  });

  it('logs refused logins and refused publishes', () => {
    const log = execFileSync('docker', ['logs', '--since', startedAt, 'gh-new-broker'], { encoding: 'utf8' });
    expect(log).toMatch(/not authori[sz]ed/i);
    expect(log).toMatch(/denied publish/i);
  });
});
