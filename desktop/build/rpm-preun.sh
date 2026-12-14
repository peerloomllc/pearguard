#!/bin/bash
# $1 is the number of PearGuard packages left once this one is gone: 0 means
# removal, 1 means an upgrade. On an upgrade the new %post has already restarted
# the watchdog, so leave it alone.
if [ "$1" = 0 ] && [ -d /run/systemd/system ]; then
    systemctl stop pearguard-watchdog.service 2>/dev/null || true
fi
exit 0
