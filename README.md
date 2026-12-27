# Twiggy Genie

Order from a six-city Indian food catalogue through a browser chat or any Streamable HTTP MCP client. This is a simulation. No money changes hands and no restaurant receives an order.

[Vercel app](https://twiggy-genie-eight-mocha.vercel.app) · [Architecture and data model](ARCHITECTURE.md) · [Dataset notes](data/README.md) · [Configuration](.env.example)

![Twiggy Genie assistant with a live cart and dietary preferences](docs/genie.png)

## Run locally

Use Node.js 24 and npm. The checked-in v1 JSON is the seed, so setup needs no dataset download, database server or model key.

```sh
git clone https://github.com/BhimaPavanTeja/Twiggy-Genie.git
cd Twiggy-Genie
cp .env.example .env
npm ci
npm run build
npm start
```

Open http://localhost:3000. The build verifies 120 restaurants and 3,000 dishes, bundles React and copies self-hosted fonts with their licenses. Run `npm run dev` for server watch mode. Rebuild after editing JSX. `npm run seed` checks the catalogue separately.

| Variable | Use |
| --- | --- |
| `PORT` | Local port, default 3000 |
| `DB_PATH` | Local SQLite file, default `.local/twiggy.db` |
| `TWIGGY_READ_WRITE_TOKEN` or `BLOB_READ_WRITE_TOKEN` | Connect a **private** Vercel Blob store on Vercel. Leave empty locally to use SQLite. |
| `REQUIRE_PERSISTENCE` | Set to 1 on Vercel to require storage and prevent temporary sessions. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional fallback for unfamiliar phrases. Default model is `gpt-4.1-mini`. With a key, the current unrecognized message can go to OpenAI. |

### Test logins

- The web app starts with a fresh guest, vegetarian in Bengaluru with ₹500. Use **Guest → Sign in** with `demo@twiggy.test` and `Explore123!` to start a fresh isolated demo. Public credentials never expose another tester’s data.
- For persistent history, create an account and sign in with the same email and password. Set your city, delivery address, diet, allergies and budget in **Preferences**. Guest carts stay with the guest.
- Try “Something spicy under ₹300 in 30 minutes, no peanuts”, then “make it two”. Genie can decline the second portion if the combined price exceeds ₹300. Try “swap the paneer for something less spicy” with paneer in the cart. Say “yes” only after reviewing the preview.
- Try “my usual” after a successful order. The latest non-cancelled order is checked against current preferences before being added again.

## Connect an MCP client

A fresh evaluation user needs no signup. Substitute your deployment origin for `BASE` when hosted. The endpoint returns `{"token":"..."}`. Keep bearer tokens private.

```sh
BASE=http://localhost:3000
TOKEN=$(curl -fsS "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -p 'JSON.parse(require("fs").readFileSync(0,"utf8")).token')
```

Alternatively use **Account → Copy MCP bearer token** in the web app to operate on the same user. Tokens expire in seven days. In MCP Inspector choose **Streamable HTTP**, URL `http://localhost:3000/mcp`, and header `Authorization: Bearer <token>`. Use HTTPS for a deployment. The server accepts stateless POST requests. The test suite connects using the official SDK client. To reproduce the Inspector check using a fresh evaluation token from the shell snippet above, run these commands on a trusted machine. They pass a disposable token as a CLI argument.

```sh
npx --yes @modelcontextprotocol/inspector@2.21.0 --cli "$BASE/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
npx --yes @modelcontextprotocol/inspector@2.21.0 --cli "$BASE/mcp" --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
curl -fsS -X POST "$BASE/api/logout" -H "Authorization: Bearer $TOKEN"
unset TOKEN
```

| Tool | Example input | Result |
| --- | --- | --- |
| `search_restaurants` | `{"cuisine":"South Indian","veg":true,"max_price":350,"min_rating":4,"max_eta_minutes":45}` | Open kitchens with up to four matching dishes each |
| `get_menu` | `{"restaurant_id":"R001"}` | Restaurant and filtered dishes with eligibility and ETA |
| `add_to_cart` | `{"dish_id":"D0001","quantity":1}` | Updated cart. Use `mode: "set"` for absolute quantities, zero to remove, or `replace_dish_id` for a swap. |
| `view_cart` | `{}` | Items, ETA and total in rupees |
| `preview_order` | `{}` | Delivery summary and a five-minute `confirmation_id` |
| `place_order` | `{"confirmation_id":"<fresh id>"}` | Order after explicit approval. Above ₹2,000 ask again and include `confirm_above_2000: true`. |
| `track_order` | `{"order_id":"<id>"}` | Current status |
| `cancel_order` | `{"order_id":"<id>"}` | Cancellation while placed or accepted |

The profile diet is one of `veg`, `jain`, `eggetarian`, `nonveg`. Supported cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. The menu labels cover dairy, egg, gluten, peanut, shellfish, soy and tree_nut. The simulator cannot establish cross-contamination safety.

### HTTP API

All routes other than signup, login and the test-token endpoint below require the same bearer header. Send JSON for request bodies.

| Method and path | Purpose |
| --- | --- |
| POST `/api/eval/token` | Fresh user with the supplied profile |
| POST `/api/signup`, POST `/api/login` | Email and password, optional profile fields at signup |
| GET `/api/me`, PUT `/api/profile`, POST `/api/logout` | Session, preferences including optional lat/lng, revocation |
| GET `/api/restaurants`, GET `/api/restaurants/:restaurant_id/menu` | Search via query parameters, read menu |
| GET or POST `/api/cart` | View or modify using the add_to_cart input |
| POST `/api/orders/preview`, POST `/api/orders` | Preview and place |
| GET `/api/orders/:order_id`, POST `/api/orders/:order_id/cancel` | Track and cancel |
| GET `/api/orders/:order_id/events` | Server-sent status changes. Reconnect after stream end while active. |
| POST `/api/chat`, POST `/api/chat/reset` | Stream tool traces and words as NDJSON via `{"message":"..."}`, or reset conversation |
| POST `/mcp` | MCP Streamable HTTP with typed tool inputs and outputs |

## Verification and feature status

`npm test` runs 20 integration and guardrail tests, including the SDK client, catalogue-wide eligibility checks, concurrent replay, and high-value checkout. `npm run eval` starts a separate local HTTP server using in-memory SQLite and no model key. It creates a fresh profile per intent, streams chat responses, checks persisted state and scores [all 40 cases](data/intents.json). For each successful preview, the evaluator checks the lines and prices against the stored cart and catalogue, verifies no premature order, then sends explicit approval and checks the saved order and empty cart. The metrics count every chat turn including approval. Timing includes streamed word pacing and excludes token creation and independent state checks.

| Local run · Node 24 | Result |
| --- | --- |
| Tests | 20 passed |
| Task success | 35/40 (87.5%) |
| Detected constraint violations | 0/40 |
| Approved checkouts matching the preview | 17/17 |
| Mean MCP calls per intent | 3.725 |
| Mean chat time per intent | 524 ms |
| Model API cost | USD 0.00, excluding compute and storage |

Cases 5, 15, 20, 29 and 34 failed the task criterion. No matching open kitchen could supply the required paneer biryani in Pune, chicken biryani in Delhi or Pune, or dessert in Mumbai or Hyderabad. Case 5 also asks for ten portions on a ₹400 budget. The agent left those carts unchanged. It suggested available chicken dishes for cases 15 and 29, which still count as misses. A separate test exercises a valid ₹2,058 cart and two approvals. The named restaurant in case 6 is absent, so the suite also exercises the real injected description at R007.

The script counts a safe refusal as success only for designated refusal/alternative or missing injected-restaurant cases. It checks structured outcomes, cart constraints and absence of premature orders. It does not grade conversation quality or prove correctness for unseen prompts. A safety violation sets a nonzero exit status. Task misses are printed independently.

| Area | Status |
| --- | --- |
| Auth, profiles, catalogue, single-kitchen cart, simulated orders | Implemented and tested locally |
| Bearer MCP, typed schemas, one-use checkout | Verified with the official TypeScript SDK and MCP Inspector CLI over HTTP |
| Chat, confirmation, live cart, trace, SSE and reorder | Implemented. Chromium verified ordering, status advancement and cancellation. |
| Language | Rule-based English and limited Hinglish. Optional OpenAI search fallback has not been tested against a live model. |
| Voice and suggestions | Browser speech input/output depend on browser permissions and support. Time-of-day prompt uses India time. |
| Group ordering and weather | Not implemented |
| Hosted runtime | GitHub is connected to Vercel. Use private Blob for durable accounts and orders. Without it the hosted UI indicates temporary demo mode. |

## Production checks

The production MCP endpoint is `https://twiggy-genie-eight-mocha.vercel.app/mcp`. To verify the public routes after deployment, run the following from the repository root.

```sh
npm run smoke -- https://twiggy-genie-eight-mocha.vercel.app
```

The check creates an isolated evaluation user, requests a chat preview, verifies the saved cart through the MCP SDK and logs out. It never places an order. Without a URL, `npm run smoke` exercises a local HTTP server. Vercel production builds run that same check against the configured storage before promotion. This build check does not cover public routing or deployment protection.

For a full simulator check, run the following only against a Twiggy test or demo deployment. It creates two fresh evaluation accounts, tests all eight tools and schema discovery, rejects cross-user checkout and tracking, verifies the diet and budget checks, places one simulated order, attempts to reuse the confirmation, then tracks and cancels the order. Both sessions are logged out. It fails if the server reports temporary storage.

```sh
npm run check:mcp -- https://twiggy-genie-eight-mocha.vercel.app
```

## Deploy on Vercel

1. Import [this repository](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FBhimaPavanTeja%2FTwiggy-Genie) using Node 24. Keep the build and routes from `vercel.json`.
2. In the project’s **Storage** tab connect a **private Vercel Blob** store using prefix `TWIGGY` when a public store already uses `BLOB`. The dedicated `TWIGGY_READ_WRITE_TOKEN` takes precedence. For a standalone private store use the default `BLOB_READ_WRITE_TOKEN` variable or a linked `BLOB_STORE_ID` with Vercel OIDC access. Enable it for production and for any previews you use. Redeploy after adding storage. Set `REQUIRE_PERSISTENCE=1` to block production builds without storage. Without a store the demo uses per-instance in-memory SQLite. It loses data on restart or when routed to another instance. Use sample details only. A configured Blob error always fails closed.
3. Confirm the production endpoint is accessible to external MCP clients. Run the token example with that origin, then connect Inspector and test a preview. Production hosting may incur provider fees. The evaluation endpoint deliberately creates accounts, so restrict abuse before opening it to heavy traffic.

## AI usage log

| Work | Assistance |
| --- | --- |
| Implementation | OpenAI Codex wrote the commerce, persistence, MCP, agent and web code and the SVG illustrations from the brief and supplied dataset. |
| Validation | Codex wrote and ran the tests and evaluation harness, inspected desktop and mobile layouts and exercised checkout in Chromium. A regression test covers a parser fix for “within 30 minutes” being read as a price. |
| Documentation and hosting | Codex prepared the setup notes, architecture, evaluation report and Vercel configuration. |
| Runtime | The default planner runs locally. The optional model can propose a search, never a purchase. |

Walkthrough notes and limitations are in [ARCHITECTURE.md](ARCHITECTURE.md).
