"""After a confirmed level shift: keep the old history (A, contract v1) or restart it
from the two confirming samples (B)? Same data and faults as study.py.
Run: python3 level_shift_check.py old-db-readings.csv"""
import csv, math, random, statistics as st, sys
from study_lib import quant

def detect(xs, restart, n=5, k=3, floor=4.0):
    out, good, pend = [], [], None
    for x in xs:
        if len(good) < 3:
            out.append(False); good.append(x); continue
        w = good[-n:]; m = st.median(w); mad = st.median([abs(v - m) for v in w])
        bad = abs(x - m) > max(k * 1.4826 * mad, floor)
        if bad and pend is not None and abs(x - pend) <= floor / 2:
            bad = False; good = [pend] if restart else good + [pend]
        pend = x if bad else None
        out.append(bad)
        if not bad: good.append(x)
    return out

rows = sorted((r for r in csv.DictReader(open(sys.argv[1])) if r['boot_id'] == '79b3f79f' and r['period_s']), key=lambda r: int(r['ts_ms']))
real, nxt = [], int(rows[0]['ts_ms'])
for r in rows:
    if int(r['ts_ms']) >= nxt: real.append(float(r['humidity'])); nxt += 5000

for name, restart in (('A giữ lịch sử cũ', False), ('B bắt đầu lại từ 2 mẫu mới', True)):
    random.seed(11); fp = sum(detect(real, restart)); hit = tot = false = 0
    for _ in range(2000):
        xs, bad, i = list(real), set(), 5
        while i < len(xs) - 3:
            if random.random() < 0.03:
                for j in range(random.choice([1, 1, 1, 2])):
                    xs[i + j] = min(95, max(5, xs[i + j] + random.choice([-30, -18, -10, 12, 20]) + random.randint(-3, 3))); bad.add(i + j)
                i += 2
            i += 1
        fl = detect(xs, restart); hit += sum(fl[i] for i in bad); tot += len(bad)
        false += sum(f for i, f in enumerate(fl) if i not in bad)
    res = []
    for rise, tau in ((15, 8), (25, 6), (-20, 10)):
        c = []
        for _ in range(500):
            me = [quant(64 + (rise * (1 - math.exp(-(i - 20) * 5 / tau)) if i > 20 else 0) + random.gauss(0, .3)) for i in range(80)]
            c.append(sum(detect(me, restart)[20:]))
        res.append(f"{rise:+d}%: {st.mean(c):.2f}")
    print(f"{name}: báo nhầm dữ liệu thật {fp}/{len(real)} | bắt lỗi {100*hit/tot:.1f}% | mẫu tốt bị loại/lượt {false/2000:.2f} | mẫu thật bị loại khi thay đổi: {', '.join(res)}")
