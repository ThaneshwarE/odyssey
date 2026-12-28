# Odyssey reference

[Setup and test commands](../README.md) · [Engineering note](../engineering-note.md)

The examples below use the seeded restaurants. The API uses `Authorization: Bearer demo-marios` for Mario's Pizza and `Authorization: Bearer demo-sakura` for Sakura Sushi. Both are public demo tokens. The server resolves the restaurant from the token for every request.

## Use the operator panel

- **Orders** opens Mario's Pizza by default. Search by customer, order number, status or method. Expand an order for its item snapshots, local fulfillment time, history and server-approved actions. Active orders have at least one valid action. History contains terminal orders. The seed includes completed and active examples. Changes in this panel persist in the development database.
- **Settings** edits all ten restaurant settings. Uncheck a day to close it. A closing time before opening spans midnight. Use **Save changes** to send edited fields and the reviewed version. Use the header refresh button to fetch another operator's changes. A stale draft stays visible for review until you discard it.
- **AI Assistant** appears alongside the workspace on desktop and in a separate tab at smaller widths. Select a prompt to fill the editor, edit it and press Enter or the send button. Shift+Enter inserts a newline. Open **Tool details** to inspect the selected function, arguments and result. Review any proposal and choose **Confirm** or **Discard**. Each request is independent, so include the order ID or prices again when clarifying.
- **Switch restaurant** with the top-right picker. Try checking delivery at Sakura Sushi. Switching resets local chat and selection. Reloading clears chat too. Review pending proposals first, since the panel does not restore them. The API still requires an explicit decision to apply any proposal.

### Follow a click through the code

[React](../apps/web/src/main.tsx) creates a [client](../apps/web/src/client.ts) for the demo token. The [Orval functions](../apps/web/src/generated/api.ts) send requests to `/api`. The [Vite development proxy](../apps/web/vite.config.ts) forwards them to Hono on port 8787. The Worker resolves the token, validates input and calls the database services. Provider keys and database credentials stay in the Worker.

For example, [Orders](../apps/web/src/Orders.tsx) sends the action and the version on the expanded receipt. On success the panel updates the row and receipt from the same response, then reloads the overview. [Settings](../apps/web/src/Settings.tsx) keeps the original version while editing and [converts form values](../apps/web/src/settingsForm.ts) to cents and minutes. [Assistant](../apps/web/src/Assistant.tsx) sends chat and confirmation as separate requests. The panel refreshes after a confirmed decision. If the local API is still starting, the panel retries the initial reads after 1, 2 and 4 seconds. It never retries a write automatically. [Panel tests](../tests/panel.test.ts) cover form conversions, startup recovery, request boundaries and conflict handling.

## Assistant requests

Send an authenticated `POST /api/assistant/chat` with JSON such as `{"message":"Cancel order M-1002."}` for Mario’s. The response includes an outcome, a human-readable message and a trace with tool, arguments and result. A successful HTTP exchange can contain an assistant failure. Check `outcome` for `answered`, `clarification`, `pending` or `failed`.

1. [Tool definitions](../apps/api/src/agent/model.ts) use the same Zod schemas for the provider and local argument checks. Each turn has one model request, a 45-second timeout, at most one tool call and no automatic retries. Plain text from the model cannot claim an action succeeded.
2. [The dispatcher](../apps/api/src/agent/run.ts) uses the token's restaurant. The model can diagnose pickup or delivery, inspect an order, ask for clarification, or propose delivery prices, a pickup minimum or one lifecycle action. Each message must stand alone. Include exact order IDs, explicit methods and numeric prices in euros. Other settings are editable through the manual API. The backend formats answers from actual tool results. Stored descriptions, order notes and secrets never enter the prompt.
3. [Diagnosis](../apps/api/src/agent/diagnose.ts) checks estimated fulfillment, current settings and the menu. For item and minimum checks, include a cart in the request. Try `{"message":"Why is delivery blocked?","cart":[{"menuItemId":"pizza","quantity":1}]}`. A single pizza at Mario's falls €1.50 short of the seeded delivery minimum. No cart means only restaurant-wide blockers can be established.
4. For `pending`, inspect `proposal.before`, `proposal.after`, the target and the version. Only after operator review, send `POST /api/assistant/proposals/{id}/decision` with `{"decision":"confirm"}` or `{"decision":"cancel"}`. Cancelling a proposal discards it. Confirming a proposed order cancellation cancels the order. A chat message cannot approve anything.
5. [The decision service](../packages/db/src/proposals.ts) locks the scoped proposal, then runs the stored payload through the manual settings or order service. The mutation and proposal status commit together. A second decision or stale version returns 409. Discard a stale draft and request a new one. Pending proposals have no automatic expiry. Anyone holding the same demo restaurant token acts as its operator.

