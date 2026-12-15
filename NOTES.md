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


## Dec 13, 17:10 - the owner's web task now runs inside his saved session

What was wrong: `webTask(q, 'ayoub-owner')` handed Firecrawl a profile name that was
never populated, so every owner web task browsed anonymously, hit the site's login
page, and the answer said "I can't sign in, do it yourself". The stored login in the
Worker vault was never consulted at all.

Now: `webTask(q, {id})` for the owner calls the Worker `POST /run` (bot key +
x-user-id), which resolves the stored login by host+path and drives the per-owner
browser profile. Anonymous callers keep the old Firecrawl path. `webTask` also takes
`{id, url}` so "ابعت الQR اللي على الموقع" with no link resolves to a site he saved.

Honesty rules: the Worker's `session` flag means a login is stored, not that we are
inside. `loginGate(page)` decides: a page that only offers Google sign-in, or one
with a password field, is a wall. When it is a wall the answer says so, and
`gateTail()` adds either the connect link (password form, one link per message) or an
honest "this site is Google-only, no saved password can open it - send me a
screenshot" line. The header says "🔐 دخلت بجلستك المحفوظة" only when we are actually
through.

Verified live: test owner + the-internet.herokuapp.com/login -> /run returned
"You logged into a secure area! Logged in as tomsmith" (session true). His own site
(s82461363-glitch.github.io/Elite-Center) is Google-only, so with a stored username and
password the page stays on its login gate: answer now says that plainly instead of
pretending, and offers the screenshot route.


## Dec 13, 17:35 - a screenshot of the page it ended on

`/run` takes `shot: true` and returns a base64 JPEG of the final page state, captured inside
the same Firecrawl interact session (no second session, no extra credit). Note for whoever
touches this: `page.screenshot({encoding:'base64'})` returns nothing in this Playwright build -
the buffer comes back and is converted with `.toString('base64')`. Viewport is 1920x993, JPEG
q60, ~50KB.

The bot sends it as a Telegram photo right after the text answer ("📸 آخر صفحة وصلتلها").
A failed upload never costs the answer: the send is wrapped and only logs. Owner runs only,
so a screenshot is only ever of a page reached in the owner's own session.


## Dec 13, 17:45 - "the bot says it cannot send screenshots" (fix 2)

He asked "افتح <link> و ابعت اسكرين منه" and got an answer that claimed the assistant is
text-only. Two real causes:

1. The answer prompt never told the model a screenshot was attached, so the model made up
   a text-only limitation in its own words. The prompt now carries the fact (`shotOk`):
   when an image is attached it must not claim a text limit, and when there is no image it
   says the screenshot did not come through instead of inventing a capability limit.
   The general system prompt got the same line, so the non-web path cannot claim it either.
2. The screenshot could go missing: the Firecrawl interact call answers "Forbidden." now
   and then, which left `shot` empty. Now three interact attempts with backoff, and if all
   fail the page screenshot from the scrape itself is used instead (same profile, same
   session, one extra format, no second browser session).

Routing: an explicit screenshot request ("ابعت سكرين", "screenshot", "وريني شكل") now
always goes to the web task, with a link or without one (resolving the site he saved).

Also: `loginGate` used to call any page containing the word "password" a sign-in wall, so a
demo site listing "Form Authentication" got a connect link. The Worker now reports whether a
visible password box actually exists (`hasPassword`) and that is the signal.

## Still open

- A Google-only site still cannot be driven: no stored password opens it, and a screenshot
  of a logged-in page is not possible from an anonymous browser.

## Dec 14, 13:40 - the screenshot that was never taken (real cause)

He asked "ابعت السكرين اللي اخدتها" and the bot answered "دي السكرين شوت" with no image. The
reply was not a failed upload: **no screenshot had ever been captured**, because the whole web
block in `api/telegram.js` sat inside `if (photoMsg && m.photo && editIntent(text))` - the
photo-edit branch. For a plain text message `photoMsg` is null, so `webIntent`, `webTask` and
`tgSendPhoto` were unreachable. It has been that way since the feature landed (b52a754); no
Telegram text message ever ran a browser. The reply looked right because `lib/brain.js` gives
Gemini `url_context` when the message has a link, so the model read the page itself and then
claimed a screenshot it never sent.

What changed:
- The web block is out of the photo-edit branch, at message level, so text messages reach it.
- `mem.w` remembers the last page a chat opened. "ابعت السكرين اللي اخدتها" with no link reopens
  that page (or the site saved in the vault) and screenshots it; a stranger is asked for the link
  instead of getting a made-up answer.
- If a screenshot was asked for and `w.shot` is empty, the reply appends "(السكرين شوت مش جت المرة
  دي...)". `TG_NOTE` now forbids claiming a sent image.
- `lib/web.js`: a caller-supplied page wins over the model's guess when the message has no link,
  the planned steps are dropped for it, and `webTask` returns the final `url`.
- `lib/brain.js`: `loadMem` keeps the new `w` key (it used to rebuild the object and drop it).

