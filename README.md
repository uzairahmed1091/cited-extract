# Cited Extract

Define a schema, paste a document or drop in a PDF, get back typed and validated JSON where
**every value carries a citation to the exact span it came from**, and **fields the
document doesn't contain come back `null`** rather than a plausible guess.

That includes tables. A table field returns one object per row the document lists, such as
an invoice's line items, and **every cell has its own citation**. For a PDF, citations are
drawn **on the page itself**.

**[Live demo](https://cited-extract.vercel.app/)** · runs on `gpt-6-luna`,
no sign-up. The preloaded sample documents are served from cache and cost nothing; running
your own document needs your own OpenAI key, pasted into the field in the UI and used for
that one request.

![Extracting an invoice, line items included: clicking a cell lights up its box on the PDF
page, clicking a box on the page pins its row, and the SKU and PO number the invoice never
states come back null](docs/demo.gif)

## Why this exists

Extraction demos are easy to make look good and hard to trust. A model asked for twelve
fields will return twelve fields, and the two that aren't in the document look exactly
like the ten that are. This project is an argument that the interesting engineering isn't
the prompt — it's everything you do to the model's answer before showing it to anyone.

## The two guarantees, and how they're enforced

Neither is a prompt instruction we hope the model follows. Both are enforced in code, in
`verifyCells()` (`lib/extract.ts`).

**Citations.** The response schema makes every cell a `{ value, quote }` pair — the model
structurally cannot return a value without committing to a source quote. Models can't emit
reliable character offsets, so the server locates the quote itself (`lib/locate.ts`):
exact `indexOf` first, then a normalized match that survives line breaks, non-breaking
spaces, ligatures, smart quotes, em dashes, and accents in PDF text layers, with an index
map back to original offsets.

**Nulls.** A value survives only if it passes its declared Zod validator *and* its quote
resolves to a real span. Anything else is demoted to `null`. A value whose citation can't
be found in the source is indistinguishable from a confident fabrication, so it's treated
as one — the model's original output is kept in `rejected` and shown struck through in the
UI. Four statuses, four distinct renderings:

| status | meaning |
| --- | --- |
| `found` | value validated, quote located |
| `not_found` | document is silent — the correct answer |
| `unverified` | value arrived with a citation that isn't in the document. Discarded. |
| `invalid` | value failed its declared type. Discarded. |

### Tables: the same guarantees, per cell

A quote that exists *somewhere* in the document isn't enough for a table. Every row of an
invoice has an amount in it, so "the quote is in the document" says nothing about which row
a value belongs to. `verifyTable()` (`lib/extract.ts`) adds three rules:

- **Row scoping.** The model returns a `row_quote` for each row, and rows are located
  first. Each one claims its stretch of the document, so no text can back two rows. A
  cell's quote then has to be found *inside its own row*. A real number quoted from the row
  above is discarded.
- **The boundary rule.** Inside a row, quotes as short as one character are allowed, because
  a quantity of "6" is real. In exchange, short and numeric quotes can't touch a letter or a
  digit on either side, so "4" never matches inside "46.75". Punctuation alone is never
  evidence.
- **Longest first.** Cells are placed longest quote first, and no two can share characters.
  "Postcards, 4 × 6, …" claims its "4" before the quantity "4" goes looking for one, and a
  unit price and an amount that are both "120.00" get a span each.

A cell the row doesn't state is `null`. A whole row is discarded when:

- its `row_quote` can't be located, so the row is treated as invented;
- none of its cells can be verified; or
- its `row_quote` covers more than 140 letters and digits that no verified cell cites. One
  quote stretched over a whole table would let values from different rows pass as one. Only
  uncited text counts, so a long description that wraps over many lines is fine if it's
  cited.

Every value in a discarded row is thrown out, and the row is shown struck through, with the
reason on hover. It's left out of the copied JSON altogether, because a row of nulls would
still claim the document lists one. It doesn't claim its text either, so it can't block a
real row.

### What this does not prove

Span verification proves a quote **exists** in the source. It does not prove the quote
**supports** the value. A model that answers a question about flood deductibles by quoting
the wind deductible line produces a wrong value with a real citation, and this pipeline
will pass it as `found`. Catching that needs an entailment check — a second model call
scoring quote-against-value — which is a real cost increase for a demo that has to run
unattended, so it isn't here.

In a table, **where a row starts and ends is mostly the model's word**. The limit on uncited
text stops a `row_quote` from covering a large table, but not a few short rows: two invoice
lines in one quote leave only about 40 uncited letters and digits, fewer than many real
rows. Values from those lines could still pass as one row. A `row_quote` that covers part of
a line can also split that line into several rows. Claiming whole lines would prevent that,
but it would reject real rows pasted on one line. The limit has a cost too: a real row with
a very long description that isn't cited is discarded.

The arithmetic checks under a table (quantity × unit price = amount, and amounts adding up
to the subtotal) are display-only. They can point at a row worth a second look, but they
never change a status: a document can be wrong and still be quoted correctly.

What verification does buy is the elimination of the *silent* failure: a fabricated value
attached to a fabricated quote, which is the common case, cannot survive. The sample
documents are written so their absent fields have no near-miss text to grab, which makes
them honest tests of the null path rather than coin flips.

## Architecture

```
lib/schema.ts     FieldSpec[] -> (a) JSON Schema for OpenAI strict mode
                                 (b) Zod validators for response + export
lib/locate.ts     quote -> character span, with normalization + offset mapping
lib/extract.ts    prompt, model call, per-cell validation and citation verification
lib/citations.ts  footnote numbers, highlight states and labels, shared by every view
lib/checks.ts     display-only arithmetic under a table
lib/pdf.ts        PDF -> text, recording where each piece of it sits on its page
lib/page-boxes.ts verified span -> rectangles on the page
lib/runs.ts       Supabase persistence, doubling as the content-addressed cache
lib/ratelimit.ts  Upstash sliding window, in-memory fallback for local dev
lib/budget.ts     site-wide daily spend ceiling on the shared key
lib/samples.ts    three documents, each with at least one genuinely absent field
```

The JSON Schema is written by hand rather than generated from Zod. Strict mode requires
`additionalProperties: false` everywhere, every property in `required`, optionality only
as nullable unions, and rejects `format`/`pattern` — generating it directly is less code
than post-processing a generated schema into compliance.

The client holds the document text and posts it back for re-render. Citation offsets index
into the exact string that was sent to the model, so the highlighted view is handed that
same captured string rather than the live editor value — re-parsing or re-normalizing
before rendering would drift every span.

## Running cheaply, unattended

This is a public demo on someone's personal OpenAI key, so cost is a design constraint
rather than an afterthought.

- `gpt-6-luna` at reasoning effort `none` pinned on the demo path; model choice only unlocks with your own key.
- Documents capped at 60k chars, and schemas at 25 fields, of which 2 can be tables of up
  to 8 columns. Output is capped at `256 + 150/field` tokens, up to 4,096. Each table adds
  a 30-row budget and raises that ceiling to 8,192. At most 50 rows are kept per table, and
  the UI says how many were dropped.
- Runs are content-addressed by `sha256(PROMPT_VERSION, model, text, canonical schema)`.
  Preloaded samples warm their own cache on first visit; bumping `PROMPT_VERSION`
  invalidates everything.
- **Cache lookup runs before the rate limiter.** Samples are the common path, cost nothing
  to serve, and shouldn't burn a visitor's quota before they've tried their own schema.
- 10 requests/hour/IP on the shared key.
- **A site-wide daily spend ceiling** (`DEMO_DAILY_BUDGET_USD`) on top of that. Per-IP
  limiting bounds what one visitor costs; it does not bound the total, and ten requests an
  hour times an arbitrary number of addresses is an arbitrary bill. Spend is metered from
  reported usage into an atomic Redis counter; when the day's budget is gone the demo path
  closes and the UI asks for your own key. The app stays up, it just stops paying for
  strangers.
- Bring-your-own keys skip the limiter and the budget entirely, arrive in a header, are
  used once, and are never logged or persisted.
- Stored runs prune after 30 days; sample runs are exempt so the cache stays warm.
- A daily Vercel schedule (`vercel.json`) calls `/api/keep-alive`, which reads one row, because
  Supabase pauses a free project that sits idle. A paused project would not break the app,
  only silently lose the cache, so the route answers with an error status when the read fails.
  Set `CRON_SECRET` to stop anyone else calling it. (Vercel kept the name from Cron Jobs.)

**Document text is deliberately not persisted.** The client already holds it and sends it
back for re-render, so there is nothing to reconstruct server-side and one less pile of
strangers' pasted text at rest. What's stored is the cells, the schema, token usage, and
timings.

Usage is counted, not tracked. Each extraction attempt writes one row saying which sample
(or "own document") was run and how it ended — no content, no IP, no visitor identifier.
Page views use Vercel's cookieless analytics.

## PDFs

A PDF is read in the browser (`lib/pdf.ts`, on pdf.js) and becomes the same plain string a
paste would be. The file itself is never uploaded — only its text is posted, and the
**Text** view shows it before you run anything, so you can see exactly what the model will
be given.

The **Page** view draws the PDF and puts a box over everything that was cited. It's the
default on desktop. Phones start on Text, because a full page at that width is too small to
read. The boxes need no model call and no second search: while the text is being put
together, `pageToText()` records where each piece of it was drawn, so a verified span maps
straight to a place on the page. Editing the text breaks that link, so the Page view goes
away rather than point at the wrong spot.

- **Boxes are close, not exact.** pdf.js gives a width per run of text, not per character.
  When a citation covers part of a run, its box takes that share of the width.

- **Text layer only.** A scan is a picture of a page. It is refused with a message saying
  so, rather than returned as an empty document that reports every field as not found.
- **Reading stops at 60,000 characters,** and the UI says which page it stopped on. A
  silently truncated document would make "not found" mean "not read".
- **Text is taken in drawing order.** That keeps side-by-side columns from being merged
  line by line, at the cost of trusting the order the PDF was written in.
- Lines the PDF broke at the right margin are rejoined and wide gaps in table rows are
  kept as runs of spaces. Neither can move a citation: quote matching collapses whitespace.

## Setup

```bash
npm install
cp .env.example .env.local   # OPENAI_API_KEY at minimum
npm run dev
npm test                     # no keys or network needed
```

The invoice sample is a PDF made from `scripts/sample-pdfs/`. After changing it, run
`npm run make:samples` and paste the text it prints into `lib/samples.ts`. A test fails if
the two differ, because the cache key hashes that text.

Supabase and Upstash are both optional locally — without them, caching is skipped, the
rate limiter falls back to per-instance memory, and so does the spend counter. Deploy with
Upstash configured if the URL is public: a per-instance counter is not a global bound.

Database schema is in `supabase/migrations/`; apply it with `supabase db push`. RLS is
enabled with no policies, so the server connects with the **secret** key — the publishable
key is the anon role and cannot bypass RLS, which fails silently rather than loudly.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind v4 · Zod 4 · OpenAI structured outputs ·
pdf.js · Supabase · Upstash · Vercel

## Not built

Honest list, rather than a roadmap that ages badly:

- **OCR.** PDFs are read from their text layer. Scanned PDFs are refused.
- **File export.** The Result tab shows the JSON with its citations and copies the plain
  values to the clipboard; there is no JSON, CSV or Excel download. `buildOutputSchema`
  is only used by the tests.
- **Batch uploads.** One document at a time.
- **A verifier pass.** No second model call checks that a quote supports its value. See
  *What this does not prove* above.

## Author

Built by Uzair Ahmed, full-stack engineer. More of my work, and how to reach me:
**[dev-uzairahmed.vercel.app](https://dev-uzairahmed.vercel.app/)**

## License

MIT — see [LICENSE](LICENSE).
