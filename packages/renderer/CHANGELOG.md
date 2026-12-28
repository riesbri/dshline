# dshline-renderer

## 0.27.0

No changes in this release.

## 0.26.1

No changes in this release.

## 0.26.0

### Minor Changes

- 8dae483: The status line shows work in flight with its activity word alone: every 1.6 s a three-column band of light crosses the word, sweeping for about a second and resting for four to seven tenths of a second, so the line reads as alive rather than as idle. An earlier version of this swept on a 2.4 s cycle and rested for more than half of it, which on the one line that is never closed read as a hung process — the same reading a frozen `/compact` once gave. Only the word's styling changes: no character moves, the fitted line holds its width on every frame at every terminal size, and a word that arrives mid-sweep joins the motion where it already was rather than restarting it. With no colour at all a band cannot exist, so that terminal gets a two-column arc turning beside the word instead.
  
  `/work` marks observed execution with the original six-shape arc — `◜ ◠ ◝ ◞ ◡ ◟` — one shape per tick, 600 ms a revolution, with no duplicated frames and no irregular hold. Each shape travels through a fixed two-column box rather than being paired with a second glyph, because a paired frame reads as a terminal drawing a combination rather than as one mark with presence. Which of the two cells the shape occupies is read off the shapes themselves, so the mark crosses the box once per half turn in the direction it is turning. Every frame is exactly two columns and every shape is East Asian Neutral, so the width never depends on the terminal's ambiguous-width setting. Every other row state reserves the same two columns, so a row's text no longer moves a column when a worker starts or finishes, and the row's fitting budget is derived from the mark it actually carries rather than held at a compensating constant. The activity word beside the mark is ordinary text and never animates: the mark says alive, the word says what.
  
  A typed `/compact` now animates while it runs instead of freezing on its first frame. The renderer adds `paintGlint`, `spinnerFrameOrbit`, `spinnerMark` and `SPINNER_MARK_COLUMNS` to its public surface, and themes gain a `busy-glint` role; the band's geometry, the cycle length and the text splitter stay internal to the module. The compact one-cell mark used by `/context` and the Profiles browser now turns through the same four quarter arcs as every other arc, rather than alternating them with the two half-circle glyphs: those carry noticeably more visual weight than the quadrant arcs in the terminal presentation, and alternating the two swung the mark's weight back and forth once per revolution, which read as the mark growing and shrinking rather than turning.

### Patch Changes

- 67933c9: Restore raw mode and release terminal listeners even when setup or shutdown writes fail. Roll back partial acquisition, keep terminal cleanup independent of Screen cleanup, and preserve failures without repeating keyboard-protocol shutdown on duplicate close.
- 67933c9: Preserve wide characters and mixed styling when word wrapping retains a suffix. Recheck the continuation's column capacity before appending another glyph, and close/reopen styling at the selected word boundary so boxes neither lose content nor render continuation characters under the wrong style.

## 0.25.0

### Minor Changes

- b5ea848: Run one-shot human shell commands with a leading `!` in the attached session's workspace through Harness's shell and current sandbox policy. Stream safe local output with exit and interruption status, prioritize the active shell on Ctrl-C, and keep staged attachments and ordinary prompt scheduling independent. The composer frame switches to the theme's shell attention color as soon as the draft's first meaningful character is `!`, before anything is submitted, and returns to normal the moment that `!` is gone; the draft itself stays ordinary editable text. The frame stays in that shell state, with a live row naming it in words, while the submitted operation runs, and both return to normal once it settles. Commands and output never enter model context or durable session history; local input history remains available. Cleanup requests stay Harness-owned and do not claim whole-process-range quiescence before a session switch. The Composer buffer also exposes `leadingNonWhitespaceChar`, a revision-cached inspection of where the leading whitespace run ends, so a view can classify a live draft on every redraw without materializing it.

## 0.24.0

### Minor Changes

