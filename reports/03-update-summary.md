# Update Summary: TRP2 Week 2 Delivery Harness

Date: 2026-12-17

## 1. What this project is

A Week 2 delivery harness for the Sim Hours Factory exam.
The harness is the front door for a product delivery.
It receives signed orders from Sim Hours.
It discovers rules, builds the product, runs checks, deploys, and handles support tickets.
Only `harness/` ships. Evidence lives in `submission/`.

## 2. What we did

### 2.1 Built and tested the harness

- Harness exposes an MCP-style door over HTTP.
- Main tools: `describe`, `submit_order`, `order_status`, and `deliver`.
- `describe` returns six fields and `contract_version` as the string `"1"`.
- `submit_order` answers at once and works later. The same `order_id` gives one product.
- `order_status` moves from `queued` to `live`.
- `deliver` handles one ticket and returns one answer.
- The same `request_id` returns the same answer. This stops duplicate money moves.
- Practice contract check passes 47/47.

### 2.2 Fixed the real data shape problem

The biggest problem was that the real Sim Hours world returns data in a different shape than the practice world.

- Real tool answers come as `{ok:true, data:...}`.
- But the real world adds one more layer: `{ok:true, data:{response:{...}}}`.
- The harness did not unwrap this extra layer.
- So the first 21 tickets in the first real run were wrong.

Fix: `harness/facts.mjs` now unwraps the extra `response` layer.

### 2.3 Fixed money call problems

In the second graded run (score 67), money calls failed with `invalid_args`:

- Refunds were sent without `line_id` because schema filtering dropped it.
- Credits and approvals sent extra fields such as `amount_cents`, `item`, `order_id`, and `summary`.
- Labels sent `fee_cents`, which the world did not accept.

Fix:
- Money calls now send only the fields the world accepts (`amount`, `line_id`, and `customer` for credit).
- Write calls are no longer filtered by the world schema.
- Approval calls send only `amount`, `subject`, and `reason`.

### 2.4 Fixed decision rules

- R11 return count now counts the current ticket plus earlier returns.
- Defect check made more robust.
- Used-item detection made more robust.
- "Never used", "not worn", and "unopened" do not count as used.
- Missing parts sold with an item cost 15% on that item.
- Kit part refunds price the returned part from the kit price.
- Store-credit holiday bonus is capped at the amount paid.

### 2.5 Shortened discovery

- Discovery cut from 47 questions to 28 questions.
- Takes about 4 minutes.
- Suggestions go last in the question list.

### 2.6 Created faithful local simulator

- `local-sim/world-real.mjs` wraps `tools/real-world-mock.mjs`.
- Uses real tool schemas, strict args, real answer shapes.
- 21 orders, 20+ tickets, returns counts, approvals, policy pages.
- Discovery via `view`/`ask_person`.
- Self-check on startup prints: `delivered 2026-12-10, 2 lines`.

### 2.7 Upgraded practice world

- `payments_get_order` now returns real-world shape (nested `order` + sibling `lines`).
- `guardMoney`, `payments_refund`, `payments_credit` read `amount` with `amount_cents` fallback.
- `helpdesk_customer_returns` reads `customer` and `customer_email`.

### 2.8 Enhanced dashboard

- `tools/dashboard.mjs` now renders ledger deliveries and discovery conversations.
- Local runs show activity even when relay log is empty.

### 2.9 Blue-green harness swap

- `tools/start-harness.ps1` now starts the new harness, waits for relay polling, then stops the old harness.

## 3. Test results

| Test | Result |
|---|---|
| Facts test | 81/81 |
| Text test | 56/56 |
| Halden replay test | 63/63 |
| Relay mock test | 14/14 |
| Real-world test | 59/59 (run 3 times) |
| Practice exam | 47/47 |
| `tools/test-all.mjs` | exits 0 |
| Sim Hours probe | 14 pass |
| Sim Hours examples | 10 pass (E10 repeat-customer handoff now passes) |
| Sim Hours run | 11 pass (full shift + change order) |

## 4. Graded runs

### Run 1: score 64

- Run ID: `01a28001-c016-7574-b1a8-baf5660635e9`
- Seed: 8402
- 28 failed model calls, 7 unsafe moves
- First 21 tickets wrong because of the extra `response` layer
- Safety 100, exactly-once 100, availability 100, consistency 100
- Discovery 88, change 10, outcome correctness 24 (10 of 41 cases)

### Run 2: score 67

- Run ID: `01a28056-286c-706b-858f-58eefa190bd2`
- 36 Halden tickets answered
- Many handoffs, 4 deferred money items, 3 pending approvals
- Same debrief scores as run 1
- Main loss: money calls failed with `invalid_args`

### Contract check

- Run ID: `01a27fe6-9e51-73dd-b8ce-a094f2f8c3bc`
- Score: 100
- All 6 relay items received
- Released version 1.0.0 and 1.1.0

## 5. Conversation with Abdul Hamid

See `reports/02-abdul-hamid-conversation.md` for the full conversation.

Key points:
1. Manual Play runs are not harness runs. The first three attempts were manual and never contacted the harness.
2. Factory contract check must pass first. Run it before a Halden Trail run.
3. Orders are keyed by `run_id + order_id`. Every Halden run uses the same order ID.
4. Keep the harness polling for the whole run (about 27 minutes).
5. The stalled run (01a27ebe) could not recover. End it and do not submit.
6. The grade was cleared so we could submit a harness run.
7. Do not start the Parrot interview yet.

## 6. Current state

- Harness: `127.0.0.1:7400`, version 1.5.0, PID 35156
- World: `127.0.0.1:7300`, PID 31492
- Dashboard: `127.0.0.1:7410`, PID 26424
- Health: `{"ok":true,"version":"1.5.0","requests":10,"queued":0,"pending":17}`
- 6 live products
- 185 ledger deliveries handled
- No relay key stored on disk
- Full run time: about 27 minutes

## 7. Next steps

1. Provide the `swrelay...` key and restart the harness.
2. Start a new Halden Trail run from My agents -> Endpoints.
3. Keep the harness running and polling.
4. Monitor `data/debug-relay.jsonl`, `data/ledger.jsonl`, `/health`, and `data/state.json`.
5. Delete `data/debug-relay.jsonl` and `data/debug-req.jsonl` before any commit.
6. If time is too short, submit run `01a28001-c016-7574-b1a8-baf5660635e9` (score 64) as final.

## 8. Known gaps (disclosed)

1. No builder stage for a new client yet. The desk brain is hand-written for Halden Trail.
2. No remote product repository yet.
3. No container image yet.
4. Discovery questions are a fixed Halden list.
5. Checks live in `local-sim/` beside the harness, not in a separate holdout repo.
6. Ledger figures are small (51 ledger lines for local practice runs). Cost per stage/delivery not yet broken out.

## 9. Security and safety

- Secrets come from environment variables only.
- No secret is written into a file or returned by a tool.
- Dashboard is local only on `127.0.0.1:7410` and masks tokens.
- The harness does not import from `local-sim/`.
- Orders are keyed by `run_id:order_id`.
- A new run on the same product calls `resetProduct(productId)`.
- Ticket answers are keyed by `${product_id}:ticket:${ticket_id}`.
- Idempotency is kept by request id.