# How Twiggy Genie works

```mermaid
flowchart TD
  A[External MCP client] -->|Bearer POST /mcp| B[SDK Streamable HTTP]
  C[React web client] -->|Bearer POST /api/chat| D[Genie turn planner]
  D -->|unfamiliar input only| E[Optional OpenAI search proposal]
  D --> F[SDK in-memory client]
  B --> G[Per-request SDK server]
  F --> G
  G --> H[Zod contracts and commerce operations]
  C -->|cart, profile and orders| I[Express REST API]
  I --> H
  H --> J[(Read-only JSON catalogue)]
  H --> K[Account state with version checks]
  K --> L[(Local SQLite or private Vercel Blob)]
  I -->|SSE status| C
  D -->|NDJSON traces and words| C
```

Each authenticated request loads a single account. The remote SDK server is stateless between HTTP calls. Chat creates a linked client and server for one turn, so a local search and a remote search use the same registered tool, schema and handler. The REST endpoints call the same commerce functions. The web UI never needs a server-side model key.

## Data model

| Record | Key and relationships | Stored values |
| --- | --- | --- |
| Restaurant | v1 ID such as R001 | City, coordinates, cuisine, rating, open flag, hours and price band |
| Dish | v1 ID such as D0001, restaurant ID | Price in integer INR, prep minutes, diet, Jain flag, spice, allergen tags and rating |
| Account | SHA-256 of normalized email or random guest ID | Salted scrypt verifier for registered users, email, up to five session digests and expiries |
| Profile | Embedded in account | Name, city, delivery address, optional coordinate pair, diet, allergens and budget |
| Cart | One per account | Unique dish IDs and quantities for one kitchen. Totals come from the catalogue. |
| Pending preview | At most one per account | Random UUID, five-minute expiry, item and delivery snapshot, total and high-value flag |
| Conversation | Embedded in account | Last 30 turns with trace summaries, active constraints, one-turn clarification context, chat preview reference and first approval flag |
| Order | UUID within account | Immutable line and delivery snapshot, total, ETA, creation time and cancellation state |

See [store.js](lib/store.js). SQLite uses `accounts(id, data, version)` with conditional updates. On Vercel without a linked store, a clearly labeled temporary demo keeps SQLite in process memory. Worker changes invalidate the session. Set `REQUIRE_PERSISTENCE=1` to require durable storage. With private Vercel Blob, one object per account uses uncached reads and conditional writes with the previous ETag. New accounts disallow overwriting. A concurrent write invalidates the stale update. A chat turn commits once before streaming the final response. A remote tool persists its mutation before acknowledging success.

## Ordering decisions

1. [Genie](lib/genie.js) recognizes explicit approval, rejection, tracking, cancellation, edits and reorder requests before searching. [Intent parsing](lib/intent.js) identifies dish names, filters, quantities and edit targets. Missing targets or vague messages produce one question. The next turn can supply the missing dish or quantity. A named edit without a match leaves the cart alone. The parser carries requested safety limits across a clarification and the commerce layer checks them again on subsequent REST, MCP and chat edits. A specific request becomes typed search filters. Optional model output is restricted to search arguments validated by Zod. The model receives only the current message when invoked.
2. [Commerce](lib/commerce.js) intersects the search with the profile, open kitchens in the same city and the remaining budget. Vegetarian excludes egg and meat, Jain additionally requires the dataset flag, eggetarian excludes meat. Additional requested filters can narrow the profile. Allergen aliases are normalized and some explicit ingredients add conservative exclusions. Descriptions are discarded when building the catalogue. Tool output cannot include their instructions.
3. ETA is prep minutes plus rounded-up travel at 24 km/h. An equirectangular approximation converts the coordinate difference to kilometres. Text addresses default to the city centre. Send lat and lng together for a more specific location. The restaurant ETA is the shortest ETA among the returned matches. A cart uses the slowest dish, assuming parallel preparation. The simulator uses the dataset's `is_open` value. The hours are informational.
4. Genie checks a candidate against its menu and adds it, then previews the cart. A change of dish, quantity or profile invalidates any pending approval. A swap is checked as a whole before replacing the old line. An impossible request can leave the original cart intact.
5. A fresh preview replaces its predecessor. The server checks ownership by looking up the preview only in the authenticated account. It checks the ID and expiry, recomputes eligibility and total, compares the lines, then consumes the preview, clears the cart and records the order in one conditional write. Even two simultaneous requests cannot both commit the purchase. No prompt or model response can mint an ID.
6. Chat binds “yes” to its own preceding preview. An intervening chat request invalidates that preview across channels. Above ₹2,000 the first yes triggers another question. External clients must obtain approval themselves and set `confirm_above_2000` for a large order. The server can enforce the ID and extra flag but cannot observe what another assistant actually asked its user.
7. Orders advance every 15 seconds from PLACED to ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Elapsed time yields a deterministic status without a background job. Cancellation is allowed through ACCEPTED. The browser reconnects to a bounded SSE stream while an order is active.

## Trade-offs and failure analysis

- **Planner.** Deterministic handling makes common edits, filtering and consent reproducible without an API key. Unusual wording, complex negations or multiple distinct dishes in one sentence may need separate turns. The optional model extends search interpretation only. The quoted latency includes simulated typing.
- **Catalogue.** The small fixed JSON indexes keep reads cheap and preserve the evaluation IDs. There is no real stock service, routing provider, geocoder, payment integration or live restaurant connection.
- **Persistence.** One document makes per-user changes atomic with little setup. Large histories increase read and write cost. A bigger deployment should move sessions, order history and carts into indexed tables and add guest expiry cleanup. The current application-wide protection uses per-process rate limits on authentication, token creation and chat. Multi-instance production needs shared quotas. Session storage makes the token available to browser JavaScript, so guard against XSS and avoid untrusted scripts.
- **Evaluation.** Intent 5 requests ten paneer biryanis in Pune with a ₹400 ceiling. The catalogue has no available matching kitchen there. The evaluator records a task miss and the app preserves the budget. The high-value test instead uses six D0001 portions with a ₹4,000 profile. A separate parser regression exposed an ambiguity between “within 30 minutes” and a price. The parser now removes time expressions before reading price caps, and the test asserts both limits.
- **Verification boundary.** The local suite uses SQLite. The separate [deployment check](scripts/check-mcp.js) exercises the deployed simulator using two isolated users and a real Streamable HTTP client. Live model inference and actual microphone recognition require independent provider or device access.
