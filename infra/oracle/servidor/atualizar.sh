#!/usr/bin/env bash
# Atualiza o Lotus online para a última versão do GitHub, na hora (o mesmo que a atualização automática faz
# a cada 5 minutos: confere se a versão nova responde e, se não, volta para a anterior).
exec sudo /opt/lotus/gerenciamento-os/infra/oracle/servidor/auto-atualizar.sh --agora
