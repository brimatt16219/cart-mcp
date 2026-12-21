# Contributing

## Workflow

`main` is always releasable. All changes reach it through a pull request.

1. Branch from `main`. Name the branch `<type>/<short-description>`, for example `feat/checkout-state-machine` or `docs/research-and-architecture`.
2. Commit in small steps using [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `ci:`. Use the imperative mood and say why in the body when it is not obvious.
3. Open a pull request. Describe what changed, why, and how it was tested.
4. CI must pass: lint, type check, tests.
5. Squash-merge. The pull request title becomes the commit on `main`, so it follows the same convention.

Keep each pull request to one concern. A change to behaviour comes with tests in the same pull request.

## Design changes

Read [docs/architecture.md](docs/architecture.md) first. A change that alters a decision in [docs/adr/](docs/adr/README.md) needs a new decision record that supersedes the old one; accepted records are not edited after the fact.

A change to a tool's name, arguments or result shape must update [docs/tool-surface.md](docs/tool-surface.md) in the same pull request.

## Layer rules

- `src/domain/` imports nothing outside itself and performs no I/O.
- `src/app/` depends on `src/domain/` and `src/ports/` only.
- Business rules do not go in `src/mcp/` or `src/http/`.
- No tool may accept or return payment credentials, a street address or an email address.

## Development

Requires Node 24 or later and pnpm 12.

```sh
pnpm install
pnpm check       # lint, type check and tests
pnpm test        # tests only
pnpm dev         # HTTP server with reload
```

These commands exist once the scaffold lands.

## Security

Report vulnerabilities through a private GitHub security advisory, not a public issue. See [docs/security.md](docs/security.md).
