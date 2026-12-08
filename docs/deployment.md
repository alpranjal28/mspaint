# Deployment

draw.app runs on one Linux server with Docker: Postgres, the three apps and
Caddy, all from [`deploy/`](../deploy). Caddy serves everything on one
domain over HTTPS:

```
https://DOMAIN/api/*  ->  http:3030   (prefix stripped: /api/signin -> /signin)
wss://DOMAIN/ws       ->  ws:8080
https://DOMAIN/*      ->  web:3000
```

One domain matters: the refresh cookie must be first-party. Split the web
app and the API across domains (say Vercel plus Render) and browsers stop
sending the cookie, so sessions end every time the access token expires.

Run **exactly one** `http` and one `ws` container. Rate-limit counters and
live room state are in memory, per process.

The live server runs on **Bun** for its memory: in the load test (600
people in rooms of 10) it held about 105 MB where Node grew to 250 MB, and
went back to about 100 MB when everyone left, where Node stayed at 240 MB.
On a small VM that's room for Postgres. The Node build is still made; to
switch back, set the `ws` target's `CMD` to `["node", "dist/index.js"]`.

| File | What |
| --- | --- |
| `deploy/Dockerfile` | One monorepo build; `migrate`, `http`, `ws` and `web` are targets on top of it and share its layers. `ws` runs on Bun (`src/bun.ts`, the binary copied in from `oven/bun`); the rest on Node |
| `deploy/docker-compose.yml` | The stack. Only Caddy publishes ports (80, 443). |
| `deploy/Caddyfile` | HTTPS, routing, security headers |
| `deploy/.env.example` | The three settings: `DOMAIN`, `JWT_SECRET`, `POSTGRES_PASSWORD` |
| `deploy/backup.sh` | Nightly `pg_dump`, keeps 14 days |

The compose file sets the rest: `NODE_ENV=production`,
`CORS_ORIGINS=https://DOMAIN`, `TRUST_PROXY=1` on both `http` and `ws`
(Caddy is one hop; it overwrites any client-sent `X-Forwarded-For`; the
per-IP limits need it), and the web app's API and WebSocket URLs, which are
baked in at build time from `DOMAIN`.

Each container has a memory cap (`mem_limit`): Postgres and web 1 GB, the
API, the live server and migrate 512 MB, Caddy 256 MB, about 3.5 GB in all.
A container that goes past its cap is restarted on its own instead of
starving the rest. `docker stats` shows how close each is.

## Server: Oracle Cloud Always Free

Any VPS with Docker works (Hetzner, DigitalOcean, ...). This section covers
Oracle's free tier. Limits are as of 2026, so check Oracle's Always Free page.

### Account

1. Sign up at cloud.oracle.com. It asks for a card, for verification only.
2. Choose the **home region** carefully: it's permanent, and free Arm VMs
   only run there. If a busy region says "out of capacity", a smaller one
   usually has room.
3. Upgrade to **Pay As You Go** (Billing → Upgrade) and set a budget alert
   of 1 unit of your currency. Always Free resources stay free. Free-tier
   accounts have idle VMs reclaimed (CPU, network and memory all low for 7
   days), and a quiet whiteboard looks idle; Pay As You Go accounts don't.

### VM

Compute → Instances → Create:

| Setting | Value |
| --- | --- |
| Image | Ubuntu 24.04 (aarch64) |
| Shape | `VM.Standard.A1.Flex`, 2 OCPU / 12 GB (free allowance: 4 OCPU / 24 GB in total) |
| Boot volume | 50–100 GB (200 GB free in total). The images take about 3 GB. |
| Network | VCN with a public subnet, public IPv4 |
| SSH | Your public key |

The free AMD micro VM (1 GB RAM) can't build the web app.

### Firewall: two layers

1. **Cloud:** VCN → Security Lists → Default: add ingress TCP 80 and 443
   (and UDP 443 for HTTP/3) from `0.0.0.0/0`.
2. **On the VM:** Oracle's Ubuntu image ships iptables rules that reject all
   but SSH. Don't use `ufw`; insert above the REJECT rule:

   ```sh
   sudo iptables -I INPUT 5 -p tcp --dport 80 -m state --state NEW -j ACCEPT
   sudo iptables -I INPUT 5 -p tcp --dport 443 -m state --state NEW -j ACCEPT
   sudo iptables -I INPUT 5 -p udp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```

Never open 3000, 3030, 8080 or 5432: only Caddy faces the internet.

### Prepare the VM

```sh
ssh ubuntu@<public-ip>
sudo apt update && sudo apt -y upgrade
sudo apt -y install unattended-upgrades git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu        # then log out and back in

# Swap, so the build doesn't run out of memory
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Check `PasswordAuthentication no` in `/etc/ssh/sshd_config`.

### DNS

Point an **A record** for your domain at the VM's public IP **before** the
first start, or Caddy can't get a certificate. The IP lasts as long as the
VM; to keep it across a rebuild, make it reserved (Networking → IP
Management).

## First deploy

```sh
git clone <repo> mspaint && cd mspaint
cp deploy/.env.example deploy/.env
nano deploy/.env    # DOMAIN, and `openssl rand -hex 32` for each secret
docker compose -f deploy/docker-compose.yml up -d --build
```

Build on the server itself: it's Arm, and a native build gets the right
Prisma engine and bcrypt binary without extra flags. The first build takes a
few minutes. `migrate` applies migrations and exits; the servers start
after it succeeds. Then open `https://DOMAIN` and sign up.

Check on it:

```sh
cd mspaint/deploy
docker compose ps                    # all Up; migrate Exited (0)
docker compose logs -f http ws       # server logs
docker compose logs caddy            # certificate problems show here
```

## Updating

```sh
cd mspaint && git pull
docker compose -f deploy/docker-compose.yml up -d --build
docker image prune -f                # drop the old layers
```

New migrations run automatically. Open canvases reconnect by themselves when
`ws` restarts.

## Backups

```sh
crontab -e
0 3 * * * /home/ubuntu/mspaint/deploy/backup.sh
```

Dumps go to `~/backups` and are kept 14 days. For a copy off the server,
sync that folder to Oracle Object Storage (20 GB free) with `rclone`.

Restore:

```sh
gunzip -c ~/backups/mspaint-DATE.sql.gz \
  | docker compose -f deploy/docker-compose.yml exec -T postgres psql -U mspaint mspaint
```

## Secrets

- `deploy/.env` is gitignored. Keep a copy in your password manager.
- Changing `JWT_SECRET` signs everyone out.
- `POSTGRES_PASSWORD` is only read when the database is first created.
  Changing it later needs `ALTER USER mspaint PASSWORD '...'` inside Postgres
  as well.

## Trying it locally

The stack runs locally with `DOMAIN=localhost`. Caddy then uses its own
certificate, so the browser warns once. Use a separate env file so no
`deploy/.env` is left behind:

```sh
printf 'DOMAIN=localhost\nJWT_SECRET=%s\nPOSTGRES_PASSWORD=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 24)" > /tmp/mspaint-prod.env
docker compose -f deploy/docker-compose.yml --env-file /tmp/mspaint-prod.env up -d --build
# ... https://localhost ...
docker compose -f deploy/docker-compose.yml --env-file /tmp/mspaint-prod.env down -v
```

Its project is `mspaint-prod`, so it never touches the dev database. It does
need ports 80 and 443 free. The e2e suite can't run against it: Caddy
ignores the suite's fake client IPs, so it hits the sign-up limit after 5
accounts. That is the intended behaviour in production.
