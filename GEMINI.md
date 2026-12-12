# Gemini / provider engine notes

This file replaces an earlier Turkish persona prompt ("AI Orchestrator OS") that
had no technical content about this repository. For architecture and security,
read [README.md](README.md) and [docs/SECURITY.md](docs/SECURITY.md).

## How model ids are resolved

Upstream model catalogs change without notice, and this project previously
shipped identifiers that never existed (`gemini-4-hydrogen`, `gemini-4-neon`,
`gemini-3.1-flash-lite`, `gemini-3.1-flash-image-preview`). Those requests always
failed upstream.

All model resolution now goes through `src/core/models/modelResolution.ts`:

```ts
import { resolveOfficialModelId, REASONING_SAFE_GEMINI_DEFAULT } from "./src/core/models/modelResolution";

resolveOfficialModelId("gemini-4-hydrogen", "google");   // -> "gemini-2.5-flash"
resolveOfficialModelId("gemini-4-neon", "google");       // -> "gemini-2.5-pro"
resolveOfficialModelId("gemini-3.1-flash-lite", "google"); // -> "gemini-2.0-flash-lite"
```

Rules:

- A caller's explicit, real id is passed through unchanged.
- A known alias is rewritten to the real id.
- An unknown id for a known provider falls back to a safe default rather than
  being forwarded blindly.
- Discovery (`discoverProviderModels`) may supply ids; those take precedence.

`REASONING_SAFE_GEMINI_DEFAULT` is `gemini-2.0-flash`, the model used when a
request needs a thinking-capable default.

Only `gemini-2.5-*` models are reasoning models in this codebase
(`isReasoningModel`). Do not reintroduce a `gemini-4` branch.

## Image generation

The single authoritative image model id is `IMAGE_GEN_MODEL_ID`
(`imagen-3.0-generate-002`) in `src/core/gateway/gatewayRouter.ts`. The request
and the ledger entry use the same constant so they cannot drift.

## Adding a provider or model

1. Add the real, published id to `KNOWN_GEMINI_IDS` (or the provider's own
   resolution branch).
2. Add an alias only if you must support legacy callers — never invent an id.
3. Add a unit test asserting the mapping.
4. Do not hardcode ids in components; import from the resolver.

## Gemini-specific operational notes

- Gemini image and video outputs are returned inline; the gateway converts them
  to the OpenAI response shape (`data[].b64_json`).
- Token accounting prefers provider-reported usage and falls back to an estimate,
  marked `tokenSource: "estimated"` in the ledger so cost reports stay honest.
- `@google/genai` is imported dynamically inside the image path; keep it lazy so
  startup does not require the dependency.