- a1db6a0: Identify terminal windows with `dshline · <workspace basename>` from the window's launch workspace, using an ordinary OSC 2 terminal title rather than a multiplexer API. The renderer's `Terminal.setTitle()` removes terminal controls and bounds metadata to 120 Unicode code points. The title stays stable across session changes; exit leaves it for the shell's normal title machinery rather than pretending to restore an unknown previous title.

### Patch Changes

- dbd5170: Make a modified `enter` distinguishable through a terminal multiplexer.
  
  dshline asked its terminal for distinguishable modified keys with the kitty
  keyboard protocol's *disambiguate escape codes* flag, and nothing else. That
  request is correct for a terminal and silently does nothing behind tmux, because
  a terminal multiplexer is itself a terminal emulator: it consumes the request as
  program output and answers it in its own terms. Measured on tmux 3.7c, a pane's
  `CSI > 1 u` left `pane_key_mode` at its `VT10x` default and a modified `enter`
  still arrived as the bare carriage return an unmodified one uses — so
  `shift-enter` **sent the message**, and `ctrl-enter` had no representation at all,
  on the one gesture that exists to avoid submitting.
  
  The renderer now also asks for the same property in xterm's spelling,
  `CSI > 4 ; 1 m`, released with `CSI > 4 ; 0 m`. tmux honours that one, and
  answers in `CSI 27 ; modifiers ; code ~` — an encoding this decoder already read.
  Level 1 rather than 2 because it is the smaller promise: only keys with no legacy
  encoding change, so every shortcut that already worked still arrives byte for
  byte. Verified on tmux 3.7c — under level 2 tmux also re-encodes `ctrl-c` as
  `CSI 27 ; 5 ; 99 ~`, where under level 1 it stays the single byte `0x03`.
  
  Both requests go to every terminal, because a terminal that implements neither
  ignores both and asking costs nothing. That includes tmux older than 3.5,
  which has no way for a program to ask at all: the capability arrived in 3.5,
  and before that `extended-keys` only makes tmux send extended keys unasked.
  The usage page now carries that matrix, because "set this option" is not a
  useful answer on a release where the option cannot help. There is no tmux branch anywhere in the
  renderer and nothing new to detect at runtime: the same two sequences are sent
  whether or not a multiplexer is present, and both are released in reverse order on
  exit, so no keyboard mode survives this process.
  
  This does not change what the interface advertises. `ctrl-enter` is still never
  offered, because a terminal that cannot distinguish it is still allowed to send a
  bare carriage return, and nothing here can tell the two apart at runtime.
  
  `tools/keyprobe.mjs` now reports the whole chain rather than only the bytes:
  `TERM`, `TERM_PROGRAM`, whether `TMUX` and SSH are present, and — when there is a
  multiplexer to ask — its version, its `extended-keys` and key format options, and
  whether **it** accepted the request. SSH variable values are reported as presence
  only, and a missing, hanging, or absent tmux cannot break the probe.

## 0.23.0

### Minor Changes

