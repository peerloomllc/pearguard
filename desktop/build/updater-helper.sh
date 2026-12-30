#!/bin/bash
# Installs a downloaded PearGuard update from the .deb or .rpm install. Runs as root:
#
#   pkexec /opt/PearGuard/resources/updater-helper.sh <file>
#
# with <file>.sha256 and <file>.sha256.sig beside it. pkexec asks for an administrator's
# password. Installs only what PeerLoom signed, only PearGuard and only a newer version
# (src/main/update-verify.js).

set -euo pipefail

APP=/opt/PearGuard
FILE="${1:-}"

# Root's own copies, so nothing changes between the check and the install.
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp -- "$FILE" "$FILE.sha256" "$FILE.sha256.sig" "$WORK/"
FILE="$WORK/$(basename -- "$FILE")"

ELECTRON_RUN_AS_NODE=1 "$APP/pearguard.bin" "$APP/resources/app.asar/src/main/update-verify.js" "$FILE"

case "$FILE" in
  *.deb)
    # -f installs a library the new version needs and the old one did not.
    dpkg -i "$FILE" || apt-get install -f -y
    ;;
  *.rpm)
    if command -v dnf >/dev/null; then dnf install --nogpgcheck -y "$FILE"
    elif command -v zypper >/dev/null; then zypper --non-interactive --no-refresh install --allow-unsigned-rpm -f "$FILE"
    else rpm -U "$FILE"; fi
    ;;
  *) echo "not a package: $FILE" >&2; exit 1 ;;
esac
