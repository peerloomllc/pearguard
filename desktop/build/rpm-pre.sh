#!/bin/bash
# RPM runs the new package's %post BEFORE the old package's %preun/%postun on
# an upgrade, so stopping the watchdog has to happen here, before the new files
# go in. postinst (deb-postinst.sh, shared with the .deb) starts it again.
if [ -d /run/systemd/system ]; then
    systemctl stop pearguard-watchdog.service 2>/dev/null || true
fi
exit 0
