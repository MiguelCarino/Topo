# Plan: what stops if this fails

Proposed 2026-12-23 (docs/SCOPE.md D468). Stages 1 and 2 landed 2026-12-23;
the owner asked for stages 3 to 5 at once (open question 1), and they landed
the same day with the section named "If something fails" and off by default
(question 3, as recommended). Stage 6 waits on the trial (question 4). Line
numbers are as of commit f4f24f3.

This plan replaces PR #22 ("Digital independence"), which was closed
unmerged. It was written from a review of that PR against the code and the
docs: four readers (the product, the site report, the features it overlaps,
a critique of the PR), three independent plans (drop it, fold it into the
core, make it a report section) and a judge.

## Why

When the internet line, the power or a cloud service stops, a clinic's first
questions are what no longer works and whom to call. Topo already holds most
of the answer:

- **What if this fails?** (js/whatif.js, D438) works out from the drawing
  which devices go dark when a device, a cable or an uplink fails.
- **Providers** know what they cover (`providerCovers`, js/model.js:5897;
  `nodeProviders`, :5857) and how to reach them.
- **Watched addresses** record the outside services a site depends on, the
  device each is reached through (`via`) and their providers.
- **Uplinks** are marked primary or backup (D443), and a router with one way
  out already raises an advice (js/diagnostics.js:2684).

What is missing is narrow: What if cannot fail a whole provider, it leaves the
outside services out, and the site report never says what a single failure
would stop.

## Why not PR #22

PR #22 added a register of business processes with seven drill scenarios
(three about AI), witnesses, evidence references, weights, a 90-day expiry
and a "Verified capacity" score, in a modal of its own, as document version
24. It was closed because:

- **It is not Topo's job.** Topo records a network, checks it and hands it
  over (README). A drill register is continuity-audit work, and its scores are
  typed in, not something Topo can check. Topo models no AI anywhere, and
  SCOPE keeps the product free of LLMs.
- **It made a second judgement of the site.** Its scores never became
  findings, so the map, the Findings tab, the report and the plain summary
  never saw them (README: "One set of findings feeds the map, the Findings tab
  and the report").
- **It cost the format.** A v24 bump makes every older build open every site
  read-only, including sites that never use it, and it added a new top-level
  collection, a schema copy and about 100 audit-jargon strings in four
  languages.
- **It put an editor in the Report menu** (against D467), shown only in the
  full editor, so the client staff who own the work never saw it.
- **It brought new sensitive data** (owners, witnesses, evidence, drill
  history) into a tool used at clinics.

Kept from it: the idea of reaching a watched address through its `via` device
and its providers, rewritten inside js/whatif.js; the habits (off by default,
nothing new in share links or provider parts, escaping tests, every string in
es, pt-BR, ja and ru). Its report-preview fix shipped on its own.

## The rules

Written down before any code:

1. **Worked out, never stored.** Every answer comes from the drawing, the
   providers and the watched addresses. Stages 3 to 5 change no format and
   store nothing.
2. **From the map, not a live test.** Every place it shows says so, as What if
   does today.
3. **Which providers.** Failing a whole provider is offered for internet,
   power and cloud providers, and only when they cover something or a watched
   address names them. An IT company or a hardware vendor being unreachable
   does not stop the network.
4. **What counts as a failure point** in the report: each provider of rule 3,
   each cable into an internet cloud, each routing device, and each switch
   whose failure darkens at least a few devices. A point that darkens nothing
   is left out.
5. **No new counted finding.** The one-way-out advice (D443) stays the one at
   the verdict level.
6. **Who to call** is the provider's own contact, as the plain summary already
   prints it.

## A worked example

A clinic has one fibre line from Fibra Norte into its router, a switch behind
it with the reception PCs and the X-ray console, and a watched address for its
accounting service reached through the router.

- What if this fails? on the Fibra Norte card: "If Fibra Norte stops: 14
  devices lose their way to the internet. Also unreachable: Accounting SaaS.
  Call 555-0100. From the map, not a live test."
- The site report's section lists Fibra Norte, the fibre cable, the router and
  the switch, each with what goes dark, what outside services are lost, whether
  there is a backup line and whom to call.
- The plain summary adds one line: "If the internet stops, 14 devices and 1
  online service stop. Call Fibra Norte, 555-0100."

## Stages

Each ships on its own.

1. **Split and close.** The report-preview fix from PR #22 ships on its own;
   PR #22 is closed unmerged, its branch kept for reference. (Done
   2026-12-23.)
2. **This plan and D468.** No code. Meanwhile, one real site tries recording
   "what stops without it" in a custom column on devices and in the notes of
   providers and watched addresses.
3. **What if names outside services.** (Done 2026-12-23.) `whatIfPlan` (js/whatif.js:27) takes a
   list of failed items as well as today's single `{type, id}`. A pure helper
   returns the watched addresses lost through their `via` device or a failed
   provider. The bar adds "Also unreachable: …", capped like the device list.
   Every view and language; the whatif suite grows.
4. **What if fails a provider.** (Done 2026-12-23.) `start('provider', id)` fails what
   `providerCovers` names, by service: a power company the devices it covers,
   its groups' members included; an internet or cloud provider only the
   devices and cables that name it themselves (the cloud, the modem, the line
   in), since a room it serves keeps its devices. A cloud it stands for is the
   way out, not a device it looks after, so it is not counted as one.
   The button appears on the provider cards of rule 3. The bar names the
   provider and whom to call.
5. **"If something fails" in the site report.** (Done 2026-12-23.) A pure `continuityPlan()`
   beside `whatIfPlan` returns plain data for the points of rule 4. A section
   after Providers, off by default like Energy use, printed only when it has
   rows, and one line in the plain summary passed the way `energyLine` is
   (js/report.js:2746). Binders get it through `withDoc`. FEATURES.md
   paragraphs under What if this fails? and Site report, translations, a
   `continuity` suite and a speed check on the largest test binder.
6. **Only if the stage 2 trial shows people use it:** one optional text field,
   "What stops without it" (for example "Billing; paper invoices meanwhile"),
   on devices, providers and watched addresses, edited in their existing
   panels and printed in the What if bar, the report rows and the summary
   line. That takes the next document version; bundle it with another pending
   format change if one comes, so older builds go read-only once. If the trial
   shows no use, this stage does not happen.

Stages 3 to 5 are estimated at 400 to 700 lines with their tests and about 15
strings per language; PR #22 was 3,420 lines in 26 files.

## Left out, and why

- **Drills, scores, evidence, weights and expiry.** Continuity-audit work that
  Topo cannot verify. If a client asks for it, a separate tool is the honest
  answer; a "test" kind of incident in the existing log could be considered
  later under its own decision, never as a score.
- **AI scenarios.** Topo models no AI provider and keeps no LLM in the product.
- **A business-process collection.** If stage 6 happens, the words live on the
  records people already edit.
- **A modal of its own.** Everything shows where people already look: What if
  this fails?, the provider cards, the site report and its plain summary.

## Open questions

1. **The freeze.** SCOPE freezes technician features until the client-provider
   loop ships. Stages 3 to 5 reuse what exists and serve the client (the plain
   summary, whom to call). Do they go now, or after the loop?
2. **Drills and AI checks.** Did any client ask for them? D468 rules them out
   of Topo; say if a client's request should reopen that.
3. **The section.** "If something fails" or "Single points of failure"? Off by
   default (recommended, like Energy use) or on?
4. **The trial.** Which real site tries stage 2, and for how long before
   stage 6 is decided?
