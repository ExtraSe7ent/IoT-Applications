"""Scenario run at the real system period (5 s) through the contract pipeline:
range check -> spike detector -> filter.  Humidity only (temperature was flat 25.0 °C)."""
import csv, sys, random, math, statistics as st
from study_lib import f_none, f_ma, f_ema, f_med, f_kalman, d_fixed, d_hampel, quant, changes
random.seed(11)
P = 5.0
rows = sorted((r for r in csv.DictReader(open(sys.argv[1])) if r['boot_id'] == '79b3f79f' and r['period_s'] != ''),  # live readings only, no replays
              key=lambda r: int(r['ts_ms']))
# resample the 2 s real series to 5 s by nearest sample
t0 = int(rows[0]['ts_ms']); real = []; nxt = t0
for r in rows:
    if int(r['ts_ms']) >= nxt: real.append(float(r['humidity'])); nxt += int(P * 1000)
LO, HI = 20, 90
def in_range(x): return LO <= x <= HI

def step(n=80, start=20, base=64.0, rise=15.0, tau=8.0):
    tr, me = [], []
    for i in range(n):
        t = (i - start) * P; y = base + (rise * (1 - math.exp(-t / tau)) if t > 0 else 0)
        tr.append(y); me.append(quant(y + random.gauss(0, 0.3)))
    return tr, me
def faults(xs):
    xs = list(xs); bad = set(); i = 5
    while i < len(xs) - 3:
        if random.random() < 0.03:
            n = random.choice([1, 1, 1, 2])
            for j in range(n):
                xs[i + j] = min(HI, max(LO, xs[i + j] + random.choice([-30, -18, -10, 12, 20]) + random.randint(-3, 3))); bad.add(i + j)
            i += n
        i += 1
    return xs, bad
def pipeline(det, xs):
    flags = [False] * len(xs); idx = [i for i, x in enumerate(xs) if in_range(x)]
    sub = det([xs[i] for i in idx])
    for i, f in zip(idx, sub): flags[i] = f
    for i, x in enumerate(xs):
        if not in_range(x): flags[i] = True
    return flags
def lockout(flags, start):
    run = 0
    for f in flags[start:]:
        if f: run += 1
        elif run: break
    return run * P

dets = {'Cố định: lệch >10 %RH so với mẫu tốt trước': lambda x: d_fixed(x, 10),
        'Hampel k=3, không sàn': lambda x: d_hampel(x),
        'Hampel k=3, sàn 4 %RH': lambda x: d_hampel(x, floor=4),
        'Hampel k=3, sàn 4 %RH + xác nhận 2 mẫu': lambda x: d_hampel(x, floor=4, confirm=True)}
print(f"Dữ liệu thật lấy lại theo chu kỳ 5 s: {len(real)} mẫu\n")
print("=== Bộ phát hiện (sau kiểm tra dải 20–90 %RH) ===")
for name, d in dets.items():
    fp_real = sum(pipeline(d, real))
    hit = tot = fp = 0
    for _ in range(300):
        xs, bad = faults(real); fl = pipeline(d, xs)
        hit += sum(fl[i] for i in bad); tot += len(bad); fp += sum(f for i, f in enumerate(fl) if i not in bad)
    res = []
    for rise, tau in ((15, 8), (25, 6), (-20, 10)):
        tr, me = step(rise=rise, tau=tau); fl = pipeline(d, me)
        res.append(f"{rise:+d}%/τ{tau}s: {lockout(fl, 20):.0f}s")
    print(f"- {name}\n    báo nhầm trên dữ liệu thật {fp_real}/{len(real)} | bắt lỗi {100*hit/tot:.1f}% | "
          f"báo nhầm khi có lỗi {fp/300:.2f}/lượt | thời gian bị chặn khi thay đổi thật: {', '.join(res)}")

print("\n=== Bộ lọc (đầu vào: mẫu GOOD từ 'sàn 4 + xác nhận') ===")
FILTERS = {'Không lọc': f_none, 'Trung bình trượt 5': f_ma, 'EMA α=0.3': f_ema, 'Trung vị 5': f_med, 'Kalman 1-D': f_kalman}
det = dets['Hampel k=3, sàn 4 %RH + xác nhận 2 mẫu']
hdr = f"{'':20}{'đổi số/giờ':>11}{'t90 +15%':>10}{'t90 −20%':>10}{'RMSE bước':>11}{'RMSE nền':>10}{'phân giải':>11}"
print(hdr)
for name, f in FILTERS.items():
    ys = f(real); per_h = changes(ys) / (len(real) * P / 3600)
    out = []
    for rise, tau in ((15, 8), (-20, 10)):
        t90s, rm = [], []
        for _ in range(100):
            tr, me = step(rise=rise, tau=tau); fl = pipeline(det, me)
            g = [(t, x) for t, x, b in zip(tr, me, fl) if not b]; y = f([x for _, x in g]); tg = [t for t, _ in g]
            tgt = tg[0] + 0.9 * (tg[-1] - tg[0]); s = 20
            k = next((i for i in range(s, len(y)) if (y[i] - tgt) * (1 if rise > 0 else -1) >= 0), None)
            t90s.append((k - s) * P if k is not None else float('nan'))
            rm.append(math.sqrt(sum((a - b) ** 2 for a, b in zip(y, tg)) / len(tg)))
        out.append((st.median(t90s), st.mean(rm)))
    # noise floor accuracy: flat truth 64.6 quantized with noise
    errs = []
    for _ in range(100):
        tr = 64.4; me = [quant(tr + random.gauss(0, 0.4)) for _ in range(60)]
        y = f(me)[10:]; errs.append(math.sqrt(sum((v - tr) ** 2 for v in y) / len(y)))
    res = 'liên tục' if name in ('Trung bình trượt 5', 'EMA α=0.3', 'Kalman 1-D') else 'bước 1 %RH'
    print(f"{name:20}{per_h:11.0f}{out[0][0]:9.0f}s{out[1][0]:9.0f}s{out[0][1]:11.2f}{st.mean(errs):10.2f}{res:>11}")

print("\n=== Lỗi 3 %RH lọt qua bước 1 (dữ liệu thật): độ lệch tối đa của đầu ra bộ lọc ===")
random.seed(3)
for name, f in FILTERS.items():
    base = f(real); worst = 0
    for _ in range(300):
        xs = list(real); i = random.randrange(10, len(xs) - 2); xs[i] += random.choice([-3, 3])
        worst = max(worst, max(abs(a - b) for a, b in zip(base, f(xs))))
    print(f"{name:20}{worst:6.2f}")
