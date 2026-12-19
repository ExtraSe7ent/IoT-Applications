import random, math, statistics as st
# ---------- filters (causal, one value in -> one value out) ----------
def f_none(xs): return list(xs)
def f_ma(xs, n=5):
    out = []
    for i in range(len(xs)): w = xs[max(0, i - n + 1):i + 1]; out.append(sum(w) / len(w))
    return out
def f_ema(xs, a=0.3):
    out, y = [], None
    for x in xs: y = x if y is None else a * x + (1 - a) * y; out.append(y)
    return out
def f_med(xs, n=5):
    return [st.median(xs[max(0, i - n + 1):i + 1]) for i in range(len(xs))]
def f_kalman(xs, q=0.02, r=0.35):
    # random-walk model; r = variance of a uniform 1-unit quantizer (1/12) + sensor noise
    out, x, p = [], None, 1.0
    for z in xs:
        if x is None: x = z; out.append(x); continue
        p += q; k = p / (p + r); x += k * (z - x); p *= (1 - k); out.append(x)
    return out
FILTERS = {'Không lọc': f_none, 'Trung bình trượt 5': f_ma, 'EMA α=0.3': f_ema,
           'Trung vị 5': f_med, 'Kalman 1-D': f_kalman}

# ---------- spike detectors: return list of bool (True = SUSPECT) ----------
def d_fixed(xs, lim=10):
    out, last = [], None
    for x in xs:
        bad = last is not None and abs(x - last) > lim
        out.append(bad)
        if not bad: last = x
    return out
def d_hampel(xs, n=5, k=3, floor=0.0, confirm=False):
    """Compare each sample with the median of the previous n GOOD samples.
    floor: minimum threshold (sensor resolution guard). confirm: two consecutive
    deviating samples that agree with each other are a real level shift."""
    out, good, pend = [], [], None
    for x in xs:
        if len(good) < 3: out.append(False); good.append(x); continue
        w = good[-n:]; m = st.median(w)
        mad = st.median([abs(v - m) for v in w])
        thr = max(k * 1.4826 * mad, floor)
        bad = abs(x - m) > thr
        if bad and confirm and pend is not None and abs(x - pend) <= floor / 2:
            bad = False; good.append(pend)          # level shift confirmed: keep both samples
        pend = x if bad else None
        out.append(bad)
        if not bad: good.append(x)
    return out

def quant(v): return float(round(v))

def quant(v): return float(round(v))
def changes(ys, step=1.0):  # how often the value shown to people (rounded) changes
    shown = [round(y / step) for y in ys]; return sum(a != b for a, b in zip(shown, shown[1:]))
