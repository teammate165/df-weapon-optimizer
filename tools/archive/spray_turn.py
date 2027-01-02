"""Camera turn and red spots of one spray from a range recording; ring.py then replaces the spots by the sight ring. Needs OpenCV. args: clip first_shot_ms tag"""
import sys, json, subprocess, numpy as np, cv2
sys.path.insert(0, 'tools'); import kick_rows as K
cv2.setNumThreads(1); clip, t0, tag = sys.argv[1], float(sys.argv[2]), sys.argv[3]; F = 1205.
v = f'E:/Radeon ReLive/Delta Force/Delta Force {clip}.mp4'; W, H, X, Y = 1300, 560, 310, 20; a = t0 / 1000 - .3; B = K.BOX
def grab(vf, pix, shape): return np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-threads', '1', '-ss', f'{a:.4f}', '-i', v, '-t', '3.7', '-vf', vf, '-f', 'rawvideo', '-pix_fmt', pix, '-'], capture_output=True).stdout, np.uint8).reshape((-1,) + shape)
fr = grab(f'fps=30,crop={W}:{H}:{X}:{Y}', 'gray', (H, W))
C = np.array([960. - X, 540. - Y]); mask = np.full((H, W), 255, np.uint8); mask[425:, 450:850] = 0; mask[:240, :140] = 0
sift, cl = cv2.SIFT_create(1200, contrastThreshold=.012), cv2.createCLAHE(4, (8, 8)); k0, d0 = sift.detectAndCompute(cl.apply(fr[5]), mask)
def rot(p, y, r): cp, sp, cy, sy, cr, sr = np.cos(p), np.sin(p), np.cos(y), np.sin(y), np.cos(r), np.sin(r); return np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
def solve(a, b, x):
    a, b, x = a - C, b - C, x.copy(); rays = np.c_[a / F, np.ones(len(a))]
    def res(x): q = rays @ rot(*x).T; return q[:, :2] / q[:, 2:] * F - b
    for it in range(8):
        r = res(x); d = np.hypot(*r.T); keep = d < max(1.5, 2.5 * np.median(d)); J = np.zeros((2 * len(a), 3))
        for i in range(3): z = x.copy(); z[i] += 1e-5; J[:, i] = ((res(z) - r) / 1e-5).ravel()
        w = np.repeat(keep, 2); x -= np.linalg.lstsq(J[w], r.ravel()[w], rcond=None)[0]
    return x, keep.sum(), np.median(d[keep])
out = []
for f in fr:
    k1, d1 = sift.detectAndCompute(cl.apply(f), mask); m = [p for p, q in cv2.BFMatcher().knnMatch(d0, d1, k=2) if p.distance < .75 * q.distance]
    p, q = np.array([k0[z.queryIdx].pt for z in m]), np.array([k1[z.trainIdx].pt for z in m]); med = np.median(q - p, 0); x, n, e = solve(p, q, np.array([-med[1] / F, med[0] / F, 0])); out.append([-np.degrees(x[1]), -np.degrees(x[0]), np.degrees(x[2]), n, e])
out = np.array(out); box = grab(f'fps=60,crop={B}:{B}:{960-B//2}:{540-B//2}', 'rgb24', (B, B, 3)).astype(np.int16); last, dot = None, []
for f in box:
    ds = K.dots(f)
    if last is None and ds: last = min(ds, key=lambda d: np.hypot(*(d - B / 2)))
    near = [d for d in ds if np.hypot(*(d - last)) < 30] if last is not None else []
    if near: last = min(near, key=lambda d: np.hypot(*(d - last)))
    dot.append(last.tolist() if near else [float('nan')] * 2)
json.dump(dict(t=(np.arange(len(out)) * 1000 / 30 - 300).tolist(), turn=out[:, :2].tolist(), roll=out[:, 2].tolist(), err=out[:, 4].tolist(), tdot=(np.arange(len(dot)) * 1000 / 60 - 300).tolist(), dot=dot), open(f'.scratch/sim-player/clip/{tag}.json', 'w'))
print(tag, 'frames', len(out), 'median err %.2f worst %.2f' % (np.median(out[:, 4]), out[:, 4].max()), 'fewest', int(out[:, 3].min()), 'max up %.1f' % out[:, 1].max(), 'dot seen %.2f' % np.isfinite(np.array(dot)[:, 0]).mean())
