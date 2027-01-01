set -eu
umask "${UMASK:-022}"
if [ "$(id -u)" = 0 ]; then
    if [ -z "$(ls -A /config)" ]; then
        chown "${PUID:-1000}:${PGID:-1000}" /config
    fi
    exec setpriv --reuid="${PUID:-1000}" --regid="${PGID:-1000}" --clear-groups /bin/bash /entrypoint.sh
fi
exec /bin/bash /entrypoint.sh
