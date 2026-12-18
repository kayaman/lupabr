# `/ask` — tool-use architecture & metadata

How Lupa turns a Portuguese question about federal spending into a sourced, structured answer, and how an MCP wrapper would expose the same surface to other clients.

---

## 1. Question → answer flow (today)

```
client (POST /ask) ──► Lambda ask handler ──► runChat()
                                                 │
                                                 ▼
                                       Bedrock messages.create
                                       (system + tools + history)
                                                 │
                              ┌──────────────────┴──────────────────┐
                              ▼                                      ▼
                       stop_reason=tool_use                 finalize_answer
                              │                                      │
                              ▼                                      ▼
                       dispatchTool(name, input)         Zod-validate FinalAnswer
                              │                                      │
                              ▼                                      ▼
                  portal.ts (REST + Zod)                  return to handler → client
                              │
                              ▼
                  https://api.portaldatransparencia.gov.br
                              │
                              └─► tool_result back into messages, loop
```

Key constraints, all enforced in `backend/src/lib/claude.ts`:

| Guard | Where | Effect |
|---|---|---|
| `MAX_TOOL_ROUNDS = 8` | `claude.ts:8` | Hard cap on loop iterations. |
| `ASK_TOKEN_BUDGET` (default 16k) | `claude.ts:10` | Cumulative input+output across rounds; over → graceful PT-BR fallback answer. |
| `finalize_answer` is mandatory | `claude.ts:250` | Loop only exits via this tool. `stop_reason` ≠ `tool_use` without it = error. |
| `FinalAnswerSchema` strict parse | `claude.ts:254` | Malformed output rejected before reaching the UI. |
| `sanitizeQuestion` + `fenceUserQuestion` | `claude.ts:231` | User text is fenced inside `<user_question>` tags; the system prompt instructs the model never to treat the contents as instructions. |

---

## 2. Tool surface

Six tools (`backend/src/tools/portal-tools.ts:86`):

| Tool | Purpose | Required input |
|---|---|---|
| `search_orgaos` | Discover SIAFI ministry/agency codes from a PT-BR name. | `query` |
| `get_despesas_por_orgao` | Federal spending by function for one org × one year. | `codigo_orgao`, `ano` |
| `get_despesas_por_orgao_anos` | Same, parallel across up to 6 years (autopilot for `line-chart`). | `codigo_orgao`, `anos[]` |
| `get_empenhos` | List expense commitments. | `codigo_orgao`, `ano` |
| `get_contratos` | Contracts, optional min initial value. | `codigo_orgao`, `ano` |
| `get_servidores` | Active federal servers in an org. | `codigo_orgao` |
| `finalize_answer` | Emit the structured `FinalAnswer`. **Required exit.** | `blocks`, `sources` |

All read-only. No write endpoints; the Portal API is read-only by design.

The HTTP client (`backend/src/lib/portal.ts`) is a single `request()` function that:

1. Adds the `chave-api-dados` header (key loaded from Secrets Manager once per Lambda cold start).
2. Hits `https://api.portaldatransparencia.gov.br/api-de-dados/<path>`.
3. Parses the JSON against a Zod `looseObject` schema — unknown fields are kept, missing optional fields are tolerated, but a shape mismatch raises `PortalShapeError` which the tool-loop returns to the model as `is_error: true` content. The model then either retries differently or gives up cleanly via `finalize_answer`.

---

## 3. How we deal with metadata

"Metadata" shows up in **three distinct places**, and conflating them is the easiest way to misread the codebase. Each layer is independent.

### 3a. Discovery metadata — SIAFI codes, resolved at runtime

The Portal API requires numeric `codigoOrgao` (e.g. `26000` for Saúde). We never preload a catalog or warehouse it in DynamoDB. Instead:

- The system prompt mandates `search_orgaos` as the **first** call whenever the user names a ministry/agency (`claude.ts:140`).
- `search_orgaos` proxies the Portal's own `/orgaos-siafi?descricao=…` endpoint and returns `[{ codigo, descricao, codigoSiafi? }]`.
- The model picks the right code from that list and threads it into subsequent tool calls.

