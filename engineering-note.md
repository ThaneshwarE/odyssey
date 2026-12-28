# Engineering note

About five hours across a few sessions, including testing and fixes. I used Codex to write and test the code in stages. I asked it to walk me through each part as we went, especially how two people could update the same order.

## Why I picked concurrent updates

Say I have a pending order open and someone in the kitchen accepts it. I can still cancel it, but I'd want to know they might've started making it before I do. So each [order action](packages/db/src/orders.ts) includes the version I was looking at. If it's out of date, the server sends back a 409 and I have to take another look.

[Checkout](packages/db/src/checkout.ts) works a little differently. If I double-click submit on the same cart, I just want my receipt. Both requests use the same retry key, so I get one order.

## Two things that came up in testing

The first one I caught just clicking around. Every time I pressed a button on an order, a red banner told me to refresh. The weird part was the order kept moving along just fine.

I described it to Codex and it reproduced the issue in Chrome by slowing down the order list by 350 ms. The receipt already had the new status and the list was still one step behind. [Updating both from the same response](apps/web/src/main.tsx) fixed it. Five warnings in five clicks before the fix, zero after. We also tried having a second operator change the order first. That still gave a [real conflict](tests/concurrency.integration.ts).

The other one was a €20 delivery fee. I asked Codex to check the assistant against the examples in the brief. In [one test](tests/agent.integration.ts) we deliberately swapped the €20 minimum and the €3.50 fee in the model's reply. Both numbers were in the message, so the original check let it through as a draft.

The [check](apps/api/src/agent/run.ts) now matches each amount to the field it belongs to. If they're swapped, the assistant asks for clarification. In the [live demo](docs/traces/confirmed.json), the script approved the correct prices and checked all ten settings afterwards. Pickup stayed at €5.

## What I'd do next

I'd make it possible to pick up a pending change after refreshing the page. It's still in Postgres, but once the chat disappears there's no way to get back to it in the panel. The demo tokens tell me which restaurant approved a change. I still can't tell which person did it.

I ran this on Windows with PostgreSQL 17 and Ollama. The OpenAI tests used mock responses. I haven't tried Docker or a paid OpenAI call.
