#!/bin/sh
set -e

DEPLOY_DIR="${DEPLOY_DIR:-/opt/auth-service}"
IMAGE="${IMAGE:-ghcr.io/thomassloboda/auth}"

cd "$DEPLOY_DIR/deploy"

# Connecteur Cookidoo de home-remote-mcps. VERSION EPINGLEE ICI (seul endroit) : tags publies X.Y.Z, sha-<7>, latest (main).
# A REMPLACER par la version reelle du connecteur qui porte les prerequis du contrat (README, « Connexion Cookidoo »).
COOKIDOO_CONNECTOR_IMAGE="${COOKIDOO_CONNECTOR_IMAGE:-ghcr.io/slobodafr/home-remote-mcps-cookidoo-connector}"
COOKIDOO_CONNECTOR_TAG="${COOKIDOO_CONNECTOR_TAG:-0.0.0-a-epingler}"

export IMAGE
export IMAGE_TAG
export COOKIDOO_CONNECTOR_IMAGE
export COOKIDOO_CONNECTOR_TAG

# Convention harnais image-retention : avant le pull, fait de la place (garde 1 image par dépôt, au moins ; jamais d'image utilisée).
sh "$DEPLOY_DIR/deploy/scripts/prune-service-images.sh" --phase pre \
  --service auth --image ghcr.io/slobodafr/home-auth --image "$COOKIDOO_CONNECTOR_IMAGE" --tag "$IMAGE_TAG" --project auth-service
docker compose pull
# Convention harnais docker-nonroot-volume : le volume cree par l'ancienne image (root) est rendu a l'uid 1000 de l'image
# non root. Le service est arrete puis le volume chown, dans le deploiement (sous le verrou d'hote de deploy-vps.yml).
# ORDRE (non verifie par l'audit) : la sauvegarde pre-deploy-backup tourne AVANT ce script ; ne jamais deplacer ce chown
# avant elle, ni apres compose-up-healthy.sh. `set -e` : pas de `||`.
sh "$DEPLOY_DIR/deploy/scripts/fix-volume-owner.sh" --service auth \
  --project auth-service --volume auth-data --stop auth-service
# Convention harnais deploy-wait-healthy : `docker compose up -d --wait` (repli : boucle docker inspect) ; un conteneur
# qui n'est pas sain après 180 s fait échouer le déploiement (logs, sauvegarde et restauration affichées), sans retour arrière automatique.
sh "$DEPLOY_DIR/deploy/scripts/compose-up-healthy.sh" --service auth \
  --restore-args "--project auth-service --volume auth-data --mount /app/backend/data --db-path /app/backend/data/sso.sqlite" \
  -- --remove-orphans
# Convention harnais image-retention : après un déploiement sain uniquement (set -e), garde la courante + la précédente (retour arrière).
sh "$DEPLOY_DIR/deploy/scripts/prune-service-images.sh" --phase post \
  --service auth --image ghcr.io/slobodafr/home-auth --image "$COOKIDOO_CONNECTOR_IMAGE" --tag "$IMAGE_TAG" --project auth-service

if ! command -v caddy >/dev/null 2>&1; then
  sudo apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
  sudo apt-get update -qq
  sudo apt-get install -y -qq caddy
fi

sudo mkdir -p /etc/caddy/sites
sudo cp "$DEPLOY_DIR/deploy/Caddyfile" /etc/caddy/sites/auth.Caddyfile

# Remove any legacy top-level auth.sloboda.fr block from the main Caddyfile
# (older deploy scripts used to overwrite /etc/caddy/Caddyfile directly,
# which would now duplicate the block moved into sites/auth.Caddyfile).
if [ -f /etc/caddy/Caddyfile ] && grep -q '^auth\.sloboda\.fr[[:space:]]*{' /etc/caddy/Caddyfile; then
  sudo awk '
    /^auth\.sloboda\.fr[[:space:]]*\{/ { skip=1; next }
    skip && /^}/ { skip=0; next }
    skip { next }
    { print }
  ' /etc/caddy/Caddyfile | sudo tee /etc/caddy/Caddyfile.tmp >/dev/null
  sudo mv /etc/caddy/Caddyfile.tmp /etc/caddy/Caddyfile
fi

if ! grep -q '^import sites/\*$' /etc/caddy/Caddyfile 2>/dev/null; then
  echo 'import sites/*' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
fi

sudo caddy validate --config /etc/caddy/Caddyfile

sudo systemctl reload caddy
