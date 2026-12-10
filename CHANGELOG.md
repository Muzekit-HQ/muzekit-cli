# Changelog

## [0.1.0] - 2026-12

The first release. Full docs: https://muzekit.com/docs/cli

### Added

- `muzekit login` signs in with your browser as a team member; `MUZEKIT_API_KEY`, `--api-key` or `login --with-key` use a Test or Live key instead.
- `muzekit init` adds the editor to the app in the current folder for its stack, and `muzekit status` checks how far setup has come.
- `muzekit templates list/get/params/create/duplicate/pull/push/delete`, `muzekit render`, `muzekit renders list/get`, `muzekit batch`.
- `muzekit users list/get/usage`, `muzekit sessions create`, `muzekit usage`, `muzekit brand`, `muzekit webhooks list/create/test`, `muzekit team list`, `muzekit copy-to-live`.
- `muzekit docs` and `muzekit docs search` read the docs live from muzekit.com.
- `muzekit tools` runs Muzekit MCP tools from the terminal, `muzekit api` calls any endpoint, `muzekit agent setup` connects a coding agent, `muzekit context` prints a brief for an agent.
- JSON output when piped, errors on stderr with stable codes and exit codes.
