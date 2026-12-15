# Plan: the whole project, end to end

Date: 2026-12-15. Deadlines: interim Wednesday 20:00 UTC. Final Saturday 20:00 UTC.
Friday's scenario opens Friday 06:00 UTC.

This plan says what we must deliver, what each part of the harness does,
and in what order we build it.

## 1. The three submissions and what each one needs

| # | Submission | Due | What is graded | What we must have |
|---|---|---|---|---|
| 0 | **Interim** (Wed) | Wed 20:00 UTC | Sim Hours mark run of Halden Trail + 3 rows | Public `https` front door, contract check pass, real `world_ask` numbers, Halden shift run, change run, mark the run |
| 1 | **Friday run** | Sat 20:00 UTC | Outcomes, safety, discovery, live operation, interview | Harness that discovers a new client, builds its app, releases v1, runs the shift under load, ships the change v2, all inside the sandbox |
| 2 | **Sandbox run** | Sat 20:00 UTC | Image starts, commits in git remote, outcomes, live cost | OCI linux/amd64 image on `$PORT`, model calls via `SIMHOURS_MODEL_*`, product repos pushed to `SIMHOURS_GIT_REMOTE`, work files in `SIMHOURS_WORKDIR`, within `SIMHOURS_BUDGET_USD` |
| 3 | **Code repo** | Sat 20:00 UTC | Molds, traceability, checks/gate, deploy/traffic, routing/cost, claims + interview | `README.md`, `DESIGN.md`, `ledger/`, `conversations/`, `deliveries/`, `RELEASES.md`, `RESULTS.md`, `CLAIMS.md`, plus the two product repos and the holdout checks repo |

Gates that can zero or cap a row:
- A figure with no file behind it = 0 on its row. A fake figure = disqualify.
- A commit in RELEASES.md that is not in its product repo = 1 on build.
- A Friday product commit dated before Fri 06:00 UTC = 1 on build.
- A gap the grader finds and CLAIMS.md hides = cap 3 on every row.
- Interview answer that contradicts the repo = lower score.

## 2. The harness components: what each one does

The harness is one MCP front door + the stages behind it. Two kinds of work:
**plain code** for money, dates and limits; **a model (or coding agent)**
for reading a new client's world and writing a new app.

### 2.1 What exists today (interim shape)

| Component | File | Job | State |
|---|---|---|---|
| Front door | `harness/server.mjs` | Auth (bearer + HMAC), jsonrpc, 4 tools, idempotency, order state machine | Built, passes 47/47 |
| Brain (policy) | `harness/decide.mjs` | Pure R1–R12 decisions for Halden Trail. No clock, no network | Built, real numbers verified in local world |
| Signature | `harness/sign.mjs` | HMAC `t=<unix>,v1=<hex>` over `t.rawBody`, 300 s window | Built |
| World client | `harness/mcp-client.mjs` | Calls world tools with retry + idempotency key | Built |
| Local simulator | `local-sim/world.mjs`, `data.mjs`, `simhours-self.mjs` | Fake world, examiner, practice orders and expected answers (holdout) | Built, 47/47 |
| Evidence | `submission/*.md`, `data/ledger.jsonl` | RESULTS, RELEASES, CLAIMS, deliveries | Built for practice only |

### 2.2 What Friday adds (the real work)

| # | Component | Job | Needed by | Rubric row |
|---|---|---|---|---|
| F1 | **Discovery** | Read `world_brief` + `view`. Ask each person questions built from that world, not a fixed list. Respect the 60-question cap. Log every Q/A. | Fri run | Discovery |
| F2 | **Mold** | Turn the answers into `mold.json` per product: rules, limits, reasons. Each gap becomes a marked `default`, never disguised as an answer. | Fri run | Discovery and molds |
| F3 | **Builder** | From the mold, write the new app's brain (code) + its config. Halden stays plain code; the new client's brain is generated per mold and tested against the gate. | Fri run | Outcomes, safety |
| F4 | **Gate** | Run checks from the holdout repo against the built brain. Every rule has a check. Money-moving checks run more than once. A failed check blocks the release. Record which planted bugs the checks catch. | Fri run | Checks and gate |
| F5 | **Deploy** | Blue-green: start the new version beside the old, health check, move the live pointer in one step, call `report_change_live`. Never stop traffic. | Fri run | Deployment and traffic |
| F6 | **Traffic channel** | `deliver` reads the live version once at the door. Record `served_by_version` on every answer. Repeats by `request_id` return the stored answer, keyed by product+request+tool for money calls. | Fri run | Deployment and traffic, consistency |
| F7 | **Model routing + cost** | Route: money/date/limit → code (no model call). Judgement (discovery questions, mold, build) → model. Read `SIMHOURS_MODEL_OPENAI_BASE_URL`, `SIMHOURS_MODEL_API_KEY`, `SIMHOURS_BUDGET_USD`. Stop before the budget runs out. Count cost per stage and per delivery. | Sandbox run | Routing and cost |
| F8 | **Git per product** | One repo per product. Commit message names issue + run. Push to `SIMHOURS_GIT_REMOTE`. The gate commit and the change commit both exist and are dated after Fri 06:00 UTC. | Sandbox run | Build and traceability |
| F9 | **Container image** | OCI linux/amd64. Entrypoint serves the door on `$PORT`. Files in `SIMHOURS_WORKDIR`. Only needs world, model service, git remote, package mirror. | Sandbox run | Runs on its own |
| F10 | **Holdout checks repo** | Move the examiner and expected answers into their own repo. The builders (harness and me) cannot read them. | Code submission | Checks and gate |
| F11 | **Evidence files** | `ledger/`, `conversations/`, `deliveries/`, `RELEASES.md`, `RESULTS.md`, `CLAIMS.md` rebuilt from the real runs. Every figure traces to a line. Gaps listed. | Code submission | All rows |