- cae6615: Collapse large bracketed pastes into compact composer placeholders while
  preserving the full sanitized text for editing, history, and Harness
  submission.
  
  Pasting a stack trace, a diff, or a minified bundle filled the input line with
  hundreds of rows and pushed the sentence you were typing off the screen. A paste
  that reaches eight logical lines or a thousand code points now draws as a single
  `[Pasted text #1 +11 lines]` token, measured on the sanitized text the buffer
  actually holds. The interaction is inspired by the compact-paste UX other
  coding agents use; nothing here is derived from or compatible with their
  internals.
  
  The placeholder is a drawing, never the message. `Composer.value` keeps the
  complete sanitized text, and that is what a submission sends, what a history
  entry records, and what completion and slash-command parsing read. There is no
  expansion step, because there is nothing to expand. A string that happens to
  look like a placeholder stays ordinary text, because a fold is a recorded range
  rather than a pattern anything matches against.
  
  `@dshline/renderer` now separates what the composer holds from what a reader
  sees. Layout consumes a display projection with an exact mapping back to
  authoritative offsets, so a cell inside a placeholder resolves to that
  placeholder's boundary and no arrow key can leave the cursor where nothing is
  drawn. The projection skips folded interiors, and the composer exposes a
  revision counter so an unchanged frame no longer joins the whole draft to
  decide whether it can reuse the previous layout — which matters most exactly
  when a large document is hidden.
  
  Folds are O(1) range metadata and never a second copy of the pasted body. They are
  held in ascending raw order, because that is the order the display projection
  consumes them in — a collection out of that order does not merely look wrong, it
  leaves the label describing the wrong text — while the numbers stay arrival-order
  identities, so pasting in front of an existing block yields `[2, 1]` positionally
  and `[Pasted text #2][Pasted text #1]` on screen. Typing outside a fold leaves it
  folded; an edit before it shifts its range. Moving the cursor into one, or editing
  inside it, reveals the text first — a horizontal move unfolds and then moves, so
  the cursor is never invisible, and a mutation that would touch hidden characters
  invalidates the label before it applies. Deleting a folded span removes its
  metadata with the text.
  
  A collapsed paste is one thing to DELETE. Backspace, `delete`, `ctrl-w`,
  `ctrl-u`, and `ctrl-k` widen the deletion range to cover any still-folded
  span it touches before the buffer is touched at all, so one press removes a
  whole pasted block instead of one hidden character and an accidental
  revelation of the rest. Touching is not intersecting, so two spans that
  meet at one offset each keep their own token. Undo and redo restore fold
  state along with the
  characters, and paste numbers are monotonic for the lifetime of one Composer: a
  submitted draft does not reset the counter, a clear does not either, and undo
  never hands a number to different content. The root session composer keeps its
  sequence for as long as it lives, so the second large block in a conversation is
  `#2`; other multiline Composer instances, such as a subagent-message editor,
  maintain their own.
  
  Compact paste behaviour belongs to the reusable multiline Composer, so the root
  prompt and the subagent message composer both inherit it. Single-line query and
  filter inputs keep their existing paste normalization.
  
  History recall returns the full ordinary text, because paste provenance is
  ephemeral composer presentation and is not persisted — labelling a long prompt
  the user typed by hand as pasted would put a false claim into the message.
  Committed scrollback and session events are unchanged.
  
  The session input loop no longer joins the whole draft before and after every
  keystroke merely to decide history ownership: that comparison only has an answer
  while a recalled entry is being viewed, so an ordinary draft now skips both reads.
  The composer's own `lineBeforeCursor` finds the start of the current line by
  walking backward from the cursor rather than forward from the start, which matters
  because completion reads it on every refresh and a folded paste would otherwise
  turn each refresh into a rescan of the whole hidden document.

### Patch Changes

- 832087f: Stop rescanning the rest of a line for every inline construct that fails to
  match. The link, code span, and emphasis patterns were each asked about the
  whole remaining suffix at every character, so a reply containing a long run of
  unmatched `[` — or a backtick run, or underscores that never close — cost time
  quadratic in the line's length: a 128k line of brackets took 6 seconds, and a
  1M one would take six minutes. Each construct is now asked only at the
  characters that can open it, and the search for its closer remembers what it has
  already ruled out rather than asking the same question again one character
  later. Ordinary lines render two to five times faster as a side effect, and
  rendering is byte for byte what it was: unmatched markers stay literal, and
  nothing about the markdown itself changed.
- e432127: Stop measuring printable ASCII through the Unicode width tables. Every
  printable ASCII character already measured one column, but each one paid two
  failing binary searches over the wide and zero-width ranges first. The width
  primitive now answers space through `~` directly and consults the tables only
  past ASCII. Rendering is unchanged; the searches are gone.
- ccd48ad: Dismissing the launch session browser no longer starts a new session. When you
  launch with an explicit resume request (`--resume` or an id), pressing `esc` (or
  `ctrl-c`) in the Sessions browser cancels the launch and exits the window
  instead of silently creating an unnamed session in the launch directory; the
  same applies after a failed resume. Every new session still traces to normal
  launch or explicit `/new`, `/clear`, or `/worktrees` intent.
