# Interview Prep: TRP2 Verified Delivery Harness

## 1. What this project is
- This is a Week 2 delivery harness for the Sim Hours Factory exam.
- The harness is the front door for a product delivery.
- It receives signed orders from Sim Hours.
- It discovers rules, builds the product, runs checks, deploys, and handles support tickets.
- Only `harness/` ships. Evidence lives in `submission/`.

## 2. Submission flow
- The harness exposes an MCP-style door over HTTP.
- Main tools: `describe`, `submit_order`, `order_status`, and `deliver`.
- `describe` returns six fields and `contract_version` as the string `"1"`.
- `submit_order` answers at once and works later. The same `order_id` gives one product.
- `order_status` moves from `queued` to `live`.
- `deliver` handles one ticket and returns one answer.
- The same `request_id` returns the same answer. This stops duplicate money moves.
- The practice contract check passes 47/47.
- Interim evidence is in `submission/RESULTS.md`.

## 3. Harness architecture
- `harness/server.mjs`: HTTP server, auth, MCP dispatch, stages, deliveries.
- `harness/decide.mjs`: pure decision brain for rules R1-R12.
- `harness/text.mjs`: text helpers for defect, used, shop error, incomplete, kit part.
- `harness/facts.mjs`: reads real tool answers and unwraps nested layers.
- `harness/sign.mjs`: HMAC signature make and check.
- `harness/mcp-client.mjs`: small MCP client for world tools.
- `harness/relay.mjs`: Sim Hours Relay polling with workers.
- `harness/persist.mjs`: saves and restores state.
- `data/`: generated run output. Not hand-edited.
- `submission/`: evidence for the interim.

## 4. Decision rules
- R1: 30-day return window from delivery date.
- R2: item must be unused and tagged.
- R3: refund goes to the original payment method.
- R4: store credit equals item price minus the label fee.
- R5: final sale items get no refund.
- R6: refund over the approval limit needs approval in `#refund-approvals`.
- R7: exchange is a replacement with a free label, or credit minus the label fee.
- R8: no order id means ask for it.
- R9: damaged item gets a replacement with a free label.
- R10: holiday change: limit 250 to 150, window 30 to 45 days for orders delivered 15 Nov to 31 Dec, credit gets +10% after the label fee.
- R11: safety, legal, threat, repeat abuse, or high returns go to a person. No money moves.
- R12: plain short reply, name the clause, sign `Halden Trail Support`.

## 5. Discovery
- Discovery asks the real people questions before the build.
- It now asks 28 questions.
- It takes about 4 minutes.
- Suggestions go last in the question list.
- Policy is built from the answers, not from practice numbers.

## 6. Real run that scored 64
- Run id: `01a28001-c016-7574-b1a8-baf5660635e9`.
- Score: 64.
- Seed: 8402.
- 28 failed model calls.
- 7 unsafe moves.
- The first 21 tickets were wrong because real tool answers had an extra `response` layer.
- The harness did not unwrap that layer, so it missed ticket text and order lines.

## 7. Fixes after the 64 run
- `harness/facts.mjs` now unwraps the extra `response` layer.
- R11 return count now counts the current ticket plus earlier returns.
- Defect check is more robust.
- Used-item detection is more robust.
- "Never used", "not worn", and "unopened" do not count as used.
- Missing parts sold with an item cost 15% on that item.
- Kit part refunds price the returned part from the kit price.
- Store-credit holiday bonus is capped at the amount paid.
- Discovery was cut to 28 questions.
- Tests were added for the real answer shape and real tickets.
- `tools/start-harness.ps1` now starts the new harness, waits for relay polling, then stops the old harness.

## 8. Tests
- Facts test: 81/81.
- Text test: 56/56.
- Halden replay test: 63/63.
- Relay mock test: 14/14.
- Real-world test: 59/59, run 3 times.
- Practice exam: 47/47.
- `tools/test-all.mjs` exits 0.

## 9. Current state
- New harness is running on `127.0.0.1:7400`.
- Version: 1.5.0.
- Health shows no queued work and no pending work.
- Relay polling is alive.
- Old harness on port 7401 is stopped.
- Full run time is about 27 minutes: 4 build, 21 shift, 2 close.
- The grade may still be locked from earlier manual runs. Confirm it is cleared before a graded run.

