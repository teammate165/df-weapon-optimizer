//! What a slot can still add when it is open: per price level, the range of all its choices that cost at most that.
use crate::rows::Contrib;

/// Integer cost levels. Exact: every price and the budget are multiples of `step`. Quantized (when exact levels
/// would exceed `MAX_LEVELS`, as Operations prices do): a price counts as `floor(price / step)` levels, which never
/// exceeds its true cost, so tables stay a relaxation and level sums stay lower bounds of true costs.
#[derive(Clone, Copy, Debug)]
pub struct Levels {
    pub step: f64,
    pub count: usize,
    pub exact: bool,
}

const MAX_LEVELS: u64 = 4096;

const QUANTIZED_LEVELS: u64 = 256;

impl Levels {
    pub fn new(prices: impl Iterator<Item = f64>, budget: f64) -> Result<Levels, String> {
        let gcd = |mut a: u64, mut b: u64| { while b > 0 { (a, b) = (b, a % b); } a };
        let mut step = 0;
        for c in prices.chain([budget]) {
            if !(c >= 0.0 && c.fract() == 0.0 && c < 1e15) { return Err("unsupported: fractional, negative or huge prices".into()); }
            step = gcd(step, c as u64);
        }
        let exact = budget as u64 / step.max(1) < MAX_LEVELS;
        let step = if exact { step.max(1) } else { (budget as u64).div_ceil(QUANTIZED_LEVELS).max(1) };
        Ok(Levels { step: step as f64, count: (budget as u64 / step) as usize + 1, exact })
    }

    /// The level of a price (exact, or rounded down).
    pub fn of(&self, cost: f64) -> usize {
        if self.exact { (cost / self.step).round() as usize } else { (cost as u64 / self.step as u64) as usize }
    }
}

/// A set of cost levels.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bits(pub Vec<u64>);

impl Bits {
    pub fn clear_above(&mut self, top: usize) {
        for (w, word) in self.0.iter_mut().enumerate() {
            if w > top / 64 {
                *word = 0;
            } else if w == top / 64 {
                *word &= u64::MAX >> (63 - top % 64);
            }
        }
    }

    pub fn new(n: usize) -> Bits {
        Bits(vec![0; n.div_ceil(64)])
    }
    pub fn set(&mut self, i: usize) {
        self.0[i / 64] |= 1 << (i % 64);
    }
    pub fn get(&self, i: usize) -> bool {
        self.0[i / 64] >> (i % 64) & 1 == 1
    }
    pub fn or(&mut self, o: &Bits) {
        for (a, b) in self.0.iter_mut().zip(&o.0) {
            *a |= b;
        }
    }
    /// {a + b ≤ limit}, a word at a time: each element a of `self` ORs `o` shifted up by a, and bits past `limit`
    /// are cleared at the end (the same set as testing every pair).
    pub fn minkowski(&self, o: &Bits, limit: usize) -> Bits {
        let words = self.0.len();
        let mut r = Bits(vec![0; words]);
        let top = limit.min(words * 64 - 1);
        let last = top / 64;
        for (wa, &bits) in self.0.iter().enumerate().take(last + 1) {
            let mut w = bits;
            while w != 0 {
                let a = wa * 64 + w.trailing_zeros() as usize;
                w &= w - 1;
                if a > top {
                    break;
                }
                let (shift_words, shift_bits) = (a / 64, (a % 64) as u32);
                // r[i] |= o[i - shift_words] << shift_bits | o[i - shift_words - 1] >> (64 - shift_bits)
                for i in shift_words..=last {
                    let j = i - shift_words;
                    let mut v = o.0.get(j).copied().unwrap_or(0) << shift_bits;
                    if shift_bits != 0 && j > 0 {
                        v |= o.0.get(j - 1).copied().unwrap_or(0) >> (64 - shift_bits);
                    }
                    r.0[i] |= v;
                }
            }
        }
        // Clear every bit above `top`.
        let keep = top % 64;
        if keep < 63 {
            r.0[last] &= (1u64 << (keep + 1)) - 1;
        }
        for w in r.0.iter_mut().skip(last + 1) {
            *w = 0;
        }
        r
    }