- bfa59ed: Workspace names in the composer's frame label now keep far more international
  text instead of collapsing it to `?`, and the renderer's width tables come from
  a pinned Unicode release instead of a hand-maintained list.
  
  The composer draws its workspace basename inside the live region's top border,
  where a character the terminal draws wider than `displayWidth` measures makes
  the border wrap a physical row the redraw arithmetic never counts; the stale
  border then survives every erase. The label was therefore projected to
  width-stable characters, but the renderer's hand-written tables trailed Unicode
  badly enough that the replacement was applied to code points no terminal is
  entitled to widen: Hebrew, Arabic, and Indic letters, combining marks across
  every script, and the non-emoji wide script blocks (Nushu, Khitan, Yijing
  hexagrams, Tai Xuan Jing) all became `?`.
  
  The renderer's wide and zero-width ranges are now generated from the Unicode
  Character Database 17.0.0 by a committed, dependency-free generator with
  checksum-pinned inputs, so the model measures what a current terminal draws.
  General_Category is not a terminal `wcwidth` function, so the zero-width table
  is nonspacing and enclosing marks plus an explicit allowlist of format controls;
  U+00AD and the prepended or spanning marks (U+0600..U+0605, U+06DD, U+070F,
  U+0890..U+0891, U+08E2, U+110BD, U+110CD) are measured one cell, and the line
  and paragraph separators are too. The label keeps every unambiguously narrow
  script, wide and zero-width code points, and a precomposed Latin accent via its
  canonical decomposition — `café` is drawn as `cafe` plus U+0301 — and composes a
  decomposed Hangul syllable with NFC instead of projecting its Jamo. Only what a
  terminal may draw wider than the model counts is projected: an East Asian
  Ambiguous character with no stable decomposition, a text-default emoji, a format
  character outside the allowlist, and the multi-code-point sequences a
  per-code-point rule cannot see (VS15/VS16 presentation, keycaps, regional
  indicator flags, ZWJ sequences, and skin-tone modifiers). The committed banner
  still prints the raw workspace name byte for byte.
- 806dbab: Make a prefix cut cost what it keeps. `truncateToWidth()` broke out of its loop at
  the column limit, but the tokens it looped over were built first and for the whole
  string, so keeping eighty columns of a million-character line allocated a million
  token objects: 68 MB of garbage and 15 ms, growing with the input rather than with
  the answer. The line is now walked by index and the walk ends at the first token
  that would push the total past the budget, so the same cut takes 0.2 µs and
  allocates one string.
  
  That cost is bounded by the retained prefix, and the bound is worth stating
  precisely rather than calling it flat: the scan also reads whatever it must to
  establish where the prefix ends. Reached the budget is deliberately not where it
  stops. A combining mark, a variation selector, a ZWJ, or an SGR that follows the
  budget are all part of the answer, and the last of them decides whether a reset is
  owed, so a cut at `used === columns` would drop both. The stopping rule is "the
  first token that does not fit". An escape whose terminator never arrives is the
  unbounded case, since its length is only known by scanning forward for one — text
  no terminal can render, which the scan is what proves. Ordinary styled text meets
  the first kind constantly and the second never, which is why the cost above is
  constant with respect to an ordinary discarded visible tail.
  
  `displayWidth()` and `chunkToWidth()` were re-pointed at the same scan: the first
  used to strip escapes, which copies the whole string to answer a question about
  all of it, and the second built a token array it walked once. Both are faster for
  it (1M characters: 3.8 ms → 2.9 ms and 30 ms → 8 ms) and agree with a cut exactly
  as before. `wrapToWidth()` and `tailToWidth()` keep the tokenizer: the first
  reorders tokens into rows and the second starts from the end, so neither can stop
  early, and neither is made simpler by a scan.

## 0.22.0

### Patch Changes

