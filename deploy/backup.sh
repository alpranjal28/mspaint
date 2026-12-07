#!/bin/sh
# Dumps the database to ~/backups and keeps the last 14 days.
# Cron (crontab -e):  0 3 * * * /home/ubuntu/mspaint/deploy/backup.sh
# Restore: gunzip -c FILE | docker compose -f deploy/docker-compose.yml exec -T postgres psql -U mspaint mspaint
set -eu
cd "$(dirname "$0")"
mkdir -p "$HOME/backups"
docker compose exec -T postgres pg_dump -U mspaint mspaint \
  | gzip > "$HOME/backups/mspaint-$(date +%F).sql.gz"
find "$HOME/backups" -name 'mspaint-*.sql.gz' -mtime +14 -delete
