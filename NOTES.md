# Ayoub Ai — WhatsApp bot (Vercel)

Notes for whoever picks this up next. Written 13 Dec 2026.

## What the bot does

- Normal chat on WhatsApp Cloud API (Gemini), personas, quiz, reminders, study plans, image generation.
- Web actions: it opens a real site, types, clicks and answers from what the page shows
  (`lib/web.js`: `webIntent`, `compile`, `plan`, `readPage`, `runSteps(profile)`, `webTask(q, profile)`).
  Bare links count as a web task, so a message that is only a URL still gets opened.
- Owner-only stored logins (the vault): the owner can save a login once and let the bot reuse it.

## Owner commands (only from ADMIN_PHONE, see `lib/feats.js`)

| Message | What happens |
| --- | --- |
| `اربط <site>` / `ربط` / `سجل دخول` / `ضيف حساب` | mints a one-time login link (10 min, single use) and sends it |
| `حساباتي` / `الحسابات` | lists the sites saved for that user id |
| `امسح <site>` / `احذف` / `شيل` | deletes the stored login for that site |

The owner also gets the persistent browser profile `ayoub-owner` for web tasks.

## Env vars (Vercel project `ayoub-ai-wa`)

Required: `GEMINI_KEY`, `VERIFY_TOKEN`, `PHONE_ID`, `WA_TOKEN`, `BLOB_READ_WRITE_TOKEN`,
`BLOB_STORE_ID`, `BLOB_WEBHOOK_PUBLIC_KEY`, `TG_TOKEN`, `CF_API_TOKEN`, `CF_ACCOUNT_ID`,
`BRIDGE_SECRET`, and `VAULT_BOT_KEY` (must equal the Worker's `BOT_KEY` secret).
Optional: `VAULT_URL` (defaults to the deployed Worker URL), `APP_SECRET` (webhook signature check).

## The vault Worker

`https://ayoub-ai-web.ayoub-ai-1979231978.workers.dev` — Cloudflare Worker, AES-GCM in Workers KV,
one record per account, decryption only inside the Worker for the verified owner. The bot never sees
a stored password; it only passes a one-time link to the owner.

## How this was tested (13 Dec 2026)

Node harness that calls `POST` from `api/webhook.js` with a fake WhatsApp payload, while `fetch` is
intercepted so nothing was sent to a real number, and `VAULT_BOT_KEY` holds the live Worker key.
Results: `اربط github.com` returned a real link whose page answers 200 with the username/password
form and refuses a second open; `حساباتي` returned "مفيش حسابات محفوظة"; the same words from a
non-owner number got no vault reply, so the owner gate holds.

## Deploy

Vercel project `ayoub-ai-wa` (project `prj_yUpQj4FX614RAvfx80OidjI7zAhw`, team
`team_JcWmir9Hag7Z20B7uawzWUuf`). `VAULT_BOT_KEY` was added 13 Dec 2026 for production + preview and
the project was redeployed. The project-scoped Vercel token used for that lives in the vault as
"Vercel token (Ayoub Ai wa env)" and expires 13 Dec 2027.

## Still open

- The site (`hussam213.github.io/ayoub-ai`) still calls Firecrawl directly with no per-user gate.
- The Worker has no `/run` step-runner route yet; the site does its own browser calls.