- f8f3770: Harden the live region's geometry against defects an adversarial terminal
  campaign reproduced deterministically.
  
  **Zero-width characters no longer travel.** `wrapToWidth` and `chunkToWidth`
  treated every zero-width token as "styling to reopen", so a combining mark, a
  variation selector, or a ZWJ seen before a break was replayed onto the next row
  and accented the wrong base. Only escape sequences are carried now, and
  `tailToWidth` drops a mark whose base the cut discarded. The same escape
  tracking is what a long styled line needed: `open` was never cleared on a full
  reset, so every continuation row replayed every escape seen so far and a
  100k-character line rendered hundreds of megabytes; it now renders in kilobytes.
  
  **`hangingIndent` honours its own contract.** Its wrap budget was derived from
  the continuation indent, so a wider first-row mark pushed that row past the
  terminal — which the function promises cannot happen. It reserves the wider of
  the two and cuts only when the gutter alone is too wide.
  
  **Untrusted chrome labels are width-stable.** A workspace basename containing
  East Asian Ambiguous code points (Cyrillic, accented Latin, `±`, …) is measured
  one column by `displayWidth` but drawn two by an ambiguous-width terminal, so
  the composer's top border wrapped a physical row `Screen` never counted and
  every redraw left the previous frame behind — the same failure the ASCII
  direction markers fixed, reached through the label. A keycap sequence (`1️⃣`) is
  the same class: every component measures narrow, but Unicode lets the sequence
  advance two columns, so it is projected as the whole sequence it is. The
  projection lives in the presentation layer, over the renderer's already-public
  `codePointWidth`; it is deliberately lossy and non-injective, and the committed
  banner carries the full name.
  
  **The erase uses what was actually drawn.** `setLive` now caches the CLAMPED
  cursor placement, so an out-of-range requested row can no longer make the next
  erase descend below the region and leave its top rows. A redraw that repeats the
  same logical lines at a new width is no longer skipped, because the terminal has
  reflowed the pixels in between. The region is also bounded to the terminal
  height at the composition seam: the stream view now honours the row budget every
  other view was given, the status line yields when the composition has spent the
  terminal, and the composer falls back to its unframed form rather than drawing
  three rows onto a two-row screen.
  
  **Overlay disposal is transactional too.** A disposer that throws no longer
  skips the redraw that makes the base UI authoritative, and teardown disposes
  every mounted overlay instead of stopping at the first failure and leaking the
  rest.
  
  **Streamed output is attempt-scoped.** `agent/assistant-stream` frames now
  carry their `attemptId` through the listener: `start` adopts a new attempt and
  discards any predecessor's transient text, and a `chunk`/`end` from a different
  attempt is ignored. Ordering across attempts is an implementation property of
  the loop, not a published guarantee, and a late `end` could otherwise reset the
  next attempt's buffer and make the durable settlement re-emit a reply the reader
  had already seen.
  
  **A trailing-whitespace boundary is presentation-equivalent on either channel.**
  The equivalence added for reasoning now applies to text too: the assembler can
  return a block that differs from the joined deltas only by a trailing line break
  that the rows trim anyway, and the reasoning-only check let the text channel
  reprint the whole reply under already-committed scrollback.
  
  The campaign also confirmed a limitation it could not fix within the
  native-scrollback model: a terminal that reflows a narrowed live region into
  more rows than the screen can hold strands the overflow, and the terminal's
  post-reflow cursor position cannot be derived, so climbing the reflowed count
  would erase committed scrollback instead. `Screen` therefore keeps the drawn
  geometry, the design document states the achievable contract, and
  `tests/live-region-oracle.spec.ts` names the case rather than hiding it.

## 0.21.0

## 0.20.0

## 0.19.0

## 0.18.0

## 0.17.0

### Minor Changes

- f06e8b8: Attach durable Harness-backed raster images with `/image` while keeping `@path` textual.

## 0.16.0

### Minor Changes

