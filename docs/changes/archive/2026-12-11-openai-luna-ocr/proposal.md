# OpenAI Luna for vision OCR

Status: done

## Why

Measure the cost and OCR quality of Luna using the existing vision tasks in staging.

## Scope

- Implement the `openai` VLM provider for vision OCR and rehearsal marks.
- Attribute OpenAI usage to the note set using the effective tier and token counts.
- Keep the organization AI opt-in and agree to the provider before using it on an org's pages.

## Decisions

- Use Standard for interactive requests. Flex is an explicit option with one bounded attempt per request. Batch needs a separate asynchronous integration.
- Use the OpenAI project hard limit. Fly needs the project service-account key and the provider settings.
- Keep the provider choice explicit so deployments can opt in when the organizations using them have agreed to OpenAI.
