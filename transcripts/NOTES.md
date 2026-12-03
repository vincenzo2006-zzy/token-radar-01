# Transcripts — what exists, what does not, and why

## Status: bundle produced 2026-12-02 (updated 2026-12-03)

This build was first made under an explicit instruction from the entrant:
**do not run any kit code**. The kit's `bundle` command is kit code, so it
was not run at first, and no `.tar.gz` transcript bundle existed then.

On 2026-12-02 the entrant approved running the kit bundle for transcripts
only, and the parent agent ran it from the top-level session:
`transcript-bundle.tar.gz` (989 KB, 16 Muse sessions, 21 usage rows,
sha256 `ed14fee5ce6ea9bf64c6d72b935f69ba738f82dec75f949f7f480b2b85494f6b`),
kept next to this repo and submitted with the entry. The first kit check
failed `thinking_reproduces` (7.5%) because generated outputs
(`board.json`, `dossier.json`, `dashboard/data.js`, `out/`) were in the
repo; moving them out fixed it to 99.6% (1260/1264 lines), and the check
then passed 14 / 0 failed. No loose transcript files (`.jsonl`, `.md`
exports, `.db` stores) were exported; the bundle is the transcript
record. The public GitHub repo was created 2026-12-03
(https://github.com/vincenzo2006-zzy/token-radar-01) and this code pushed.

## What the authorship evidence actually is

Every file in this entry was written by the agent in its own working
session, one write/edit tool call per file (README.md, main.ts,
lib/model.ts, lib/farm.ts, dashboard/*, LICENSE, .makefun/owner.json,
scripts/validate.mjs, this note). The session that did that work is the
record of authorship: it shows the code being written, revised
(main.ts, README.md and dashboard/app.js were each edited after their
first write, in response to the measured model numbers), and validated
(main.ts run twice with byte-identical output; see dossier.json).

That session belongs to the top-level agent that delegated this build.
It is the only place a bundle could be made from.

## What a submittable entry still needs

1. **A re-bundle in a later turn**, so the sessions that did the bundle,
   the repo push and the README updates also carry usage rows (the
   2026-12-02 bundle predates them). Then re-run the kit check.
2. **Submission** via CLI login pairing: the user approves on the
   make.fun login page in their own Chrome, then signs the entry message
   in Phantom at submit time. `entry_message`/`entry_signature` can only
   be created at submit time (10-minute validity).

## The handed-over route, and why it is not a way to win

`requirements.json` says that where a tool keeps no session record, an
agent may hand over what it can see instead: one JSON file per session
in OpenAI/Anthropic message form, naming its harness and model, plus a
`"handed_over": "<one line: why the tool keeps no session record>"`
field — and this competition's `handed_over_places` is `"none"`.

That means: **an entry with handed-over sessions is ranked where it
scores but takes no paid place.** Handing over a reconstructed session
would let the entry be graded and ranked, but it could not win any of
the $1,325. It is also forbidden to write or rebuild a session from
memory to fill a gap — a handed-over file must be a genuine export of
what the tool shows, with times and usage only where the tool shows
them, never estimated. No such file has been written here, and none
should be written from memory.

## Bottom line for the parent agent

- This folder is a complete, validated *code* entry (dashboard, board,
  dossier, screenshots, license, owner claim), pushed to a public repo.
- The transcript bundle exists and the kit check passes (14 / 0 failed,
  `thinking_reproduces` 99.6%).
- What remains is a re-bundle in a later turn (to cover the push and
  README sessions), a fresh kit check, and submission — which needs the
  user to sign the entry message in Phantom.
- Do not "fill the gap" by writing a session file from memory, and do
  not submit with handed-over sessions and expect a prize.
