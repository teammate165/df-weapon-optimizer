//! Finders: they look for a real build where the bounds point. What they bring is scored exactly; finding none says nothing.
use crate::bounds::Evaluator;
use crate::differ::Apart;
use crate::legal::{Session, UNDECIDED};
use crate::nodes::Bounder;
use crate::priced::{banned, Ask, Priced, LOOK, NODE};
use crate::search::Space;
use crate::tune::{polish, Row};
use std::sync::Arc;

/// The least relative gain a trade's finder tunes for: speed only.
const STEP: f64 = 0.001;

/// Looks for a build at a trade's goal (`Evaluator::best_so_far`).
pub struct Finder<'a> {
    space: &'a Space<'a>,
    b: &'a Bounder,
    apart: Option<Arc<Apart>>,
    priced: Priced,
    s: Session<'a>,
    /// Partial builds it may still look at.
    left: u64,
}

impl<'a> Finder<'a> {
    /// Partial builds per core of a search, and from an empty weapon.
    pub const PER_CORE: u64 = 60;
    pub const FROM_ROOT: u64 = 300;

    pub fn new(space: &'a Space<'a>, b: &'a Bounder, apart: Option<Arc<Apart>>) -> Finder<'a> {
        Finder { space, b, apart, priced: Priced::new(space.p, b, space.legality), s: space.legality.session(), left: 0 }
    }

    /// The first build found among the completions of `assign`, along the priced bound's best mix.
    pub fn look(&mut self, assign: &[u16], ban: &[u64], most: u64, over: &dyn Fn() -> bool) -> Result<Option<Row>, String> {
        self.left = most;
        self.better(&mut assign.to_vec(), ban, over)
    }

    fn better(&mut self, at: &mut [u16], ban: &[u64], over: &dyn Fn() -> bool) -> Result<Option<Row>, String> {
        let (space, b) = (self.space, self.b);
        let e: &Evaluator = &b.eval;
        let cost = space.cost(at);
        if self.left == 0 || !(cost <= b.spend()) || over() || self.apart.as_ref().is_some_and(|a| !a.reaches(at)) {
            return Ok(None);
        }
        self.s.set(at);
        if !self.s.possible() {
            return Ok(None);
        }
        self.left -= 1;
        let mut ban = ban.to_vec();
        let next = at.iter().position(|&c| c == UNDECIDED);
        let ask = Ask { cap: e.limits.recoil_max, ..Ask::default() };
        if self.priced.refutes(space.p, b, &mut self.s, cost, ask, &mut ban, if next.is_some() { NODE } else { LOOK }) == Some(true) {
            return Ok(None);
        }
        let Some(g) = next else {
            let config = space.config(at);
            let Ok((mounted, _)) = space.p.graph.mount(&space.p.model.mounts, &config) else { return Ok(None) };
            let (Some(goal), Some(cap)) = (&e.best_so_far, e.limits.recoil_max) else { return Ok(None) };
            return polish(space.p, b, &config, &mounted, cost, &self.priced.sliders, goal.wanted(cost) * (1.0 - STEP), cap);
        };
        // The parts of the bound's best mix first; what no part has is the empty slot's share.
        let mut order: Vec<(f64, usize)> = (0..=space.legality.groups[g].choices.len()).map(|c| (0.0, c)).collect();
        order[0].0 = 1.0;
        for &(_, c, share) in self.priced.lean.iter().filter(|x| x.0 == g) {
            order[0].0 -= share;
            order[c].0 += share;
        }
        order.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (_, c) in order.into_iter().filter(|x| !banned(&ban, g, x.1)) {
            at[g] = c as u16;
            let found = self.better(at, &ban, over)?;
            at[g] = UNDECIDED;
            if found.is_some() {
                return Ok(found);
            }
        }
        Ok(None)
    }
}
