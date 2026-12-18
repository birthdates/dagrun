# Contributing to dagrun

Thanks for your interest in contributing to `dagrun`!

## Development Setup

```bash
git clone https://github.com/birthdates/dagrun.git
cd dagrun
npm install
npm test
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run build` | Compile `src/` to `dist/` with strict TypeScript |
| `npm run typecheck` | Typecheck both `src/` and `tests/` without emitting |
| `npm test` | Build `src/` and `tests/` and execute `node --test` |
| `npm run demo` | Run `dagrun analyze` on the sample monorepo CI manifest |
| `npm run render-docs` | Regenerate all four SVG previews in `docs/images/` |
| `npm start` | Launch the interactive Web Studio on `http://127.0.0.1:4173` |

## Guidelines

1. Keep `src/core/` free of Node I/O dependencies so algorithms remain pure and easily reusable.
2. Add unit tests under `tests/` for new features, parsers, or edge cases.
3. Run `npm run typecheck && npm test` before opening a pull request.
4. All contributions are licensed under **GPL-3.0-only** matching [`LICENSE`](./LICENSE).
