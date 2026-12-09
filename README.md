# draw.app

[![CI](https://github.com/alpranjal28/mspaint/actions/workflows/ci.yml/badge.svg)](https://github.com/alpranjal28/mspaint/actions/workflows/ci.yml)
[![Test report](https://img.shields.io/badge/test%20report-Playwright-2EAD33?logo=playwright&logoColor=white)](https://alpranjal28.github.io/mspaint/)

A real-time collaborative whiteboard: sketch on a shared canvas and see
everyone else's strokes, cursors and comments appear live.

**Live:** <https://draw.altherius.in> · **Latest test report:**
<https://alpranjal28.github.io/mspaint/>

![The draw.app canvas](docs/images/canvas-intro.png)

## Features

- **Drawing:** shapes, connectors that stay attached, pens and a
  highlighter, text, sticky notes, frames, images, hand-drawn fills,
  snapping, groups and layers.
- **Together:** live cursors and presence, a laser pointer, presenting
  (everyone follows your view), comments with replies, and join requests
  the room owner approves. Viewers can watch without editing.
- **Offline-tolerant:** edits made while the connection is down are kept
  and saved when it's back; every write counts as saved only once the
  server confirms it.
- **Export** to PNG, SVG and PDF, and touch support: one finger draws, two
  pinch-zoom and pan.

## How it's built

A pnpm and Turborepo monorepo:

| Part | What |
| --- | --- |
| `apps/web` | Next.js 15 and React 19: the UI and the canvas engine (`draw/Game.ts`). |
| `apps/http-backend` | Express API: auth (JWT with a refresh cookie), rooms, membership, history, images. |
| `apps/ws-backend` | WebSocket server for live drawing, cursors and join gating. Runs on Bun in production. |
| `packages/db-config` | Prisma schema and migrations for PostgreSQL, and the one room-access rule both servers use. |
| `packages/common` | Zod schemas shared by the frontend and both servers. |
| `e2e` | Playwright end-to-end tests against the full local stack. |

Production is one Linux server running Docker: Postgres, the three apps and
Caddy on a single domain ([docs/deployment.md](docs/deployment.md)).

## Testing

Every push and pull request runs the production build, the type checks
and the full end-to-end suite in GitHub Actions. The report from the
latest run on `main` is published at
<https://alpranjal28.github.io/mspaint/>.

The suite is **114 Playwright tests in 53 files**:

- **Canvas (`e2e/tests/canvas`):** one spec per feature, written as a
  sequence of `test.step`s and run in a real browser against the real
  servers and database. Several open two browser contexts as two people in
  one room, to check that drawing, presence, comments and presenting sync
  live, including while one of them is offline.
- **API (`e2e/tests/api`):** HTTP and WebSocket behaviour without a
  browser: tokens and refresh, join approval and removal, what an outsider
  can't read or write, rate limits, reconnects and input hardening.
- **Accessibility (`e2e/tests/a11y`):** axe-core checks for WCAG 2.2 A and
  AA on every page. Issues from the first audit that aren't fixed yet are
  listed in the spec with the reason, so anything new fails the build.
- **Cross-browser:** everything runs in Chromium; sign-in and the core
  canvas features run in Firefox too.

Each test makes its own accounts and rooms through the API, so tests run
in parallel without sharing state, and a global teardown deletes every test
account. The canvas exposes its sync state (`data-loaded`, `data-moving`,
`data-unsaved`) so tests wait for the board to settle instead of sleeping.
More in [docs/conventions.md](docs/conventions.md#testing-e2e).

## Running it locally

Needs Node 18+, pnpm 8 and Docker.

```sh
pnpm install
pnpm dev:local     # Postgres in Docker and migrations, then web :3000, API :3030, WS :8080
```

Then, in another terminal:

```sh
(cd e2e && npx playwright install chromium firefox)   # once per machine
pnpm test:e2e                                         # the whole suite, about 3 minutes
pnpm test:e2e --ui                                    # watch and debug
```

## Docs

- [docs/conventions.md](docs/conventions.md): repo layout, the API and
  WebSocket protocol, the data model, security rules and testing.
- [docs/design-system.md](docs/design-system.md): UI tokens and components.
- [docs/deployment.md](docs/deployment.md): the production stack.
