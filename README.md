# dshline

English | [中文](README.zh.md)

**A terminal-native frontend for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).**

An agent in your terminal — not instead of it. Finished output stays in your terminal's own scrollback; only a bounded live region redraws.

dshline runs in-process as a direct consumer of Harness capabilities rather than creating a parallel agent runtime or state layer.

**Website:** [dshline.xyz](https://dshline.xyz)

**Prefer a standalone app?** [dshrs](https://github.com/riesbri/dshrs) is my newer terminal UI for DeepSeek Harness, written in Rust, for macOS (Apple silicon) and Linux.

[![npm](https://img.shields.io/npm/v/%40dshline%2Fdshline?color=ff6b35&labelColor=black&style=flat-square)](https://www.npmjs.com/package/@dshline/dshline)
[![CI](https://img.shields.io/github/actions/workflow/status/riesbri/dshline/ci.yml?branch=main&color=369eff&labelColor=black&logo=github&style=flat-square&label=ci)](https://github.com/riesbri/dshline/actions/workflows/ci.yml)
[![OpenSSF Scorecard](https://img.shields.io/ossf-scorecard/github.com/riesbri/dshline?color=c4f042&labelColor=black&style=flat-square&label=scorecard)](https://scorecard.dev/viewer/?uri=github.com/riesbri/dshline)
[![license](https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square)](LICENSE)

## See it in action

<p align="center">
  <img src=".github/assets/dshline-demo.gif" alt="Scripted dshline demo: choose a model, follow two subagents in /work, and review the fix that restores the missing train stop." />
</p>

## Install

```sh
npm install -g @deepseek-ai/dsh @dshline/dshline
dshline
```

The first run asks once before letting Harness create the `dshline` profile and install this package into it. It needs `pnpm` on your `PATH`, because the harness installs profile plugins with pnpm; it checks before it changes anything and says so if it is missing. See [Install](docs/install.md) for requirements, verification, explicit setup with `dshline --setup`, and source installs.

**Harness compatibility:** dshline supports one Harness generation at a time. If npm reports a dependency conflict or `/setup` reports a Harness version mismatch, do not use `--force` or `--legacy-peer-deps`; see [Installation → Harness version mismatch](docs/install.md#harness-version-mismatch).

> [!WARNING]
> Sandbox and tool permissions are controlled by the active Harness profile; ordinary tool calls may run without per-call review. See [Permissions and the sandbox](docs/usage.md#permissions-and-the-sandbox) before using dshline on important code.

## Why dshline?

Harness plugins publish capabilities; dshline presents supported capabilities natively in the terminal. It consumes Harness contracts rather than creating separate provider runtimes, state stores, or policy.

`Harness plugin → standard capability → dshline presentation adapter → native terminal UI`

Harness owns capabilities, state, runtime, persistence, and policy. dshline owns terminal presentation.

<p align="center">
  <img src=".github/assets/dshline-architecture.svg" alt="Top-to-bottom diagram: Harness plugins, standard ctx capabilities, dshline adapters, TuiSlots / Screen, and the native terminal. Subagents and jobs share the Work adapter; finished output goes to real scrollback and only a bounded live region redraws." />
</p>

### Generic capability integration

dshline integrates through standard Harness capabilities instead of provider-specific code. Work consumes `ctx.jobs` and `ctx.subagents`; Sessions uses `ctx.sessionQuery`; `/connect` uses Harness's model, settings, credentials, and authorization services; `/plugins` reads and switches the running agent's composition through `ctx.agentPresets`; `/profiles` reads the profile roster through Harness's own home-path service and forwards every change to `dsh plugin`. New providers can therefore flow through existing interfaces without requiring a dedicated dshline implementation. A real Codex provider has already passed this boundary through generic `ctx.subagents` and `ctx.jobs` presentation, with no provider-specific dshline production code; see [Provider acceptance](docs/provider-acceptance.md).

It ships no provider list and no login protocol: `/connect` offers whatever the mounted adapters declare configurable and runs whatever flows Harness has registered, so the same providers are reachable from the terminal and from the official web Models page, over one settings document and one credential store.

See [Architecture](docs/architecture.md) for the capability model and current adapter boundaries.

### Native terminal by design

Finished output is committed to real terminal scrollback and never rewritten. Normal scrolling, selection, and copying keep working while dshline redraws only a bounded live region. The Harness-independent renderer stays small, dependency-light, and focused on terminal correctness: widths, Unicode, escaping, keys, and safe redraws.

See [Design](docs/design.md) for the terminal invariants and [Comparison](docs/comparison.md) for the trade-offs.

## Use dshline

Type `/` to discover the commands and capabilities available in the active Harness profile.

- `/new` — start a fresh session in the current workspace; the previous one is reopenable when the active Harness profile provides session persistence
- `/clear` — wipe the screen and start a fresh session in the current workspace, like `/new`; the previous one is reopenable when the active Harness profile provides session persistence
- `/image <path>` — stage a PNG, JPEG, WebP, or GIF as a real Harness image for the next prompt; `@path` remains a textual reference
- `/attach <path>` — attach any file verbatim for the next prompt, as a real Harness file; `@path` remains a textual reference and `/image` remains the image gesture
- `/sessions` — browse and resume Harness sessions
- `/worktrees` — choose a working directory represented in your Harness session history, then a conversation there or a new one
- `/work` — inspect subagents and jobs
- `/subagents` — browse this session's durable subagent conversations, inspect one, and continue a continuable child; also reachable with `c` from `/work`
- `/connect` — configure providers through Harness
- `/plugins` — browse, search, and customize the running agent's Harness preset composition
- `/profiles` — browse Harness profiles and the bundles each one composes; install, update, or remove one
- `/todos` — inspect projected Todo state
- `/model` — switch registered models
- `/theme` — choose the colour palette this window draws with

[Usage](docs/usage.md) covers keys, sessions, commands, and permission guidance.

## Contributing

Contributions are welcome, especially generic capability adapters, terminal robustness, cross-platform verification, Unicode/CJK correctness, sessions, attachments, and focused UX improvements. Start with [CONTRIBUTING.md](CONTRIBUTING.md), then read [AGENTS.md](AGENTS.md) and the canonical [Roadmap](ROADMAP.md).

## Documentation

- [Install](docs/install.md)
- [Usage](docs/usage.md)
- [Architecture](docs/architecture.md)
- [Design](docs/design.md)
- [Roadmap](ROADMAP.md)
- [Comparison](docs/comparison.md)
- [Contributing](CONTRIBUTING.md)
- [Security](SECURITY.md)

## License

[MIT](LICENSE). Not affiliated with or endorsed by DeepSeek.
