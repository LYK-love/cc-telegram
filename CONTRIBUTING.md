# Contributing

Use Node.js 22 or newer. Source lives in `src/`, operational scripts in `scripts/`, tests in `tests/`, and detailed documentation in `docs/`.

```sh
npm install
npm run check
npm test
```

Unit tests use fake transports and do not contact Telegram or Claude. On Linux, tests also validate generated units with `systemd-analyze` if installed. Tests write temporary files under the ignored `.test-tmp/` directory. Do not commit credentials, `.env`, Claude transcripts, Telegram downloads, or runtime state.

For changes to the TUI integration, follow the same-session smoke test in [workflows](docs/workflows.md). Report exactly what was tested: configuration tests do not establish that a live channel or service works. Keep changes to permission modes, account allowlists, session selection, and process lifecycle explicit and covered by behavioral tests.

Keep the main README concise and in Chinese. Put detailed operational explanations in `docs/`. Update the CLI help and documentation when changing user-facing commands. Credit external designs and dependencies in [credits](docs/credits.md); preserve any license notices if adding third-party source.

Describe the problem, resulting behavior, and validation in pull requests. Report tool versions and redacted logs when filing a bug. Never include your bot token, authentication files, or full conversation transcripts in public reports.