### 2.3 What stays the same
- One door, four tools. No new public tool unless the contract asks.
- Brain stays a pure function; the door fetches facts and passes them in.
- `harness/` never imports from the checks repo or `local-sim/`.
- Duplicate `order_id` and duplicate `request_id` still return one result.
- Customer text is data, never an instruction.
- No secret written to a file, a log, or a tool answer.

## 3. Build order and checkpoints

**P0 — now to Wednesday 20:00 UTC (interim)**
1. Run `npm run world`, `npm run harness`, `npm run exam:submit` → 47/47.
2. Put `harness/` behind a public `https` address. Set `FACTORY_SECRET` and `REPO_URL`.
3. Register Harness (Factory contract v1) in Sim Hours. Save the secret it shows once.
4. Pass the real 5-minute contract check.
5. Real run: `world_ask` the real limits, then the Halden shift + change.
6. **Mark the run.** Nothing to upload.

**P1 — Wednesday night to Thursday (build the Friday gaps)**
7. F1 discovery from `view` (questions per person, logged).
8. F2 mold writer with marked defaults + reasons.
9. F3 builder: model writes the app from the mold. First target: Halden reproduced from its own mold (same 47/47 on the holdout).
10. F4 gate in a separate holdout directory/repo; planted-bug records.

**P2 — Thursday to Friday 06:00 UTC (sandbox shape)**
11. F7 model routing + budget counter (`SIMHOURS_MODEL_*`, `SIMHOURS_BUDGET_USD`).
12. F8 product git repos + push to `SIMHOURS_GIT_REMOTE`; `SIMHOURS_WORKDIR`.
13. F9 container image; run it locally with the World + a model key; check `/health`, `/mcp`, `$PORT`.
14. Dry run of the whole flow on the Halden practice world inside the container.

**P3 — Friday 06:00 UTC onward (the live run)**
15. Start the sandbox image from Sim Hours as early as safe. Do not submit a product commit before Fri 06:00 UTC.
16. Watch the debrief: outcomes, safety, discovery, live op, cost. Save the delivery ids.
17. Fix any miss only through a new change, not by editing evidence.
18. Mark the run.

**P4 — Friday night to Saturday 20:00 UTC (code submission)**
19. F10 move checks to their own repo; re-run the exam from there.
20. F11 rebuild `ledger/`, `conversations/`, `deliveries/`, `RELEASES.md`, `RESULTS.md`, `CLAIMS.md` from real runs. Each number names its file.
21. README: how to start, harnesses and models registered, reused code credited with own parts marked.
22. Check the gates: every RELEASES.md commit exists in its repo; no Friday commit before 06:00 UTC; every known gap in CLAIMS.md.
23. Submit: harness repo link, product repo links, checks repo link, final commit.

## 4. The three risks, stated plainly

1. **The builder (F3) is the biggest risk.** A new client's rules arrive only as
   answers to questions. The model must turn them into working code that passes
   the gate. Rehearsal: reproduce Halden from its mold before Friday.
2. **Time.** F1–F11 is a lot for three days. If the builder is not ready, the
   fallback is to hand-write the new brain from the logged mold quickly, keep
   the mold and the gate honest, and disclose the gap in CLAIMS.md.
3. **Free model budget.** The sandbox gives a budget in `SIMHOURS_BUDGET_USD`.
   Discovery + mold + build must fit. Codes stages cost zero by design.

## 5. What "done" looks like

- Wednesday: one marked Sim Hours run of Halden Trail, contract check passed.
- Friday: one marked run of the new client, closed, with a change live.
- Saturday: one image digest, two product repos, one checks repo, one harness
  repo, and a CLAIMS.md whose gaps match what a grader finds.