- 98035a1: Expose Harness's Queue and Steer delivery as a reader's choice, and teach the empty composer to say which one is in force.
  
  Pressing `enter` while a turn runs used to call whichever Agent verb the agent's status made available, which was always `steer` — so every busy submission joined the reasoning already under way and a follow-up turn could not be asked for. It is now a preference. `/enter queue` and `/enter steer` set it, bare `/enter` asks, and the default is `queue`, matching the adopted Harness generation's own Web client. `ctrl-enter` sends the other way for one message where the terminal's enhanced keyboard encoding can distinguish it, is adjudicated by the suggestion list exactly as `enter` is so the modifier changes only the delivery and never the submitted text, and does exactly what `enter` does where the terminal cannot send it — so nothing is lost or duplicated, and the composer never advertises the key. The choice is stored in the `dshline` settings namespace beside the theme, so it survives reopening a session; a profile with no settings provider keeps it for the process and says it could not be stored.
  
  The empty composer now reads `ask anything · / menu` when idle and `type to queue` or `type to steer` while a turn runs, shedding whole segments as the terminal narrows. That also fixes a latent overflow: the hint used to be fitted with a wrapping helper, so below nineteen columns the empty composer drew an extra row it had not budgeted for, which on a short terminal pushed the live region past the screen.
  
  The status line's pending-input segment now names which of Harness's two boundary lists is waiting — `1 queued`, `1 steering`, or `2 pending` for a mixture — read live from the agent's inbox rather than counted from submissions. `ctrl-c` still discards pending input along with the turn, and now says how many prompts went with it.
- a549342: Make the Sessions browser a picker first and an inspector second.
  
  The `/sessions` list was answering one question — which session — while drawing
  every fact Harness could state about each row. An ordinary row is now a title
  and a relative age. The only mark that stays on the right is `open`, for the
  session the window is already driving, because that is the row reopening
  refuses. Workspace, origin, availability, lineage, event count, parent, and
  session id moved behind `→`, which discloses one session with its own facts and
  its own actions (find in this session, lineage, and rename where it is valid).
  
  That is also a cost change, not only a visual one. The bounded `listEvents()`
  read behind an event count and a last-activity time used to be taken for the
  selected row, so every arrow press loaded and surface-folded a whole session
  log. It is now taken when the surface that presents those facts is opened.
  Ordinary browsing is one `listSessions()` and one batched `readTitleSnapshots()`
  observation, and nothing else.
  
  Filters left the per-session action menu for `ctrl-f`. They narrow the corpus
  rather than the row under the cursor, and offering them under one row's title
  said otherwise. A ctrl gesture rather than a bare `f` because every printable
  character in this browser is already search input; `ctrl-f` is new to the
  renderer's key vocabulary, in both the legacy and the enhanced encodings.
  
  The keyboard model is now: type to search, `tab` for contents, `ctrl-f` for
  filters, `→` for details, `↵` to reopen. Session archival stays out: Harness
  owns it in the Workspace domain, but `archiveSession()` is one-way with no
  unarchive operation, and archive state is not a fact the session corpus
  publishes — so dshline neither offers an irreversible hide nor hides sessions
  out of the one surface that can still resume them.

## 0.15.0

### Minor Changes

- 7fac3cb: `ctrl-z` undoes the last draft edit and `ctrl-y` redoes it, in both keyboard
  formats. Consecutive typing joins into one undo step no matter how the terminal
  delivered it, while a cursor move, a completion acceptance, or a deliberate
  newline starts a fresh one. History keeps its own ownership: a recalled history
  line or a submitted prompt is a new baseline, so `ctrl-z` never walks back
  across history navigation or into a prompt that was already sent. Undo history
  is bounded (fifty steps, with a character budget for very large drafts) and
  lives only in the renderer — nothing is stored in Harness and nothing survives
  a session.

## 0.14.1

## 0.14.0

## 0.13.0

### Minor Changes

