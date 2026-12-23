#!/usr/bin/env bash
# Liga a atualização automática num servidor que já está no ar (uma vez só). Rodar como ubuntu:
#   cd /opt/lotus/gerenciamento-os && git pull --ff-only && sudo bash infra/oracle/servidor/ativar-auto-atualizacao.sh
set -euo pipefail
AQUI=/opt/lotus/gerenciamento-os/infra/oracle/servidor
chmod +x "$AQUI/auto-atualizar.sh" "$AQUI/atualizar.sh" "$AQUI/vigia.sh"
install -m 644 "$AQUI/lotus-auto-atualizar.service" /etc/systemd/system/lotus-auto-atualizar.service
install -m 644 "$AQUI/lotus-auto-atualizar.timer" /etc/systemd/system/lotus-auto-atualizar.timer
systemctl daemon-reload
systemctl enable --now lotus-auto-atualizar.timer
echo "Publicando a versão do GitHub agora (alguns minutos)..."
"$AQUI/auto-atualizar.sh" --agora
systemctl list-timers lotus-auto-atualizar.timer --no-pager
