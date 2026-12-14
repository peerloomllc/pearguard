// PearGuard KWin script. Loaded at runtime by desktop/src/enforcement/
// foreground-kwin.js through KWin's org.kde.kwin.Scripting D-Bus API. On KDE
// Plasma Wayland only KWin knows which window is focused, so this script pushes
// every focus change (and title change of the focused window) to PearGuard's
// D-Bus service. It is the KDE equivalent of the GNOME Shell extension.
// The pid goes as a string: callDBus turns a JS number into a D-Bus double.

var SERVICE = "com.peerloomllc.PearGuardKWin";
var PATH = "/com/peerloomllc/PearGuardKWin";
var IFACE = "com.peerloomllc.PearGuardKWin";

var watched = null;

function report(w) {
    if (!w) {
        callDBus(SERVICE, PATH, IFACE, "Update", "0", "", "");
        return;
    }
    callDBus(SERVICE, PATH, IFACE, "Update", String(w.pid || 0), w.caption || "", w.resourceClass || "");
}

function onCaptionChanged() {
    report(watched);
}

function onActivated(w) {
    if (watched) {
        try { watched.captionChanged.disconnect(onCaptionChanged); } catch (e) {}
    }
    watched = w || null;
    if (watched) watched.captionChanged.connect(onCaptionChanged);
    report(watched);
}

// Plasma 6 names; Plasma 5 used clientActivated / activeClient.
if (workspace.windowActivated) {
    workspace.windowActivated.connect(onActivated);
    onActivated(workspace.activeWindow);
} else {
    workspace.clientActivated.connect(onActivated);
    onActivated(workspace.activeClient);
}
