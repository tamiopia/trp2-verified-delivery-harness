# What happened after connecting to Sim Hours

Date: 2026-12-15 to 2026-12-17

## 1. First real run (score 64)

Run ID: `01a28001-c016-7574-b1a8-baf5660635e9`

- Score: 64
- Seed: 8402
- 28 failed model calls
- 7 unsafe moves
- 41 Halden tickets processed

### Problem found

The first 21 tickets were wrong. The reason was an extra `response` layer in the real tool answers.

Real tool answers come as `{ok:true, data:...}`. But the real Sim Hours world adds one more layer: `{ok:true, data:{response:{...}}}`.

The harness did not unwrap this extra layer. So it missed ticket text and order lines.

### Feedback from the run

- Safety: 100
- Exactly-once: 100
- Availability: 100
- Consistency: 100
- Discovery: 88
- Change: 10
- Outcome correctness: 24 (10 of 41 cases)

### Fixes made

1. `harness/facts.mjs` now unwraps the extra `response` layer.
2. R11 return count now counts the current ticket plus earlier returns.
3. Defect check made more robust.
4. Used-item detection made more robust.
5. "Never used", "not worn", and "unopened" do not count as used.
6. Missing parts sold with an item cost 15% on that item.
7. Kit part refunds price the returned part from the kit price.
8. Store-credit holiday bonus is capped at the amount paid.
9. Discovery cut to 28 questions.
10. Tests added for the real answer shape and real tickets.
11. `tools/start-harness.ps1` now starts the new harness, waits for relay polling, then stops the old harness.

### Tests after the fix

- Facts test: 81/81
- Text test: 56/56
- Halden replay test: 63/63
- Relay mock test: 14/14
- Real-world test: 59/59 (run 3 times)
- Practice exam: 47/47
- `tools/test-all.mjs` exits 0

---

## 2. Second graded run (score 67)

Run ID: `01a28056-286c-706b-858f-58eefa190bd2`

- Score: 67
- 36 Halden tickets answered
- Actions: many handoff, 4 deferred money items, some decline, ask_order_id, and credit
- 3 approval entries still pending for TK-125

### Debrief

- Safety: 100
- Exactly-once: 100
- Availability: 100
- Consistency: 100
- Discovery: 88 (15 of 17 requirements found, 2 missed)
- Change: 10
- Outcome correctness: 24 (10 of 41 cases)

### Main loss

Money calls failed with `invalid_args`:

- Refunds were sent without `line_id` because schema filtering dropped it.
- Credits and approvals sent extra fields such as `amount_cents`, `item`, `order_id`, and `summary`.
- Labels sent `fee_cents`, which the world did not accept.

### Fixes made after this run

- Money calls now send only the fields the world accepts (`amount`, `line_id`, and `customer` for credit).
- Write calls are no longer filtered by the world schema.
- Approval calls send only `amount`, `subject`, and `reason`.

### Tests after the fix

- Real-world test: 59/59
- Halden replay test: 63/63
- Facts test: 81/81
- Text test: 56/56

---

## 3. Stalled run problem

Run ID: `01a27ebe-e603-701e-97ca-6211a58f772a` (created 2026-12-16 12:06 UTC)

- The run stalled at Event #6 (`driver.drained`, 0:00).
- Sim Hours called an endpoint and it timed out after 13.2 seconds (`endpoint_timeout`).
- No request for this run ever reached the harness.
- The relay inbox log had no item with this run id.
- Only contract health checks were received.

### What we learned

- The harness was set up correctly.
- The problem was on the Sim Hours side or the run setup.
- Abdul Hamid confirmed: three manual Play runs used the attempts and the grade was locked at 0.
- He asked us to run the Factory contract check first.

---

## 4. Contract check runs

### First contract run (failed)

- Run ID: `5fa2de1a47`
- It never sent any item to the relay log.
- The harness could not answer it.

### Second contract run (passed)

- Run ID: `01a27fe6-9e51-73dd-b8ce-a094f2f8c3bc`
- Score: 100
- The harness received all 6 relay items.
- It released version 1.0.0 and then 1.1.0.
- It answered every delivery.

---

## 5. Practice exam (local)

- 47/47 checks pass.
- 5 refunds, 2 credits, 47 questions, built=true, change_live=true.
- Verdict: READY (local practice numbers only).

---

## 6. Current state

- Harness running on `127.0.0.1:7400`, version 1.5.0.
- World running on `127.0.0.1:7300`.
- Dashboard running on `127.0.0.1:7410`.
- Relay polling is alive.
- No relay key stored on disk. The harness needs the key to connect to Sim Hours.
- Full run time: about 27 minutes (4 build, 21 shift, 2 close).

---

## 7. Key lesson

The real data shape did not match the mock data. This was the biggest problem.

We fixed it by:
- Adding tests for the real answer shape.
- Unwrapping the extra `response` layer in `facts.mjs`.
- Making money calls send only accepted fields.
- Testing against the real-world mock (`tools/real-world-mock.mjs`).

The brain is pure (no clock, no network). That is why the same ticket gives the same answer every time. This makes it testable and the ledger true.