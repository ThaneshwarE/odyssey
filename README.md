# Odyssey

A restaurant ordering API built with TypeScript, Hono on Cloudflare Workers, and PostgreSQL. The React panel lets staff manage orders and settings. The assistant can investigate a problem or draft a change for an operator to approve.

[Engineering note](engineering-note.md) · [API examples and ordering rules](docs/reference.md) · [OpenAPI](openapi.json) · [Generated client](apps/web/src/generated/api.ts)

## Run locally

Use Node 22.19+ and pnpm 10.20.0. I tested with Node 22.21.0. On Windows x64, the project starts PostgreSQL 17 from the installed dependencies. On other platforms, start Docker with Compose v2 first. Leave ports 55432 and 55433 free for the two databases.

From the repository root, run the following commands in order.

```sh
pnpm install --frozen-lockfile
pnpm run setup
pnpm verify
pnpm dev
```

Keep the word `run` in `pnpm run setup`. Plain `pnpm setup` runs pnpm's own setup command. If pnpm isn't installed, replace `pnpm` with `npx --yes pnpm@10.20.0`.

Setup creates local passwords, starts both databases, applies the [migration](packages/db/migrations/0000_restaurant_core.sql), loads the [seed data](packages/db/scripts/seed.ts) into development and generates the API files. Verification runs without a model key or a Cloudflare account.

Open [Orders](http://127.0.0.1:5173) when [the API is ready](http://127.0.0.1:5173/api/ready). Vite forwards `/api` to the Worker on port 8787. If the panel opens early, wait for `{"status":"ready"}` and refresh. If it stays offline, run `pnpm db:check` in a second terminal.

Stop the panel and Worker with Ctrl+C, then run `pnpm db:down`. Next time, `pnpm dev` starts everything again.

### Windows shortcuts

If you're on Windows x64 with Node 22.19+ installed, you can use these from the project folder. Stop any other copy of Odyssey first so the ports are free.

| Double-click | What it does |
| --- | --- |
| `Open Odyssey.bat` | Installs the dependencies and runs setup on the first launch, then starts the app. It uses pnpm if installed or downloads pnpm 10.20.0 through npx. Keep the window open and visit [Orders](http://127.0.0.1:5173). Chat needs the [model setup](#try-the-assistant) below. |
| `Add Practice Orders.bat` | Adds six orders to each restaurant every time. These sample orders start at different kitchen stages even outside opening hours, so you can try every button. |
| `Reset Odyssey Orders.bat` | Asks before restoring M-1002 to accepted, S-2003 to pending, or both. It clears later history and cancels pending assistant proposals for the selected orders. Practice orders and settings stay as they are. |

Use the order shortcuts while Odyssey is running, then refresh the browser. They operate only on the local development database. Use `pnpm demo:checkout` to test real checkout rules.

## A quick way to check the seed data

Run `pnpm db:show` and look at **M-1001**. Mario's charged €12 each for two Margheritas and €3 for delivery. The menu now says €13.50 per pizza. The receipt should still come to €27.

| Restaurant | Demo token | What to try on a fresh install |
| --- | --- | --- |
| Mario's Pizza | `demo-marios` | Two orders. Open M-1002 and start preparing it. Mario's accepts orders automatically. |
| Sakura Sushi | `demo-sakura` | Three orders. S-2003 is waiting for someone to accept or reject it. Delivery is off. |

Use the restaurant picker to switch between them. Changes in the panel persist. Restarting the terminal or running `pnpm db:seed` again keeps completed orders completed. For a repeatable walkthrough, use the demos below.

## Run the tests and demos

Run these from the project root after setup. If you stopped PostgreSQL, run `pnpm db:up` first.

| Command | What to look for |
| --- | --- |
| `pnpm verify` | Regenerates OpenAPI and the Orval client, checks types, runs the full suite and builds both apps locally. |
| `pnpm test` | All 97 tests. The assistant tests supply deterministic model responses. |
| `pnpm test:db` | The 63 PostgreSQL integration tests, including concurrent writes. These are part of the full suite. |
| `pnpm demo:checkout` | A pizza and a lemon soda come to €20 delivered. A fee change takes it to €20.50. The old quote fails, and retrying the new purchase returns the same order ID. |
| `pnpm demo:lifecycle` | Two operators try to accept and reject S-2003 at once. Either can win. Expect one 200, one 409 and one new history entry. |

The [integration tests and demos](docs/reference.md#where-to-find-each-test) use `odyssey_test` on port 55433. The panel uses `odyssey_dev` on 55432. Most database tests [roll back their changes](packages/db/scripts/sandbox.ts). Tests that need independent connections [create a temporary database](packages/db/scripts/concurrent.ts) on the test server and drop it afterwards.

## Try the assistant

The three saved traces came from Ollama 0.40.25 running `qwen3:1.7b` on a Windows x64 CPU. The [adapter](apps/api/src/agent/model.ts) uses a 4,096-token context and disables thinking for this model. You can read the traces without installing anything.

| Trace | What happened |
| --- | --- |
| [Delivery diagnosis](docs/traces/diagnosis.json) | Sakura has two available menu items. The delivery switch is off. |
| [Price change](docs/traces/confirmed.json) | The model proposed a €20 delivery minimum and a €3.50 fee. A separate operator request approved them. Pickup stayed at €5. |
| [Failed lookup](docs/traces/failure.json) | M-9999 doesn't exist. The tool returned `ORDER_NOT_FOUND` and stopped. |

To reproduce the run, start Ollama and run `ollama pull qwen3:1.7b`. Add the following line to `apps/api/.dev.vars` after setup. Keep the existing `DATABASE_URL` line.

```dotenv
OLLAMA_MODEL=qwen3:1.7b
```

The default Ollama port is 11434. Set `OLLAMA_PORT` if yours differs. Restart `pnpm dev` after changing the file to use chat in the panel. The [live evaluation](apps/api/scripts/demo-agent.ts) only needs PostgreSQL and the model server. Run it from the project root.

```sh
pnpm demo:agent
```

The evaluation uses a fixed clock and a disposable database. It checks that nothing changes before approval, then compares every setting after approval. Use `pnpm demo:agent --save` to replace the three traces after a successful run.

For OpenAI, leave `OLLAMA_MODEL` unset and set `OPENAI_API_KEY` in the same file. `OPENAI_MODEL` defaults to `gpt-5-mini`. This sends the operator's message and tool definitions to OpenAI and can incur charges. Keep `.env` and `apps/api/.dev.vars` private.

See [assistant requests](docs/reference.md#assistant-requests) for the cart format, tool boundaries and confirmation endpoint.