    /// The set elements in increasing order.
    pub fn iter(&self) -> impl Iterator<Item = usize> + '_ {
        Bits::iter_words(&self.0)
    }

    /// The set elements of a word slice in increasing order.
    pub fn iter_words(words: &[u64]) -> impl Iterator<Item = usize> + '_ {
        words.iter().enumerate().flat_map(|(i, &w)| {
            let mut w = w;
            std::iter::from_fn(move || {
                (w != 0).then(|| {
                    let b = w.trailing_zeros() as usize;
                    w &= w - 1;
                    i * 64 + b
                })
            })
        })
    }
    pub fn first(&self) -> Option<usize> {
        self.0.iter().enumerate().find(|(_, w)| **w != 0).map(|(i, w)| i * 64 + w.trailing_zeros() as usize)
    }
}

/// A summary table: per budget level, the hull of every completion costing at most that level, and the
/// reachable cost levels.
#[derive(Clone, Debug)]
pub struct Table {
    pub cells: Vec<Contrib>,
    pub costs: Bits,
}

impl Table {
    pub fn zero(levels: usize) -> Table {
        let mut costs = Bits::new(levels);
        costs.set(0);
        Table { cells: vec![Contrib::zero(); levels], costs }
    }

    /// One slot: empty, or one of these items, each at `cost` levels with its subtree's table (None: nothing below it).
    pub fn slot<'a>(levels: usize, items: impl Iterator<Item = (&'a Contrib, Option<&'a Table>, usize)>) -> Table {
        let mut t = Table::zero(levels);
        // What each level adds to the one below it: an item where it becomes affordable, and where its subtree's cell changes.
        let mut new: Vec<Option<Contrib>> = vec![None; levels];
        for (item, child, cost) in items {
            let mut add = |b: usize, c: Contrib| new[b] = Some(new[b].map_or(c, |x| x.hull(&c)));
            for b in cost..levels {
                let Some(child) = child else {
                    add(cost, *item);
                    t.costs.set(cost);
                    break;
                };
                let k = b - cost;
                if k == 0 || child.cells[k] != child.cells[k - 1] {
                    add(b, item.plus(&child.cells[k]));
                }
                if child.costs.get(k) {
                    t.costs.set(b);
                }
            }
        }
        let mut below = Contrib::zero();
        for (cell, new) in t.cells.iter_mut().zip(&new) {
            if let Some(c) = new { below = below.hull(c); }
            *cell = below;
        }
        t
    }

    /// Min-plus composition within one subtree: level b holds the hull over every split b1 + b2 ≤ b.
    /// Cells change only where a part becomes affordable, so a split whose two cells equal the previous split's is
    /// skipped: a hull is unchanged by repeating a member (2026-12-23: trying every pair took over 90% of an Operations preparation).
    pub fn compose(&self, o: &Table) -> Table {
        let n = self.cells.len();
        // First level after the run of equal cells holding b1; first level of the run holding b2.
        let mut end = vec![n; n];
        for b in (0..n - 1).rev() {
            end[b] = if self.cells[b] == self.cells[b + 1] { end[b + 1] } else { b + 1 };
        }
        let mut start = vec![0; n];
        for b in 1..n {
            start[b] = if o.cells[b] == o.cells[b - 1] { start[b - 1] } else { b };
        }
        let mut cells = Vec::with_capacity(n);
        for b in 0..n {
            let mut acc: Option<Contrib> = None;
            let mut b1 = 0;
            while b1 <= b {
                let c = self.cells[b1].plus(&o.cells[b - b1]);
                acc = Some(match acc {
                    None => c,
                    Some(a) => a.hull(&c),
                });
                b1 = end[b1].min(b - start[b - b1] + 1);
            }
            cells.push(acc.unwrap());
        }
        Table { cells, costs: self.costs.minkowski(&o.costs, n - 1) }
    }
}