- 6ec3c7c: Give dshline one coherent visual root: the composer and every temporary overlay now draw through a shared frame (`dshline` anchored on the left, the workspace or the view's identity on the right, navigation help integrated into the bottom border), so a browser reads as the composer expanded rather than as a detached modal. The spinner changes from ten Braille frames to six arc frames. The renderer gains a generic `frame()` primitive — left and right top-border labels, an integrated bottom-border footer, and divider rows — while the existing `box()` API stays unchanged. Overlay key ownership, Harness authority, and overlay/Composer state remain fully separate; only presentation is shared.

## 0.12.0

### Patch Changes

- e3796f0: Coalesce live-region repaints instead of drawing once per request: redraws asked for within the same event-loop turn — streamed deltas, capability feeds invalidating together, a resize storm — now share one compose-and-write at the turn's end, and `Screen.setLive` skips output entirely when the wrapped frame and cursor already match what is on screen. A 300-delta burst measured 90% fewer terminal bytes (325 KB → 32 KB) and an 88% shorter render path; a thousand redundant invalidations with unchanged content now write nothing. Pixels changed behind the screen's back — `ctrl-l`'s display clear (now exposed as the window's `clear`) and terminal resizes — mark the frame stale once and repaint synchronously through the same scheduler, so no commit can land against wiped or reflowed pixels. Input stays same-turn: the collapsed paint still lands before the next poll cycle begins.
- d403603: Clarify snapshot-derived work wording with singular-aware subagent and job counts, and label parallel activity suffixes as calls.

## 0.11.0

### Minor Changes

- 7911fd4: Colour is now chosen by semantic role rather than by name, and `NO_COLOR` is honoured.
  
  Every call site said `style(text, 'red')`, which names an appearance instead of a meaning — written identically for a failed tool and for a removed line of a diff, so no second palette could ever move one without moving the other. `paint(text, 'error')` and a `Palette` of roles replace it throughout. The shipped palette emits exactly the bytes it always did, so there is no visual change.
  
  `NO_COLOR`, `FORCE_COLOR`, `COLORTERM`, and `TERM=dumb` are now respected; none of them was read before. A palette may be authored in 256-colour or 24-bit form, and declares its own sixteen-colour fallback per role rather than being approximated.
  
  New in `@dshline/renderer`: `paint`, `setPalette`, `activePalette`, `MARKDOWN_ROLES`, `sgr`, and the `Role`, `Palette`, `PaletteRoles`, `RoleColor`, `Sgr`, and `ColorDepth` types. `style`, `Style`, and `StyleName` remain exported and unchanged.
- 6e347ef: Add `/theme`, with five shipped palettes.
  
  `default` is unchanged. `high-contrast` avoids the dim attribute and bright black entirely, both of which the default palette leans on and both of which are the first thing to vanish on a washed-out display. `ember` and `tide` are warm and cool palettes for a dark terminal, and `paper` is for a light one.
  
  The last three are authored in 24-bit colour and each declares its own sixteen-colour fallback per role, so a terminal that cannot show one gets a reviewed decision rather than a nearest-colour approximation — and `/theme` names the fallback it used instead of degrading silently.
  
  A theme reaches new rows only: committed scrollback is never rewritten, so rows above the live region keep the colours they were printed with. Applying one is confirmed by a single line drawn in the new palette, and the live region redraws with it.
  
  The palette is a window preference, like the usage meter and the tool detail level — it survives reopening a session. User-authored palettes are not supported yet.

## 0.10.0

## 0.9.0

## 0.8.0

### Minor Changes

- c5b3b7c: Rename the project, both packages, and the command to `dshline`.
  
  `dsh-tui` named the implementation — a terminal UI — rather than the thing it is:
  the terminal-native frontend for the DeepSeek Harness plugin ecosystem. The
  architecture is unchanged. Harness still owns capabilities, state, runtime,
  persistence, lifecycle, authorization and policy; this project still owns terminal
  presentation and frontend UX, and native terminal scrollback remains the invariant
  every presentation decision answers to.
  
  What consumers must change, because there is no compatibility alias:
  
  - `@riesbri/dsh-tui` is now `@dshline/dshline`, and `@riesbri/dsh-tui-renderer` is
    now `@dshline/renderer`. Both are new registry identities; the version lineage
    continues from 0.7.1 rather than restarting.
  - The command is `dshline`, not `dshtui`.
  - The Harness profile these install into is `dshline`:
    `dsh plugin --profile dshline add @dshline/dshline`, then `dsh --profile dshline`.
  - The bundle's Cordis rows are `dshline` and `dshline-startup`, so a
    `cordis.patch.yml` or `settings.yaml` that configured the `tui` row — pricing,
    for instance — must name `dshline` instead.
  - Sessions this frontend creates are now identified `dshline-<uuid>`.
  
  `TuiSlots`, `TuiOverlay`, `TuiSlotName`, `TuiSlotView` and the `tui/render` event
  keep their names. There, `Tui` is the technical term for a terminal user interface —
  the generic slot vocabulary any frontend of this shape would need — not the old
  product brand, and renaming it would have cost the vocabulary without removing any
  branding.

