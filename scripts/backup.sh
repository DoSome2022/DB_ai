#!/usr/bin/env bash
# 每日備份（T-040，docs/INFRA.md 備份策略）：PG + MongoDB，保留 7 份
# crontab：0 3 * * * cd <project> && bash scripts/backup.sh
set -euo pipefail
cd "$(dirname "$0")/.."

STAMP=$(date +%Y%m%d_%H%M%S)
DIR="./backups/$STAMP"
mkdir -p "$DIR"
KEEP=7

echo "==> PostgreSQL 備份"
docker exec db-postgres pg_dump -U postgres -d db -Fc > "$DIR/postgres.dump"

echo "==> MongoDB 備份（對話記錄）"
docker exec db-mongo mongodump --uri "mongodb://127.0.0.1:27017/conversations" --out "/tmp/mongodump-$STAMP" --quiet
docker cp "db-mongo:/tmp/mongodump-$STAMP" "$DIR/mongo"
docker exec db-mongo rm -rf "/tmp/mongodump-$STAMP"

echo "==> 保留最近 $KEEP 份"
ls -1d ./backups/*/ 2>/dev/null | sort -r | tail -n +$((KEEP + 1)) | xargs -r rm -rf

echo "==> 完成：$DIR"