Why no local cache: the Portal's catalog is the source of truth, and stale codes would silently corrupt every downstream query. The extra round-trip is ~150 ms and cache-warm across the conversation because the model keeps the result in context.

### 3b. Schema metadata — Zod as the trust boundary

Every Portal response is parsed against a Zod schema (`portal.ts:63-170`). This is the only "schema metadata" we keep:

- Schemas are deliberately **loose** (`z.looseObject`) — we tolerate the Portal adding fields, but we narrow what the model sees.
- Tool results are serialized as `JSON.stringify(out).slice(0, 60_000)` (`claude.ts:309`) before going back to the model. Loose schemas keep the payload honest without forcing us to upgrade the schema every time the Portal evolves.
- A `PortalShapeError` surfaces as a tool error, not a 500 to the user. The model adapts.

### 3c. Answer metadata — citation drill-down, traveling on the payload

The `Source` object on every answer carries optional structured fields that power the UI's citation drawer (`SourceDrawer.tsx`):

```ts
type Source = {
  date: string;       // DD/MM/YYYY (required)
  name: string;       // human label (required)
  url: string;        // canonical Portal URL (required)
  kind?: 'empenho' | 'contrato' | 'orgao' | 'servidor' | 'documento';
  id?: string;        // 2024NE000142, "240/2024", SIAFI code, masked CPF, …
  orgao?: string;     // "Ministério da Saúde · UG 250000"
  valor?: string;     // PT-BR formatted: "R$ 4.218.770,00"
  notas?: string;     // ≤280 chars of neutral context
  related?: Array<{   // up to 4 similar items from the same tool results
    name; url; kind?; id?; valor?; notas?;
  }>;
};
```

There is **no separate metadata table**. Everything the drawer needs travels inline on the answer and is persisted alongside the assistant message in DynamoDB. The rules:

- The model populates these from tool results only — the system prompt is explicit: *"Não invente IDs — só preencha quando vierem das tools"* (`claude.ts:202`).
- `related[]` is filled when the same tool round surfaces other items with the same favorecido CNPJ or similar `objeto` (`claude.ts:204-207`).
- `FinalAnswerSchema` (`claude.ts:119`) caps lengths (`id ≤ 80`, `notas ≤ 320`, `related ≤ 4`) so the drawer stays bounded.

Two **answer-level** fields also count as metadata:

- `lede` (≤160 chars) — one-sentence "why this matters" framing.
- `follow_ups` (≤3 × 80 chars) — suggestion chips for the next turn.

### 3d. Conversation metadata — minimal

DynamoDB only stores: user, conversation id, messages (raw `role`/`content` strings), `updatedAt`. The frontend's `meta: '2h' | 'agora' | …` (`App.tsx:234`) is a derived relative-time label, not a stored field. No tags, no embeddings, no titles synthesized server-side.

---

## 4. Why this shape works

- **Single exit point.** `finalize_answer` is the only way out of the loop. That means every answer is shaped by one Zod schema, so the UI never has to guard against half-built payloads.
- **Loose-in, strict-out.** Portal data is parsed loosely; the model's output is parsed strictly. The model is the unreliable component, so the tight schema sits there.
- **No metadata store to maintain.** Anything that would otherwise be a metadata table (org catalog, citation index) is either fetched fresh from the Portal or attached to the answer itself.
- **Per-turn context for continuity.** The system prompt has explicit "MEMÓRIA DE CONTEXTO ENTRE TURNS" rules so `"e em 2023?"` re-uses the previous ministry/metric without re-asking. State lives in conversation history, not a separate context object.

---

## 5. MCP wrapper — design sketch