The [agent integration tests](../tests/agent.integration.ts) stub only model selection and use PostgreSQL. [Transport tests](../tests/model.test.ts) exercise provider response handling without any credentials. The [concurrency test](../tests/concurrency.integration.ts) makes two independent sessions wait on the same proposal and checks that only one cancellation is recorded.

## Follow a purchase

After setup, run `pnpm demo:checkout` to see six steps through the Hono routes using a fixed clock and PostgreSQL. It uses only the test database. The outer transaction rolls back every demo change.

| Step | What happens at Mario's |
| --- | --- |
| Try a pizza | €13.50 is below the €15 delivery minimum. Fees do not count toward this threshold. |
| Add a soda | The food now costs €17. The €3 fee brings the quote to €20. |
| Change the fee | At checkout the server sees a €3.50 fee. It returns HTTP 409 with both totals and writes no order. |
| Refresh the quote | The new quote totals €20.50. A real client should present it for review. |
| Submit | The order, its receipt lines and the first history event are saved together. |
| Retry | The same submission and retry key return the existing order ID. |

Run these examples in a Bash shell with `pnpm dev` running. The API checks actual opening hours and saves orders in development. Review the quote and paste its ID into the final request. Use a fresh retry key for a different purchase.

```sh
curl http://127.0.0.1:8787/api/settings -H "Authorization: Bearer demo-marios"
curl -X POST http://127.0.0.1:8787/api/quotes -H "Authorization: Bearer demo-marios" -H "Content-Type: application/json" -d '{"customerId":"alex","fulfillment":"delivery","items":[{"menuItemId":"pizza","quantity":1},{"menuItemId":"soda","quantity":1}]}'
curl -X POST http://127.0.0.1:8787/api/orders -H "Authorization: Bearer demo-marios" -H "Idempotency-Key: example-1" -H "Content-Type: application/json" -d '{"quoteId":"REPLACE_WITH_REVIEWED_QUOTE_ID","notes":"Ring the bell"}'
```

To change settings, send `PATCH /api/settings` with the same authorization and JSON headers. Use the version from GET. For example, `{"expectedVersion":1,"changes":{"deliveryMinimumCents":2000,"deliveryFeeCents":350}}` leaves pickup alone. Supplying `weeklyHours` replaces the schedule. An empty list closes every day. A malformed change returns 400 and a stale version returns 409. Both preserve the current settings.

### Ordering policies

- [Pricing](../packages/domain/src/ordering.ts) uses trusted integer cents and one line per distinct item. Requests accept 1–500 lines and positive whole quantities. Amounts and quantities must fit a PostgreSQL integer. Duplicate lines, unknown items and client-supplied prices are rejected.
- [Opening hours](../packages/domain/src/hours.ts) include the opening minute and exclude the closing minute. Add elapsed preparation time to the current instant first, then convert to local time. Only the ready time must fall in a window. A previous day's overnight window can still be active.
- [Checkout](../packages/db/src/checkout.ts) reloads settings, schedule, availability and prices under database locks. A quote has no time limit, but can produce only one order. A higher or lower total requires a fresh reviewed quote. A new order snapshots the current names, prices, fee and times, starting accepted or pending according to auto-accept.
- Use a unique retry key per intended purchase. Identical retries return HTTP 200 and the current order with `replayed: true`, even if the store has since closed. Reusing that key with different notes or a different quote returns 409. An omitted note and an empty note are equivalent.
- [Settings](../packages/db/src/configuration.ts) and hours update in one transaction. The settings row coordinates readers and writers so checkout cannot see half of a schedule replacement.

## Manage orders

Run `pnpm demo:lifecycle` after setup. Two operators read pending order S-2003 at version 1. One requests acceptance and the other requests rejection. Either can win. The demo prints the two HTTP responses and the saved history. It then walks a second order through the kitchen and tries to cancel it after completion. The demo uses a disposable database on the test server.