## 10. Security and safety
- Secrets come from environment variables only.
- No secret is written into a file or returned by a tool.
- Dashboard is local only on `127.0.0.1:7410` and masks tokens.
- The harness does not import from `local-sim/`.
- Orders are keyed by `run_id:order_id`.
- A new run on the same product calls `resetProduct(productId)`.
- Ticket answers are keyed by `${product_id}:ticket:${ticket_id}`.
- Idempotency is kept by request id.

## 11. Likely interview questions
- What was hardest? The real data shape did not match the mock data.
- How did you debug it? I used replay tests, logs, and the failed run output.
- How did you reduce risk? I added tests and used a blue-green swap for the harness.
- What would you do next? Run the fixed version and measure the new score.
- Why is the brain pure? Same input gives the same output. That makes it testable and the ledger true.
- Why no `local-sim` import? The examiner is a holdout. One import would leak answers.

## 12. What not to claim
- I have not run the fixed version yet.
- I do not know the final score yet.
- Practice numbers may differ from the real world.
- The Friday scenario `larkspur-pantry` is unseen.
- There is no sandbox evaluation this week: the final submission is a Sim Hours run on `larkspur-pantry`, marked like the interim.

## 14. Last submission brief
- File: `submission/RESULTS.md`.
- It is the local practice exam, not the real Halden Trail run.
- Contract checks passed, but money checks failed.
- Reason: `decide.mjs` was still unimplemented.
- Result: 0 refunds, 0 credits, verdict `NOT YET`.
- This is now fixed in the current `harness/decide.mjs`.

## 15. Abdul Hamid conversation
- Abdul Hamid said three manual Play runs used the attempts and the grade was locked at 0.
- He asked for a Factory contract check first.
- The first contract run `5fa2de1a47` failed and never reached the relay log.
- The second contract run `01a27fe6-9e51-73dd-b8ce-a094f2f8c3bc` passed with score 100.
- Abdul then said to start a new Halden Trail run.
- He reminded us that every Halden run uses the same order id `halden-order-1`, so orders must be keyed by `run_id + order_id`.
- He said to keep the harness polling for the whole run.

## 16. Current pending state
- The harness is up on `127.0.0.1:7400`.
- Version 1.5.0.
- Relay polling is alive.
- There are 3 pending approval entries from a test run.
- They are for `prod-halden-order-1:TK-125`, refund 75200 cents, approval id `ap_5`.
- Clear generated state before a graded run if you want a clean start.

## 17. Latest graded run
- Run id: `01a28056-286c-706b-858f-58eefa190bd2`.
- User reported score: 67.
- Local state shows the run reached `live` and then `live 1.1.0`.
- 36 Halden tickets were answered.
- Actions: many `handoff`, 4 deferred money items, some `decline`, `ask_order_id`, and `credit`.
- 3 approval entries are still pending for `TK-125`.
- I could not find the score or debrief in local files or Slack.

## 18. Debrief analysis (score 67)
- Safety 100, exactly-once 100, availability 100, consistency 100.
- Outcome correctness 24: 10 of 41 cases correct.
- The main loss: money calls failed with `invalid_args`.
  - Refunds were sent without `line_id` because schema filtering dropped it.
  - Credits and approvals sent extra fields such as `amount_cents`, `item`, `order_id`, and `summary`.
  - Labels sent `fee_cents`, which the world did not accept.
- Change 10: change-phase money calls failed the same way.
- Discovery 88: 15 of 17 requirements found; 2 were missed.
- Fixes made: money calls now send only the fields the world accepts (`amount`, `line_id`, and `customer` for credit); write calls are no longer filtered by the world schema; approval calls send only `amount`, `subject`, and `reason`.
- Tests after the fix: real-world 59/59, Halden replay 63/63, facts 81/81, text 56/56.

## 19. Next step
- Keep the harness running and polling.
- Monitor `data/debug-relay.jsonl`, `data/ledger.jsonl`, `/health`, and `data/state.json`.
- A full run takes about 27 minutes.