# Delta

## Architecture

Replace “Anthropic, Gemini, OpenAI skeleton” with “Anthropic, Gemini, OpenAI” and “`openai` is a skeleton” with “`openai` uses GPT-6 Luna”.

Add:

**OpenAI provider** (`VLM_PROVIDER=openai`) uses GPT-6 Luna through the synchronous Responses API for vision OCR and rehearsal marks. It sends a JPEG bounded to 2048 px on each side with high image detail, requests no reasoning, disables response storage and skips automatic prompt caching. Rehearsal mark detection still uses overlapping crops for large pages. If a band produces no usable reply, the detector falls back to its local observation. The cost report prices the effective Standard or Flex tier using fresh, cached and output tokens.

## Operations

Replace “`anthropic` \| `gemini` \| `openai` skeleton” with “`anthropic` \| `gemini` \| `openai`”.

Add:

| `OPENAI_API_KEY` | — | Project service-account key for the Luna vision provider. Store it as a Fly secret. |
| `OPENAI_VLM_SERVICE_TIER` | `standard` | `standard` or `flex`. Unrecognized values disable the OpenAI provider. |

For Luna in staging, use `VLM_PROVIDER=openai` and `OPENAI_VLM_SERVICE_TIER=standard`. Confirm that any orgs with AI enabled have agreed to OpenAI before changing provider. Configure **Enforce a hard limit** in the OpenAI project and disable auto-recharge in prepaid billing if the goal is to stay within existing credits. Allow for delayed usage accounting when setting the limit.

Flex can be selected with `OPENAI_VLM_SERVICE_TIER=flex`. Each request has a 30-second timeout and makes one attempt at the selected tier. The app uses its normal local OCR result when vision OCR fails.

## Processing pipeline

Add the effective `serviceTier` to the documented `llm.call` detail and specify that `inputTokens` counts fresh input. Cached input is reported separately.
