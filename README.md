# Muzekit CLI

Add the [Muzekit](https://muzekit.com) white-label editor to your app from the terminal or a coding agent, render templates, open editor sessions for your users, and read the docs live.

[![npm](https://img.shields.io/npm/v/muzekit)](https://www.npmjs.com/package/muzekit)

## Install

```bash
npm install -g muzekit         # or run it without installing: npx muzekit <command>
```

Needs Node.js 20 or newer.

## Sign in

```bash
muzekit login                       # in your browser, as a member of your editor's team
export MUZEKIT_API_KEY=mk_test_...  # or an API key, for agents, CI and servers
```

An API key (`MUZEKIT_API_KEY`, `--api-key` or `muzekit login --with-key`) wins over a browser sign-in. `muzekit whoami` shows which one is in use.

## Add the editor to your app

```bash
muzekit init       # writes the session route and the editor page for your stack
muzekit status     # how far setup has come: key, editor opened, templates, Live
```

## Templates, renders and users

```bash
muzekit templates list
muzekit templates params tpl_123
muzekit render tpl_123 -m title="Summer sale" --format png --out card.png
muzekit templates pull tpl_123 --out card.json    # edit the design as JSON
muzekit templates push tpl_123 --file card.json
muzekit users list
muzekit sessions create --user user-123 --mode fill --template tpl_123
```

Test is the default. Live needs `--live`, and a change in Live also needs `--yes`.

## For coding agents

- Every command prints JSON when it isn't run in a terminal (or with `--json`). Errors go to stderr with a code, the next step and a fixed exit code.
- `muzekit context` prints a short brief: the setup status, the rules and the commands to use.
- `muzekit commands` lists every command and flag as JSON.
- `muzekit docs search <words>` and `muzekit docs <page>` read the docs live from muzekit.com, never a copy.
- `muzekit agent setup` adds the Muzekit MCP server and agent skills to Claude Code and Cursor.

## Docs

Every command and flag: https://muzekit.com/docs/cli

## Source

This repository is published from Muzekit's main codebase on each release, so pull requests here are copied over by hand. Issues and ideas are welcome. Full docs: https://muzekit.com/docs/cli

```bash
npm install
npm test
npm run build   # dist/muzekit.js
```
