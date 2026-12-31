#!/bin/bash
# On removal ($1 = 0), take the watchdog unit out with the package. Upgrades
# ($1 = 1) keep it: the new %post has already reinstalled and restarted it.
if [ "$1" = 0 ]; then
    if [ -d /run/systemd/system ]; then
        systemctl disable pearguard-watchdog.service 2>/dev/null || true
    fi
    rm -f '/lib/systemd/system/pearguard-watchdog.service'
    rm -rf '/var/lib/pearguard'
    if [ -d /run/systemd/system ]; then
        systemctl daemon-reload || true
    fi
fi
exit 0
