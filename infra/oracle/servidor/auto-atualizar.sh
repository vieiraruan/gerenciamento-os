#!/usr/bin/env bash
# Atualização automática do Lotus online (lotus-auto-atualizar.timer, a cada 5 minutos).
#
# Se a main do GitHub tiver versão nova: baixa, monta a imagem, sobe o Lotus e confere se ele responde já na versão
# nova (/saude). Se não responder em 2 minutos, volta sozinho para a versão anterior e não tenta de novo a mesma
# versão (espera a próxima). O site (pasta site/) é lido direto do repositório pelo Caddy: entra junto com o git.
# Não mexe no que está fora do git (.env, fotos do site). Situação: journalctl -t lotus-atualizar e, no Drive,
# _DADOS DO SISTEMA/servidor/atualizacao.json (dá para conferir sem entrar no servidor).
set -uo pipefail
REPO=${LOTUS_REPO:-/opt/lotus/gerenciamento-os}
AQUI=$REPO/infra/oracle/servidor
ESTADO=${LOTUS_ESTADO:-/var/lib/lotus}
DRIVE_STATUS=${LOTUS_DRIVE_STATUS:-"/srv/drive/CONTRATOS/CONTRATOS GERADOS/_DADOS DO SISTEMA/servidor"}
FORCAR=0; [ "${1:-}" = "--agora" ] && FORCAR=1
log() { logger -t lotus-atualizar "$*"; echo "$*"; }
dc() { docker compose --project-directory "$AQUI" "$@"; }
# o repositório é do usuário ubuntu: o git roda como ele (o serviço roda como root, por causa do Docker)
GIT_USER=${LOTUS_GIT_USER-ubuntu}
COMO=(); if [ "$(id -u)" = 0 ] && [ -n "$GIT_USER" ] && id "$GIT_USER" >/dev/null 2>&1; then COMO=(sudo -u "$GIT_USER"); fi
g() { "${COMO[@]}" git -C "$REPO" "$@"; }
g_fetch() { timeout 60 "${COMO[@]}" git -C "$REPO" fetch -q origin main; }

mkdir -p "$ESTADO"
exec 9>"$ESTADO/auto-atualizar.lock"; flock -n 9 || exit 0
cd "$REPO" || exit 1  # (git abaixo sempre com -C "$REPO")

status() { # estado mensagem
  local v; v=$(g rev-parse --short HEAD)
  local j="{\"estado\":\"$1\",\"versao\":\"$v\",\"mensagem\":\"$(printf '%s' "$2" | tr -d '"\\\n' | cut -c1-300)\",\"em\":\"$(date -Is)\",\"servidor\":\"$(hostname)\"}"
  echo "$j" > "$ESTADO/atualizacao.json"
  timeout 20 mkdir -p "$DRIVE_STATUS" 2>/dev/null && timeout 20 cp "$ESTADO/atualizacao.json" "$DRIVE_STATUS/atualizacao.json" 2>/dev/null || true
}

g_fetch || { log "GitHub sem resposta"; exit 0; }
ATUAL=$(g rev-parse HEAD); NOVA=$(g rev-parse origin/main)
if [ "$ATUAL" = "$NOVA" ] && [ $FORCAR = 0 ]; then exit 0; fi
if [ $FORCAR = 0 ] && [ "$(cat "$ESTADO/recusada" 2>/dev/null)" = "$NOVA" ]; then exit 0; fi
if ! g merge-base --is-ancestor "$ATUAL" "$NOVA"; then log "A main do GitHub não continua a versão do servidor (${ATUAL:0:7}); nada feito"; status erro "main não continua a versão do servidor"; exit 1; fi
if ! g diff --quiet || ! g diff --cached --quiet; then log "Há alterações locais em arquivos do git; atualização parada"; status erro "alterações locais no servidor"; exit 1; fi

saude() { # espera o Lotus responder na versão pedida (até 2 min)
  for _ in $(seq 1 24); do
    if dc exec -T lotus node -e "fetch('http://127.0.0.1:3210/saude',{signal:AbortSignal.timeout(10000)}).then(r=>r.json()).then(j=>process.exit(String(j.versao||'').startsWith(process.argv[1])?0:1),()=>process.exit(1))" "$1" >/dev/null 2>&1; then return 0; fi
    sleep 5
  done
  return 1
}
subir() { LOTUS_VERSAO=$(g rev-parse HEAD) dc build -q lotus && LOTUS_VERSAO=$(g rev-parse HEAD) dc up -d lotus; }

log "Atualizando ${ATUAL:0:7} -> ${NOVA:0:7}"
g merge -q --ff-only "$NOVA" || { log "git merge falhou"; status erro "git merge falhou"; exit 1; }
if subir && saude "$NOVA"; then
  if g diff --name-only "$ATUAL" "$NOVA" | grep -qE '^infra/oracle/servidor/(Caddyfile|docker-compose\.yml)$'; then
    dc up -d caddy && dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true
  fi
  # serviços do host (vigia, Drive, esta própria atualização) mudaram: reinstala
  if g diff --name-only "$ATUAL" "$NOVA" | grep -qE '^infra/oracle/servidor/.*\.(service|timer)$'; then
    for u in "$AQUI"/*.service "$AQUI"/*.timer; do install -m 644 "$u" "/etc/systemd/system/$(basename "$u")"; done
    systemctl daemon-reload
  fi
  docker image prune -f >/dev/null 2>&1
  rm -f "$ESTADO/recusada"
  log "No ar: $(g log --oneline -1)"
  status ok "$(g log --format=%s -1)"
else
  log "Versão ${NOVA:0:7} não respondeu: voltando para ${ATUAL:0:7}"
  echo "$NOVA" > "$ESTADO/recusada"
  g reset -q --hard "$ATUAL"
  if subir && saude "$ATUAL"; then log "De volta à ${ATUAL:0:7}"; status voltou "versão ${NOVA:0:7} não respondeu; continua ${ATUAL:0:7}"
  else log "ATENÇÃO: o Lotus não respondeu nem na versão anterior"; status erro "Lotus não respondeu nem na versão anterior"; fi
  exit 1
fi
