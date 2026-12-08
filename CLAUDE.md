# draw.app

A collaborative whiteboard. The web app is Next.js, with an Express HTTP API,
a `ws` live server, and Prisma on Postgres, in a pnpm and Turborepo monorepo.

**Read before changing things:**

- [docs/design-system.md](docs/design-system.md): UI tokens, component classes,
  canvas chrome, copy voice. Required for any UI work.
- [docs/deployment.md](docs/deployment.md): the production stack in
  `deploy/` (Docker, Caddy, one domain) and the Oracle Cloud setup.
- [docs/conventions.md](docs/conventions.md): layout, auth helpers, the API
  and WS protocol, the shape `Payload` back-compat rules, migrations, security
  rules.

## Essentials

- Run everything with `pnpm dev:local`. Postgres runs in docker on **5434**,
  web on 3000, HTTP on 3030, WS on 8080. If `pnpm` is missing, use
  `npx pnpm@8.15.6`.
- Type-check with `pnpm check-types`. Build the web app with
  `NODE_ENV=production`.
- End-to-end tests: `pnpm test:e2e`, with the stack running. Add or update
  a spec in `e2e/tests/` for behaviour you change (see the Testing section
  in `docs/conventions.md`).
- Use design tokens only (`paper`, `ink`, `vermilion`, `sun`, `mint`,
  `cobalt`, `slate`) and the classes in `globals.css` (`btn-*`, `card`,
  `field`, `eyebrow`). Don't use raw colors.
- Make every API call through `authedRequest` in `apps/web/src/lib/auth.ts`.
  Gate pages with `useRequireAuth` / `useRedirectIfAuthed`.
- Room access means owner or `RoomParticipant.status === "approved"`, checked
  on **every** HTTP route, WS subscribe, and WS write. Use the shared helpers
  (`roomAccess` and friends in `@repo/db-config`, `requireRoom` in the HTTP
  routes). Don't write the rule out by hand.
- Deletes cascade in the schema. A new table under a room or comment gets
  `onDelete: Cascade`.
- New `Payload` or shape fields must be optional with a default. Never break
  stored shapes.
- Migrations must be additive with defaults.
- Don't delete `apps/web/.next` while the dev server is running.
- New server env vars go in `globalPassThroughEnv` in `turbo.json`, because
  strict mode drops anything undeclared.
