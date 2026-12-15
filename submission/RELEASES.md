# Releases

| Product | Version | Run | Time (UTC) | Commit | Notes |
|---|---|---|---|---|---|
| Halden Trail desk | v1 | local practice `run-exam` | 2026-12-14 | dev (no git remote yet) | First release. Rules R1-R12. $250 approval limit. |
| Halden Trail desk | v2 | local practice `run-exam` | 2026-12-14 | dev (no git remote yet) | Holiday policy. 45-day window for Nov 15-Dec 31 delivery orders. +10% late credit after $8 label fee. Approval limit $150. Reported live with report_change_live. |

Evidence: `data/ledger.jsonl` carries one `release` row per release with
order_id, product_id, version and change flag. `submission/RESULTS.md`
carries the check list that gated each release (smoke gate in
`harness/server.mjs`, full exam in `local-sim/simhours-self.mjs`).

Gap, stated plainly: no product git repository exists yet, so there is no
commit SHA to name. The Saturday code submission needs one repository per
product with commits that name their issue and run. That is Friday work
(see DESIGN.md section 8). Do not claim a SHA that is not in a repo.
