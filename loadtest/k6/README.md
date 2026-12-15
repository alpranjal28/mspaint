# k6 load tests

Two scenarios aimed at the paths that matter most under load:

| Script | What it does | Key metrics |
| --- | --- | --- |
| `ws-draw.js` | `ROOMS` × `PER_ROOM` clients connect to the live server, subscribe, send cursors (25/s) and draws (`DRAW_HZ`/s). Each draw is a DB lookup and insert, then a send to the whole room. | `draw_confirm_ms` (draw → its own `broadcasted` echo), `draws_unconfirmed`, `cursor_relay_ms`, `subscribe_ms` |
| `http-shapes.js` | Opens seeded boards with `GET /room/:id/shapes`, paging until `next` is null, like the canvas. | `board_open_ms{size:…}`, `http_req_duration{name:shapes}` |

`apps/ws-backend/bench/run.mjs` is the other load test. It compares server
variants (Node vs Bun). These scripts point at whatever stack is running and
add ramping, thresholds and the HTTP side.

## Install k6

A k6 recent enough to have `k6/websockets` and `k6/timers` (v0.52+): see
<https://grafana.com/docs/k6/latest/set-up/install-k6/>, or use Docker. With
Docker, `--network host` lets k6 reach `localhost`:

```sh
docker run --rm -i --network host -v "$PWD/loadtest/k6:/k6" -w /k6 grafana/k6 run ws-draw.js
```

## Run

Start the stack with `pnpm dev:local`. To test what production runs (Bun),
stop the Node live server and run `pnpm --filter ws-backend start:bun` on
8080.

```sh
# Live drawing: 10 rooms x 10 clients, 2 draws/s each, 60s
k6 run loadtest/k6/ws-draw.js
k6 run -e ROOMS=30 -e PER_ROOM=10 -e DRAW_HZ=5 -e RAMP=30 -e HOLD=120 loadtest/k6/ws-draw.js

# Opening boards: seed once, then run (reuses .seed.json)
node loadtest/k6/seed-shapes.mjs --sizes 1000,10000,50000
k6 run -e VUS=50 -e HOLD=2m loadtest/k6/http-shapes.js
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_HTTP` / `BASE_WS` | `http://localhost:3030` / `ws://localhost:8080` | Where the stack is |
| `ROOMS`, `PER_ROOM` | 10, 10 | `ws-draw.js`: rooms and clients per room (one VU each) |
| `DRAW_HZ`, `CURSOR_HZ` | 2, 25 | Per client. Writes over 50/s sustained (1000 burst) are **dropped silently**, and show up as `draws_unconfirmed`. |
| `RAMP`, `HOLD` | 20, 60 | `ws-draw.js`: seconds to connect everyone, and seconds each stays |
| `VUS`, `RAMP`, `HOLD`, `THINK`, `LIMIT` | 20, `30s`, `1m`, 1, 1000 | `http-shapes.js`: concurrent openers, stages, pause between opens, page size |
| `SEED_FILE` | `./.seed.json` | `http-shapes.js`: written by `seed-shapes.mjs` |

## Things to know

- **Not against production.** Production's per-IP limits (600 requests/min,
  60 new sockets/min) apply to the k6 machine as one IP, because Caddy sets
  `X-Forwarded-For` itself. It's also the only server. Use the local stack or
  a staging copy. Locally, loopback is exempt from those limits, and setup
  sends a made-up `X-Forwarded-For` (the dev stack trusts it) to get past the
  5 sign-ups an hour per IP.
- **Seeding** signs up test accounts over the API (`@e2e.mspaint.test`).
  `seed-shapes.mjs` writes shapes straight into Postgres through
  `docker exec mspaint-postgres psql`, three rects to every 40-point pencil
  stroke.
- **Cleanup:** `node loadtest/k6/cleanup.mjs` deletes the k6 accounts
  (`k6-…@e2e.mspaint.test`) with their rooms, shapes and comments. The e2e
  suite's teardown also deletes them, along with every other test account.
  Delete `.seed.json` with them: its tokens and rooms are gone.
- Watch Postgres while `ws-draw.js` runs (`docker stats mspaint-postgres`).
  Every draw is a query and an insert.