> Released as `@riesbri/dsh-tui-renderer` through 0.7.1. The project was renamed to
> **dshline** after that release; entries below 0.8.0 record the old package
> identity as it was published, and are left as written.

## 0.7.1

### Patch Changes

- 30fb9dd: Bound the shared picker to the terminal, and let it be searched when it is long.
  
  `/model` over a gateway route offers whatever the provider advertises, which for
  OpenRouter or opencode is hundreds of models. The picker drew a row per choice,
  so it handed `Screen` a live region taller than the screen — and rows that have
  scrolled off cannot be reached or erased, which left duplicates in real
  scrollback and could clear output the picker never owned. The list is now a
  viewport over its rows, exactly as Work, Sessions, and Connect are.
  
  Past twelve choices it also grows a query box and filters as you type, with a
  counter that reports what the query left and what was offered separately. Below
  that nothing changes: a three-choice approval spends no row on a search box and
  typed characters stay meaningless there. A terminal too small to hold the frame
  now falls back to the selected choice and its keys rather than an unanswerable
  list, because an approval can arrive in any geometry.
  
  `/model`'s rows are now spelled `provider/model` — the argument the command
  accepts — with the provider's own display name under the selection when it adds
  something beyond the id. Filtering matches the label, so what you type is what
  you can see.

## 0.7.0

### Minor Changes

- e28e676: Add `/connect`, a Harness-native provider configuration browser.
  
  `/model` chooses among models that already exist; `/connect` is how a model comes
  to exist. It joins four Harness surfaces — the configurable-provider directory
  and registered routes from `ctx.llm`, the user-settings document through
  `ctx.settings`, credential presence through `ctx.credentials`, and the login
  flows on `ctx.authorization` — into one bounded overlay, and configures them
  through the seam that owns each.
  
  There is no provider list and no login protocol in this frontend. A route is
  offered because a mounted adapter declared it configurable, a profile's
  credential field is found by its schemastery `credential-ref` role rather than
  by a field name, and an authorization flow is rendered from the seam's neutral
  notice and prompt vocabulary, so a surface that renders one flow renders all of
  them. A sign-in page and device code are committed to native scrollback, where
  they can be selected and copied.
  
  Because both write the same settings namespace and the same credential
  reference, a change made here is visible on the official web Models page and the
  other way round, and `/model` sees a newly activated route's models with no
  further step.
  
  Closing the browser withdraws any sign-in it started, including one waiting on a
  browser callback with no prompt on screen, so nothing from a withdrawn attempt
  surfaces afterwards.
  
  The renderer gains `ctrl-r` in its key tables, which the browser uses to ask
  Harness again, and `tailToWidth`, the suffix twin of `truncateToWidth` that
  keeps an input field's newest characters in view.

## 0.6.0

## 0.5.1

## 0.5.0

### Minor Changes

- cd6e737: Refresh dsh-tui's plugin-native project positioning and terminal architecture visuals.

## 0.4.0

### Minor Changes

- 599129d: Add a bounded `/work` overlay and optional status summary for generic DeepSeek Harness jobs and subagents.
- 2fdf6cd: Present Harness-owned Todo projections through a bounded read-only `/todos` overlay and compact status summary.

## 0.3.2

### Patch Changes

- 35de732: Keep exact-width composer navigation, recalled drafts, and review overlays correct at terminal boundaries.

## 0.3.1

## 0.3.0

### Minor Changes

- 069d97c: Improve terminal interactions + CI