Verified with a harness that POSTs a real update to `POST` with `fetch` stubbed (owner id, worker
/run returning a JPEG): before the patch the call list was three Gemini calls and no browser and
no sendPhoto; after it, worker `/run` + `sendPhoto`, for both the first message and the follow-up.

## Dec 14, 21:10 - the owner record can only be written by his own Telegram account

Found while tracing an old owner id: the Telegram owner record (`tg/owner.json`) had been set by a
one-time claim code and could also be re-pointed by a code derived from the bot token. Both are gone.

- The one-time claim code is removed, with its sha256 (`OWNER_HASH`) and the `createHash` import. A
  code that has been sent in a chat can be claimed by anyone holding that chat history later, so no
  shared code may exist at all.
- The operator override (HMAC of `TG_TOKEN`, added earlier the same day as ee87da0) is removed. Holding
  the bot token no longer changes the owner record.
- `OWNER_TG = '6976413396'` is now the only writer: `/claim` in a private chat from that account. It
  writes whether the record is missing or points at another id, so he can repair a stale record and
  nobody else can take it over. Every other account is refused and nothing is written. Changing the
  owner is a code change plus a deploy, on purpose.

## Storage outage, 15 Dec 2026 (overnight)

Vercel's free Blob store hit 100% of its monthly "Blob Advanced Requests" at 02:20 UTC and Vercel
suspended it. Every `put`/`get` then failed with "This store has been suspended."

What was done:
- Sign-in by email no longer touches the store at all. The six-digit code is derived from the
  address and a ten-minute window (`codeFor` in `api/emailcode.js`), so it can be recomputed at
  verify time. The account password derivation is unchanged, so existing accounts keep working.
  Verified end to end: start 200, verify 200, Firebase sign-in 200, wrong code 400 with tries left.
- `note-add` now reports a failed write instead of confirming a reminder that was not saved, and
  `note-due` has a `diag` sibling that returns the store's own error word.
- Reminders were never dependent on the store: the app schedules them as alarms on the phone.

Still broken while the store is suspended: Telegram linking, Trusted Network (peer), the bot's
long-term memory (`lib/brain.js`), server-side app history (`api/apphistory.js`), rate limits and
stats. The app's own chat history is Firestore and is unaffected.

## Storage moved to Firestore (15 Dec, morning)

The Blob store is still suspended, so the small server records moved into the person's own
Firestore document, using their own ID token (no service-account key):
- `lib/store.js` reads and writes one JSON string field (`srvNotes`, and room for more) on
  `users/<uid>/chats/app`. Only the chat document and its `messages` subcollection are writable
  with a user token, which is why everything small goes in a field.
- `lib/apppush.js` uses it; `deliverDue` (the cron) has no user token, so it now only reports.
- The owner is not counted for rate limits at all (no counter write per message).
- Sign-in codes remain derived, not stored.

Still blob-dependent and therefore down while the store is suspended: Telegram link state, the
Telegram bot's memory (`lib/brain.js`), the server-side history copy (`api/apphistory.js`), the
global daily counter and stats. All of those arrive without a person's token, so Firestore rules
(owned by his account) cannot be satisfied for them.

Free-tier ceiling, from the call paths: ~110 reads and ~250 writes per active user per day, of
which ~240 writes are the app saving a streaming answer every 600ms. Reads allow ~450 daily active
users, writes ~80. Saving the answer once at the end would move that to ~400.

## Dec 15, 2026 - the reply text carries the result only

What was wrong: the answer stream carried the app's own scaffolding. `lib/web.js` put a status
line in front of every web answer (`🌐 نفّذت الخطوات على …`, `🔐 دخلت بجلستك المحفوظة على …`), the
prompt asked the model to open with "قول عملت إيه بالظبط" so it narrated steps ("جاري الضغط على زر
ابدأ…"), `api/appchat.js` appended "(الصورة دي من غير تسجيل دخولك…)" to the answer text, and a
step error was appended as "(ملاحظة: خطوة ماكملتش: …)". The app stripped some of it as a net; the
leak kept coming back in new wordings.

Now:
- `lib/text.js` decides by shape what is an annotation: a line opening with a status glyph, a
  gerund progress line (`جاري…`, `بدوس على…`, `بسجّل الدخول…`), first-person step narration
  (`دوست على…`), an announcement of the picture (`دي صورة…`), a bracketed side note, a
  `[من التطبيق` fact line. `Cleaner` does the same while streaming, holding the unfinished line
  so half a status line can never reach the bubble.
- `api/appchat.js` streams through `Cleaner`, cleans the final text before it is stored as the
  answer, and sends what happened as a separate `status` frame instead of inside `t`.
- `lib/web.js` returns `{answer, status, stepError}` with the answer holding only the result.
- The system prompt now forbids writing a line that describes work in progress.
- The app's own strip stays in place as a second layer.

`test/answer-text.mjs` runs the real `api/appchat.js` handler against a stubbed model stream that
opens with the exact old lines, and asserts the reply text contains none of them.