| Current status | Action → new status |
| --- | --- |
| Pending | `accept` → accepted, `reject` → rejected, `cancel` → cancelled |
| Accepted | `start_preparing` → preparing, `cancel` → cancelled |
| Preparing | `mark_ready` → ready, `cancel` → cancelled |
| Ready | `complete` → completed |
| Completed, rejected, cancelled | No further actions |

The [transition table](../packages/domain/src/lifecycle.ts) defines the policy. Cancellation ends once food is ready. Rejecting means declining a pending order. Existing orders remain manageable when the restaurant is closed or paused. A client can use `allowedActions` to render buttons. The [server](../packages/db/src/orders.ts) always checks the action again.

With `pnpm dev` running, try these calls on the seeded development data. Read the version and allowed actions first. The example acceptance persists when S-2003 is still pending at version 1.

```sh
curl http://127.0.0.1:8787/api/orders/S-2003 -H "Authorization: Bearer demo-sakura"
curl -X POST http://127.0.0.1:8787/api/orders/S-2003/actions/accept -H "Authorization: Bearer demo-sakura" -H "Content-Type: application/json" -d '{"expectedVersion":1}'
curl http://127.0.0.1:8787/api/orders/S-2003/history -H "Authorization: Bearer demo-sakura"
```

| Endpoint | Purpose |
| --- | --- |
| `GET /api/restaurant` | Identify the restaurant for this bearer token. |
| `GET /api/menu`, `POST /api/menu` | List or add items. Example input is `{"name":"Soup","priceCents":450}`. |
| `PATCH /api/menu/{id}` | Change name, price, description or availability. Use `{"available":false}` to retire an item while keeping old receipts. |
| `GET /api/customers`, `POST /api/customers` | List or add customers. Example input is `{"name":"Sam Lee"}`. |
| `GET /api/customers/{id}`, `PATCH /api/customers/{id}` | Read or rename a customer. |
| `GET /api/orders` | List recent orders first. Optional filters include `?customerId=sam&status=pending`. |
| `GET /api/orders/{id}`, `GET /api/orders/{id}/history` | Read the saved receipt and event history, or just the history in version order. |
| `POST /api/orders/{id}/actions/{action}` | Apply an allowed action with the reviewed `expectedVersion`. |

## Concurrent updates

Both orders and settings use optimistic version checks with a short PostgreSQL row lock at save time. Reading a screen holds no lock while the operator thinks. During a write, `SELECT … FOR UPDATE` locks only the targeted restaurant's row. Once the lock is acquired, the server compares the latest version with the version the operator reviewed. A match permits a valid change. The status, incremented version and new event commit in one transaction. Settings and their weekly hours follow the same pattern.

A stale version returns `409 VERSION_CONFLICT` with the expected and current versions. Refresh the resource and review the new state before deciding again. A recognized action that is illegal at the current version returns `422 INVALID_ACTION`. Bad input returns 400. An ID outside the authenticated restaurant returns 404. A retry of a purchase uses an idempotency key because the goal is to find the original purchase. An operator editing stale data needs a fresh decision.

One version covers all settings. Two operators editing unrelated settings can therefore conflict. This keeps the schedule and settings consistent without field-level merging. Menu and customer edits have no version checks. Keep database transactions short and avoid model calls inside them.

The [concurrency test](../tests/concurrency.integration.ts) uses independent connections and a third transaction to hold each target row. It checks PostgreSQL's blocking information before releasing both writers. It verifies that one operator wins, the other gets 409, no extra event appears and a fee cannot be mixed with another schedule. It also submits two different quotes with the same retry key and confirms the same proposal twice in parallel. Each race has one winner. The test and lifecycle demo create and remove their own uniquely named database on the test cluster because separate connections cannot share an uncommitted fixture. The supplied local PostgreSQL setup grants this capability.

## Database isolation

[The local launcher](../scripts/local-db.mjs) generates independent passwords in the ignored `.env` file. The launcher writes the development URL to `apps/api/.dev.vars`. Keep both files private. Keep the same passwords while reusing database storage.

| Purpose | Loopback port | Database |
| --- | --- | --- |
| Development | 55432 | odyssey_dev |
| Tests | 55433 | odyssey_test |

The native Windows launcher stores each cluster under the ignored `.postgres` directory. Docker Compose uses a persistent development volume and a temporary test volume. Both setups restrict database access to loopback.

## Explore the data

