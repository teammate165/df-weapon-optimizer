// Search-scope accounting for Exact ordinary
// (docs/optimization/pruning_proofs.md#search-scope-accounting).
//
// Every removal of a legal attachment or tuning choice from the Exact ordinary
// search domain records one of these reasons in `solver.domain_reductions`.
// Each reason names the proof or the request field that justifies it. The
// oracle (tests/exact_ordinary_native_oracle.mjs) fails on any other reason, so
// a new removal must be proven and listed here first. A removal the solver
// cannot attribute is reported as `unexplained`, which is never allowed.
// Counts are choices (path|item variables) for mount reasons, cut assignments
// for `interchangeable_patch_slots` and the two patch-package reasons, and
// layout controls for tuning reasons.
export const DOMAIN_REDUCTION_REASONS = Object.freeze({
  request_forbidden: 'request.forbidden_item_ids',
  request_lock: 'request.fixed: a locked slot keeps only its locked item',
  hidden_item: 'shop.hiddenItemIds: not sold in Detonation',
  unpriced_item: 'no finite non-negative price in this mode, so it cannot be bought',
  excluded_accessory: 'automatic-search policy, sockets 10/31/36/45 (equivalent_attachment_groups.md#published-follow-up-accessory-exclusions-and-magwell-groups-2026-11-17)',
  excluded_bipod_grip: 'automatic-search policy, Collapsible Bipod Grip (equivalent_attachment_groups.md#published-follow-up-accessory-exclusions-and-magwell-groups-2026-11-17)',
  same_price_sight_magwell: 'pruning_proofs.md#category-specific-ordinary-phases (same-price sight and magwell groups)',
  partition: 'pruning_proofs.md#search-scope-accounting (disjoint cover checked by validateExactMountPartitions)',
  occupancy_conflict: 'pruning_proofs.md#search-scope-accounting (extra occupancy against a required partition item)',
  equivalent_cover: 'pruning_proofs.md#search-scope-accounting (strictly costlier cover with the same program and legality)',
  interchangeable_patch_slots: 'pruning_proofs.md#interchangeable-patch-slots',
  equal_patch_packages: 'pruning_proofs.md#patch-packages (layer 1: equal patch totals, cheaper or smaller key kept)',
  dominated_patch_packages: 'pruning_proofs.md#patch-packages (layer 3: declared stat directions, tools/stat_directions.mjs)',
  optic_only_tuning: 'pruning_proofs.md#exact-ties (optic-only controls keep the first ordered position)',
  aim_offset_tuning: 'pruning_proofs.md#exact-ties (Ash-12 aim-offset control keeps the first ordered position)',
  inert_tuning: 'pruning_proofs.md#exact-ties (inert controls keep the first ordered position)',
  handling_tuning: 'pruning_proofs.md#exact-ties (handling dominance keeps the first extreme position)',
  stat_dominated_tuning: 'pruning_proofs.md#exact-ties (stat dominance keeps the first extreme position)',
});

export function zeroRestrictions(restrictions) {
  let count = 0;
  for (const value of restrictions.values()) if (value === 0) count++;
  return count;
}

export function addDomainReduction(target, reason, count) {
  if (count > 0) target[reason] = (target[reason] ?? 0) + count;
  else if (count < 0) target.unexplained = (target.unexplained ?? 0) - count;
  return target;
}

export function mergeDomainReductions(...sources) {
  const result = {};
  for (const source of sources) {
    for (const [reason, count] of Object.entries(source ?? {})) addDomainReduction(result, reason, count);
  }
  return result;
}
