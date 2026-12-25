#!/usr/bin/env bash
# Liga o "Entrar com Microsoft" no Lotus online: pede o ID e o segredo do app registrado na Microsoft
# (o segredo não aparece na tela), grava no .env (permissão 600) e reinicia o Lotus. Rodar no servidor:
#   bash /opt/lotus/gerenciamento-os/infra/oracle/servidor/configurar-microsoft.sh
set -euo pipefail
AQUI=/opt/lotus/gerenciamento-os/infra/oracle/servidor
ENV="$AQUI/.env"
read -r -p "ID do aplicativo (cliente) da Microsoft: " ID
read -r -s -p "Valor do segredo do cliente (não aparece ao digitar/colar): " SEG; echo
[[ "$ID" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "O ID deve ter o formato 00000000-0000-0000-0000-000000000000."; exit 1; }
[ ${#SEG} -ge 20 ] || { echo "Segredo curto demais: copie o VALOR do segredo (não o ID do segredo)."; exit 1; }
TMP=$(mktemp); chmod 600 "$TMP"
grep -v -E '^(MICROSOFT_CLIENT_ID|MICROSOFT_CLIENT_SECRET)=' "$ENV" > "$TMP" || true
printf 'MICROSOFT_CLIENT_ID=%s\nMICROSOFT_CLIENT_SECRET=%s\n' "$ID" "$SEG" >> "$TMP"
cat "$TMP" > "$ENV"; rm -f "$TMP"; chmod 600 "$ENV"
unset SEG
LOTUS_VERSAO=$(git -C /opt/lotus/gerenciamento-os rev-parse HEAD) docker compose --project-directory "$AQUI" up -d lotus >/dev/null
echo "Pronto: o botão \"Entrar com Microsoft\" aparece em alguns segundos."
