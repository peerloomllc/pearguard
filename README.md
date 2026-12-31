# 🍐🛡️ PearGuard

**A privacy-focused, peer-to-peer parental control app. Child device on Android, Windows or Linux; parent device on Android or iOS.**

PearGuard lets a parent device manage screen time and app access on a child device directly - no accounts, no servers, no subscriptions. Your family's data lives only on the devices you pair.

Every other product in this category renders a parent-facing dashboard, which means the child's activity has to sit on a company's servers for the product to work at all. PearGuard has no dashboard because it has nowhere to put one.

Part of the [PeerLoom](https://peerloomllc.com) suite of account-free, peer-to-peer apps.

---

## Screenshots

<p align="center">
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-1.png" width="180" alt="Parent dashboard" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-2.png" width="180" alt="Rules" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-3.png" width="180" alt="Apps by category" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-4.png" width="180" alt="Usage" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-5.png" width="180" alt="Activity and time requests" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-6.png" width="180" alt="Daily usage report" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-7.png" width="180" alt="Category usage report" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-8.png" width="180" alt="Pair a child device" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-9.png" width="180" alt="Child home" />
  <img src="metadata/android/screenshots/Pixel_9_Pro_Framed/light/scene-10.png" width="180" alt="Child profile with paired parents" />
</p>

---

## Features

- **Screen time limits** - set daily time budgets and bedtime windows on the child device
- **Per-app policies** - allow, block or time-limit individual apps
- **Activity view** - see what's been used and when, directly from the parent device
- **Time requests** - child can request extra time; parent approves or denies from their device
- **Fully offline-first** - policies apply immediately on the child device; syncs whenever devices can reach each other
- **No accounts** - identity is a cryptographic key pair generated on your device; nothing is tied to an email or phone number
- **Narrow by design** - app usage and time, and nothing else. No message scanning, no image scanning, no browsing history, no location and no web filtering
- **Visible to the child** - PearGuard does not hide itself. It is a household rule, not covert monitoring
- **No data collection** - PeerLoom, Google and no third party ever sees your family's activity

---

## How It Works

PearGuard uses **peer-to-peer technology** powered by [Hypercore Protocol](https://hypercore-protocol.org) to sync policies and activity directly between parent and child devices.

### No servers
Most parental control apps route your child's activity through a central server. The app company can read your data, sell it, get hacked, go down or shut down. PearGuard has no central server. Your family's data never leaves your devices.

### How sync works
When the parent and child devices are online at the same time - whether on the same Wi-Fi network or anywhere on the internet - they find each other using a distributed hash table (DHT), a technology similar to how BitTorrent works. Once connected, they sync directly, device to device, with no middleman.

### Encrypted and signed
All data is encrypted in transit and every policy update is cryptographically signed by the parent device. The child device only applies policies it can verify came from a paired parent.

### Enforcement
On Android child devices, PearGuard uses Android's Accessibility Service and Device Admin APIs to enforce app blocks, time limits and bedtime windows.

A child can still switch PearGuard off in the phone's settings or remove it. A parent on Android gets a notification when that happens. A parent on iPhone sees it when they open PearGuard and may not get a notification.

On Windows child devices, enforcement runs in user space: a foreground-window monitor watches which app is in front. An app the parent blocked is closed. When a time limit or bedtime starts, an overlay covers the app instead and it keeps running behind it, so unsaved work stays. A watchdog Windows Service and a scheduled task relaunch the client if it stops, and the service also restarts it if it freezes. See the [Windows Client](#windows-client) section for details.

Linux child builds ship as `.deb` and `.AppImage` alongside the Windows installer and use the same desktop client. The `.deb` installs a watchdog system service that runs as root and restarts the client in the child's desktop session if it is closed or freezes. The `.AppImage` has no installer, so it relies on a login autostart entry only and nothing relaunches it if it is killed.

**Desktop enforcement is deterrence, not containment.** On both Windows and Linux the overlay runs at the child's own privilege level. The watchdog runs as SYSTEM on Windows and as root on Linux (`.deb` only), so removing it needs admin rights. A technically capable child with admin rights can defeat it. Android is harder to get around, but not impossible. Desktop is suited to younger children and to households where the rules are agreed rather than contested.

### Pairing
Parent and child pair via an invite link or QR code. The link encodes the cryptographic address of the pairing - there's no server involved. After pairing, both devices remember each other.

An invite works for one device and for 15 minutes. Opening a link asks before anything happens. Once a child's device has a parent, adding another one needs the PIN of a parent who is already paired, and the other parents get an alert.

**Treat the invite as a secret and share it in person.** Until it is used, anyone who sees the link or QR code could use it.

---

## Privacy

- No accounts or sign-up required
- No analytics, tracking or telemetry
- No third-party SDKs
- All sync traffic is encrypted end-to-end
- Activity data stays on the parent and child devices - never uploaded anywhere and left out of iCloud and Google backups

**What a parent sees.** A parent sees the installed apps, the app open now, the time spent in each app, time requests and alerts.

**What Android's Accessibility Service is used for.** PearGuard sees which app is open, so it can cover a blocked one. It does not read what is on the screen and does not record what is typed. The name of the app in use and the time spent in it are sent, encrypted, to the paired parents and to nobody else.

---

## Windows Client

In addition to the Android child app, PearGuard ships a Windows desktop child client. It runs the same P2P backend and UI as the mobile app, with user-space enforcement suited to younger kids.

### Install
Download the `pearguard-v<version>.exe` installer from the [GitHub release page](../../releases) and run it with administrator privileges. The installer places PearGuard under `Program Files`, creates a Start Menu shortcut and registers a watchdog Windows Service plus a scheduled task so the client relaunches if it stops.

### Supported Versions
Windows 10 (version 1809 or later) and Windows 11, 64-bit.

### Pairing
Desktop machines have no camera, so Windows pairs via copy/paste:

1. On the parent device, open **Pair Device** and tap **Share Link** to copy the invite URL. Send the URL to the Windows machine in a private message. It works once, for 15 minutes.
2. On Windows, copy the invite URL to the clipboard and click **Pair**. The client reads the clipboard and completes pairing.

### Known Limitations
- **Unsigned installer** - the `.exe` is not yet code-signed, so Windows SmartScreen warns on first download. Click "More info" then "Run anyway" to proceed.
- **Soft enforcement** - Windows enforcement runs in user space. A determined, technically savvy child with admin rights can bypass it by killing the PearGuard process. The Windows client is intended for younger children; for teens, use the Android child app.

---

## Known Limitations

- **Child device must be Android, Windows or Linux** - iOS does not expose the enforcement APIs required (Accessibility Service, Device Admin). The parent device can run Android or iOS.
- **Both devices must be online simultaneously** to sync policy changes or activity in real time - changes made offline sync the next time devices connect
- **Desktop enforcement is deterrence** - see the Enforcement section. The Android child app is harder to get around
- **A child can switch it off** - on Android too. See the Enforcement section for when a parent hears about it
- **The system clock is trusted** - schedules, bedtimes and daily limits all read the device's local time. Android detects a manual clock change and alerts the parent, and the desktop client refuses budget resets it can prove are a timezone shift, but a changed clock can still buy time before a parent reacts
- **No web or content filtering, deliberately** - PearGuard does not filter URLs, DNS or search results, and will not. Doing so means routing or reading the child's browsing, which is exactly the thing this app exists not to do. Block the stock browser and allow-list a vetted kids' browser instead

---

## License

[MIT](LICENSE) © 2026 PeerLoom LLC

---

## Feedback & Bug Reports

Please open an [issue](../../issues) on GitHub. Include your platform (Android, iOS or Windows), OS version and a description of what happened.