#[cfg(test)]
mod tests {
    /// `Table::compose` skips repeated splits: same cells as the hull over every split.
    #[test]
    fn compose_equals_every_split() {
        let table = |seed: usize| {
            let items = (1..6usize).map(|k| {
                let mut item = Contrib::zero();
                item.add[k % SCORED] = Sum::term(-0.1 * (k * seed) as f64, 0.3 * k as f64);
                item.mains[0] = (-((k * seed % 7) as i64), (k * k) as i64);
                item.joint[0] = -0.7 * (k * seed % 5) as f64;
                (item, k * seed % 37)
            }).collect::<Vec<_>>();
            Table::slot(40, items.iter().map(|(item, cost)| (item, None, *cost)))
        };
        for (a, b) in [(3, 11), (5, 5), (17, 2), (8, 29)] {
            let (x, y) = (table(a), table(b));
            let fast = x.compose(&y);
            for level in 0..40 {
                let every = (1..=level).fold(x.cells[0].plus(&y.cells[level]), |h, i| h.hull(&x.cells[i].plus(&y.cells[level - i])));
                assert_eq!(fast.cells[level], every);
            }
        }
    }

    /// `Table::slot` keeps only the levels where something changes: same cells as every item, with its subtree, at every level.
    #[test]
    fn slot_equals_every_level() {
        let part = |x: f64, m: i64| { let mut c = Contrib::zero(); c.add[0] = Sum::term(x, x); c.mains[0] = (m, m); c };
        let (a, b, c) = (part(-0.3, 4), part(0.7, -9), part(-0.4, 2));
        let below = Table::slot(20, [(&a, None, 3), (&b, None, 11)].into_iter());
        let items = [(&c, Some(&below), 2), (&b, None, 7), (&a, Some(&below), 0)];
        let t = Table::slot(20, items.into_iter());
        for level in 0..20 {
            let every = items.iter().filter(|x| x.2 <= level).fold(Contrib::zero(), |h, x| h.hull(&x.1.map_or(*x.0, |t| x.0.plus(&t.cells[level - x.2]))));
            assert_eq!(t.cells[level], every);
            assert_eq!(t.costs.get(level), level == 0 || items.iter().any(|x| x.2 <= level && x.1.map_or(level == x.2, |t| t.costs.get(level - x.2))));
        }
    }

    use super::{Bits, Contrib, Table};
    use crate::expr::SCORED;
    use crate::interval::Sum;

    fn naive(x: &Bits, o: &Bits, limit: usize) -> Bits {
        let mut r = Bits::new(x.0.len() * 64);
        for a in 0..=limit {
            if !x.get(a) {
                continue;
            }
            for b in 0..=(limit - a) {
                if o.get(b) {
                    r.set(a + b);
                }
            }
        }
        r
    }

    #[test]
    fn minkowski_matches_pairwise() {
        // xorshift, so the test needs no dependency
        let mut seed = 0x9e3779b97f4a7c15u64;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed
        };
        for n in [1usize, 63, 64, 65, 127, 128, 200, 256, 1000] {
            for _ in 0..200 {
                let density = next() % 4;
                let mut x = Bits::new(n);
                let mut o = Bits::new(n);
                for i in 0..n {
                    if next() % (1 + density * 8) == 0 {
                        x.set(i);
                    }
                    if next() % (1 + density * 8) == 0 {
                        o.set(i);
                    }
                }
                let limit = (next() as usize) % n;
                assert_eq!(x.minkowski(&o, limit), naive(&x, &o, limit), "n {n} limit {limit}");
                assert_eq!(x.iter().collect::<Vec<_>>(), (0..x.0.len() * 64).filter(|&i| x.get(i)).collect::<Vec<_>>());
            }
        }
    }
}