Drizzle defines the [tables](../packages/db/src/schema.ts). Drizzle Kit turns that definition into a [versioned SQL migration](../packages/db/migrations/0000_restaurant_core.sql). After editing the schema, run `pnpm --filter @odyssey/db migrations --name short_description`, review the SQL and commit the migration and metadata. Use `pnpm db:migrate` to apply it. The [drizzle-zod validators](../packages/db/src/validation.ts) derive data shapes from the tables and check extra input rules such as recognized timezones.

| Demo | Local demo token | Configuration |
| --- | --- | --- |
| Mario's Pizza | `demo-marios` | Europe/Rome, 10:00–22:00 every day, 20 minutes prep, delivery enabled, automatic acceptance |
| Sakura Sushi | `demo-sakura` | Europe/Lisbon, Tuesday–Sunday from 18:00, closes 23:00 except Friday and Saturday at 02:00 the next day, 35 minutes prep, pickup only, manual acceptance |

These are public, local-only examples. The [seed](../packages/db/scripts/seed.ts) stores token digests. [Ordering routes](../apps/api/src/ordering.ts) derive the restaurant from the token. Setup skips previously installed restaurants and preserves their edits. It does not repair manually deleted child rows.

| Tables | Relationship |
| --- | --- |
| `restaurants`, `api_tokens` | One token digest resolves to one restaurant. |
| `restaurant_settings`, `opening_hours` | One settings row per demo restaurant, up to one window per ISO weekday (Monday = 1). Times are minutes after local midnight. Missing rows mean no window starts that day. A smaller closing minute means overnight. Equal values are invalid. |
| `menu_items`, `customers` | Each restaurant owns its menu and customer list. A composite key combines the restaurant and local ID. |
| `quotes`, `quote_items` | An offer has one row per distinct item. Its saved prices let us detect a change at checkout. |
| `orders`, `order_items`, `order_events` | The purchase stores a receipt, its lines and an ordered history. Each restaurant can use a retry key or quote only once. Version 1 is creation. |
| `agent_proposals` | A proposed settings patch or order action has a target version and starts pending. An operator can confirm or discard it once. |

Try `pnpm db:show`. Order M-1001 shows two pizzas at 1,200 cents each plus 300 cents delivery. The order still totals 2,700 cents even though the current menu price is 1,350 cents. The [inspection script](../packages/db/scripts/show.ts) joins the receipt line with the current menu using both restaurant and item IDs. It runs only as a local development command.

PostgreSQL constraints enforce valid references, positive quantities, nonnegative prices, receipt arithmetic and no pickup fees. The [ordering tests](../tests/ordering.test.ts) cover time boundaries and pricing. The [checkout suite](../tests/checkout.integration.ts) uses real PostgreSQL and Hono requests to verify decisions and persisted results.

## Where to find each test

| Question | Test |
| --- | --- |
| What happens when prep crosses midnight or a daylight saving change? | [Opening hours and prices](../tests/ordering.test.ts) |
| Can a customer buy an old quote after an item becomes unavailable, or submit the same cart twice? | [Checkout](../tests/checkout.integration.ts) |
| Can a bad settings update damage the old schedule or link data across restaurants? | [Database constraints](../tests/postgres.integration.ts) |
| Who can act on an order, and what happens if the history insert fails? | [Management](../tests/management.integration.ts) and [lifecycle](../tests/lifecycle.test.ts) |
| What if two operators edit the same row or confirm the same proposal? | [Concurrent writers](../tests/concurrency.integration.ts) |
| Does the assistant find the same blockers as checkout, leave ambiguous requests alone and report tool failures? | [Assistant and PostgreSQL](../tests/agent.integration.ts) and [provider responses](../tests/model.test.ts) |
| Does the client send the version the operator reviewed? Does the served contract match the one on disk? | [Panel](../tests/panel.test.ts) and [Worker](../tests/smoke.test.ts) |

To run one file with PostgreSQL up, use `pnpm exec vitest run tests/concurrency.integration.ts` from the repository root.

## Developing against the API

Hono declares the route schemas. After a change, run `pnpm generate` to export [OpenAPI](../openapi.json) and regenerate the [TypeScript client](../apps/web/src/generated/api.ts) with [Orval](../orval.config.ts). The [contract test](../tests/smoke.test.ts) compares the served JSON to the file Orval reads.

Use `pnpm db:check` to check both connections, `pnpm db:migrate` to apply development migrations, and `pnpm db:seed` to install missing demo restaurants. `pnpm typecheck` checks the workspace and tests. `pnpm build` bundles the web app and runs a local dry run of the Worker build.