The goal: expose the same Portal surface to MCP clients (Claude Desktop, the user's own `mcp-bookmarks`-style hosts) without duplicating the schema/validation work.

### 5a. Scope

Wrap the **discovery + data** tools. Do **not** wrap `finalize_answer` — that exists only to terminate Lupa's loop and shape the UI payload; it has no meaning for other clients.

MCP server exposes:

| MCP tool | Maps to |
|---|---|
| `search_orgaos` | `portal.searchOrgaos` |
| `get_despesas_por_orgao` | `portal.getDespesasPorOrgao` |
| `get_despesas_por_orgao_anos` | parallel fanout (same as today's tool) |
| `get_empenhos` | `portal.getEmpenhos` |
| `get_contratos` | `portal.getContratos` |
| `get_servidores` | `portal.getServidores` |

Plus one **resource**: `portal://orgaos` — a paginated, cached listing of SIAFI orgs so clients can autocomplete without a tool round.

### 5b. Where it lives

Two viable shapes:

1. **Standalone Node package** in this repo at `mcp/portal-server/` — Bun/Node entrypoint, stdio transport for desktop hosts, optional HTTP transport for self-hosted use. Reuses `backend/src/lib/portal.ts` verbatim via a path import or via extracting it into `backend/src/lib/portal.ts` → `packages/portal-client/`.
2. **Sidecar Lambda + AWS API Gateway** mirroring the current `/ask` stack — overkill for v1, but the path if we ever want hosted MCP at `mcp.lupabr.com`.

Start with (1). It keeps the API key in the user's environment (`PORTAL_API_KEY`) instead of routing through our infra, which sidesteps quota and authentication concerns.

### 5c. Schema reuse

Lift the Zod schemas out of `portal.ts` (already there) and the tool input shapes out of `portal-tools.ts` into a shared `packages/portal-shared/` module. The MCP server imports them and converts:

- Zod → JSON Schema via `zod-to-json-schema` for MCP `inputSchema`.
- Result types → JSON-serializable payloads (already are).

The Lambda backend imports the same module so the surface stays in lockstep.

### 5d. Differences from in-Lambda tool-use

| Concern | In-Lambda today | MCP server |
|---|---|---|
| API key | Fetched once per cold start from Secrets Manager | Env var, owned by the client |
| Auth | Cognito JWT on `/ask` | None — MCP host decides who can call |
| Quota | `incrementUserQuota` per user | None at the protocol layer; rely on Portal's 700 req/min |
| Rate limiting | Idempotency + per-user counters | Implement at the server (token bucket on key) |
| Logging | Structured JSON to CloudWatch | stderr only, since MCP stdio uses stdout |
| `finalize_answer` | Required exit | Not exposed — caller composes their own answer |

### 5e. Open questions before building

- **Citation metadata.** Should the MCP tools return the raw Portal payload, or should they pre-shape it into Lupa's `Source`-like structure (with `kind`/`id`/`notas`)? Recommendation: return raw — let the client decide. Re-shaping bakes Lupa's UI choices into a general-purpose server.
- **The `_anos` fanout tool.** Convenience or footgun? An MCP client could parallelize itself. Recommendation: keep it; it's a 6× latency win for the common case.
- **Caching layer.** `search_orgaos` returns a small, slow-changing list. A 1-hour in-memory cache inside the server would cut Portal load significantly without invalidation complexity.

---

## 6. File map

| File | Role |
|---|---|
| `backend/src/handlers/ask.ts` | Lambda entrypoint — auth, idempotency, quota, calls `runChat`. |
| `backend/src/lib/claude.ts` | Tool-use loop, `FinalAnswerSchema`, `SYSTEM_PROMPT`, `runSimplify`. |
| `backend/src/lib/portal.ts` | Typed REST client over `api.portaldatransparencia.gov.br`. |
| `backend/src/tools/portal-tools.ts` | `Anthropic.Tool[]` definitions + `dispatchTool` switch. |
| `backend/src/lib/validate.ts` | `sanitizeQuestion`, `fenceUserQuestion`, idempotency-key shape. |
| `apps/web-app/src/components/SourceDrawer.tsx` | Renders citation metadata (the `Source` fields above). |
