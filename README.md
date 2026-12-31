# Flick

**English** · [Русский](docs/install.ru.md) · [Українська](docs/install.uk.md)

A small control panel for your own Windows PC. It runs on the PC and opens in the browser of your phone or laptop over [Tailscale](https://tailscale.com).

![Flick on a computer: modes, Linux switch, power buttons, sound, memory, programs and games](docs/desktop.webp)

![Flick on a phone: Music mode, light theme, a colour for each mode, arranging the page](docs/phone.webp)

- **Power:** sleep, turn off, restart, a timer for sleep or turning off, modes at a set time, sleep at night when nobody uses the PC, wake in the morning. Flick checks for a running game first.
- **Programs:** open and close the ones you choose, see how much memory they take, choose what starts with Windows.
- **Modes:** one tap closes what gets in the way of a game, or opens what you need for work. Play and Work are there from the start; rename them, change what they do, add two more.
- **Steam:** start an installed game.
- **Sound:** volume, mute, pause, next track.
- **From phone to PC:** open a link, put text on the clipboard, send files. On Android also from the Share menu.
- **State of the PC:** memory, processor, graphics card, drives, and a chart of the last 24 hours. A notification when a drive is almost full.
- **Linux (WSL):** if you have it, switch it off to free its memory, and on again. Press its name to see what fills that memory: every program and container, the file cache, and what is already on its way back to Windows. Drop the file cache or restart one container right there.
- **Services in Linux (optional):** if you run Docker Compose projects or systemd services there, list them in `config.json` and get a switch, state, logs, backups and logins for each. Without a list there is no trace of this.
- **Wake from the phone:** Android, on home Wi-Fi.
- **Yours to arrange:** drag the blocks around the page, hide what you don't need, give every mode its own colour.

English, Russian and Ukrainian. No account, no cloud server, no telemetry, no npm packages.

> **Read this first.** Whoever gets into Flick controls your PC: see [what a person with access can do](#what-a-person-with-access-can-do).
> Never use Tailscale **Funnel** for it and never open its port in your router.

## What works on which PC

Flick looks at the PC and shows only what is there. You do not have to set any of this.

| Your PC | What Flick shows |
| --- | --- |
| Windows 10 or 11, any Intel or AMD processor | Everything that is not listed below. The processor shows its load; Windows gives its temperature to no ordinary program |
| NVIDIA graphics | Temperature, load, power. Read from the NVIDIA driver |
| AMD graphics | Temperature, load, power. Read from the AMD driver |
| Intel or other graphics | Load only, from Windows |
| Linux in Windows (WSL) | A switch for it. Without WSL there is no trace of it |
| Steam | Your installed games |
| Second drive, network card, music player | Their gauges and buttons, when they are there |

Developed and used on Windows 11 with an AMD card. The NVIDIA part was tested against a stand-in for the driver, not yet on a real card, and Windows 10 was not tried. If something looks wrong, double-click `Check.cmd` and [open an issue](https://github.com/InM1nd/flick/issues) with what it says about graphics.

## Install

About 10 minutes. Administrator rights are needed only to install Node.js and Tailscale.

**1. Install two free programs on the PC.**

- [Node.js](https://nodejs.org/en/download): choose **Windows Installer (.msi)**, open the file, press **Next** to the end. It runs Flick. Version 22 or newer. You can skip this step, `Setup.cmd` offers to do it.
- [Tailscale](https://tailscale.com/download/windows): install it and sign in, for example with Google. It is the private road between your phone and the PC. Without it Flick works on the PC only.

**2. Download Flick.** [**Download ZIP**](https://github.com/InM1nd/flick/archive/refs/heads/main.zip), or **Code → Download ZIP** at the top of this page.

**3. Unblock and unpack it.** Right-click the ZIP → **Properties** → tick **Unblock** at the bottom → **OK**. Without this Windows distrusts every file inside, because it came from the internet. Then right-click it again → **Extract All**. Move the folder that has `Setup.cmd` in it to a place where it can stay, inside your user folder, for example `C:\Users\<you>\flick`. Not to `C:\` itself: other accounts of the PC could change files there. Do not start it from inside the ZIP.

**4. Double-click `Setup.cmd`.** If Windows still says "Windows protected your PC", press **More info → Run anyway**. A black window opens and asks questions. **Enter** takes the suggested answer, the one in capitals:

| Question | What it means |
| --- | --- |
| Allow this login? | Your own Tailscale login may open Flick from the phone. **Enter** |
| Start Flick now and every time you sign in to Windows? | **Enter** |
| Turn it off? (the sleep setting) | Asked only if the PC can be woken from the phone. `y` if you want to wake the PC from the phone or by schedule: [why](#the-sleep-setting) |
| Run this now? (`tailscale serve`) | Lets your phone reach Flick through Tailscale, and nobody else. **Enter** |
| Open it here now? | Opens Flick in the browser of the PC. **Enter** |

**5. Open it on the phone.** Install Tailscale there ([Android](https://tailscale.com/download/android), [iPhone](https://tailscale.com/download/ios)), sign in with the **same login**, switch it on, and open the address that setup showed, such as `https://my-pc.example.ts.net`. Then browser menu → **Add to Home screen**.

**6. Choose your programs.** On the PC open `http://localhost:8450` and press **Add a program**. See [Customize](#customize).

Setup changes nothing outside its folder before you say yes, and `Uninstall.cmd` takes it all back. You can run `Setup.cmd` again at any time: it keeps your settings and offers only what is missing. In a terminal the same is `node setup.mjs`.

To try Flick without letting it do anything, set `"dryRun": true` in `config.json`: buttons work, but the actions are only written to `data\flick.log`.

## Customize

The button with the sliders at the top right.

- **Arrange the page.** Drag the blocks with the mouse, also between the columns. The page has up to four of them. Every computer shows the same arrangement; a window that is too narrow for it puts neighbouring columns together, and a phone has an arrangement of its own. On a phone hold a block by the bar on top of it; on a keyboard use the arrow keys. The eye hides a block. A hidden power block comes back by itself while a sleep or shutdown is counting down, so that you can cancel it.
- **Modes.** Up to five. Each has a name, a picture and a list: what it turns on, what it turns off, what it leaves alone. Programs, Linux, your services in Linux and the volume can be in it.
- **Colors.** One for each mode and one for the time when none is on.
- **Programs.** Rename and remove them. New ones from the Start menu are added on the PC itself.
- **Extras.** Switches for things you may not need, such as modes on a schedule, the turn-off timer, the chart of the last 24 hours and the notice about a full drive.
- **Language, theme, gauges.**

The theme, colours, blocks and gauges are the same on all your devices: change them on one, and the others follow within a few seconds. To set up one device differently, turn off **Same look on all devices** on it. The language is chosen on each device, programs and modes are the same everywhere.
Programs can be added only on the PC itself, so that a lost phone cannot be used to start something new there.

## Open it from the phone

Setup does this for you. If the address does not open:

1. Tailscale must be on, on the PC and on the phone, with the login from `allowedLogins`.
2. In the [Tailscale admin console](https://login.tailscale.com/admin/dns) MagicDNS and HTTPS certificates must be on. The name of your PC then appears in the public list of certificates; the PC itself stays private.

If you did not let setup publish Flick, do it yourself, then write the name into `address` and your login into `allowedLogins`:

```
tailscale serve --bg --https=443 http://127.0.0.1:8450
```

If port 443 is taken, use `--https=8443` and write `"address": "my-pc.example.ts.net:8443"`.

### Wake the PC and send files (Android)

A sleeping PC cannot answer a web page, so the phone has to send the wake signal itself. Flick uses the free app [HTTP Shortcuts](https://http-shortcuts.rmy.ch) for this, and for the Share menu:

1. In Flick open **Wake the PC from your phone** or **Send to the PC** and follow the steps.
2. The app imports three shortcuts: wake the PC, send text, send files. They go through Tailscale like the page, so Tailscale must be on and the phone's login must be in `allowedLogins`.

Waking works only from the home network. The PC must support Wake-on-LAN: turn it on in the BIOS/UEFI and in the driver of the network card. Many PCs can be woken only over a cable, not over Wi-Fi. On an iPhone the page works, waking and the Share menu do not.

### Notifications

Turn on **Notifications here** on each device. A message comes a minute before the PC sleeps, turns off or a mode starts by itself, when that did not work, and when a drive has less than 12% free, then once more below 5%. It goes through the push service of your browser (Google, Mozilla, Apple or Microsoft) and is encrypted, so the service does not see the text. On an iPhone, add Flick to the home screen first.

## Settings

Most things can be changed in [Customize](#customize). The rest is in `config.json`, next to this file. It is private and is ignored by git. [`config.example.json`](config.example.json) shows every setting. After a change run:

```
node setup.mjs restart
```

If there is a mistake, the command says what to fix and the running Flick keeps the old settings. If Flick is started with a mistake in `config.json`, it controls nothing and shows the reason on `http://localhost:8450`, on this PC only. In JSON every backslash is written twice: `"C:\\Games"`.

| Setting | Default | Meaning |
| --- | --- | --- |
| `port` | `8450` | Port on this PC, 1024 to 65535 |
| `address` | `""` | Tailscale name of the PC, without `https://`. Empty: only this PC |
| `allowedLogins` | `[]` | Tailscale logins that may use Flick, written in full, such as `you@example.com` or `you@github`. Empty: only this PC |
| `language` | `"auto"` | `"en"`, `"ru"`, `"uk"`, or `"auto"` for the language of the browser. A choice in Customize wins |
| `filesDir` | `""` | Folder for files from the phone. Empty: Downloads |
| `disks` | `["C"]` | Drives to show |
| `steam` | `""` | Steam folder. Empty: no games |
| `apps` | `[]` | Your programs, see below |
| `modes` | `[]` | Up to five modes, see below. Setup writes Play and Work |
| `wake.mac`, `wake.broadcast` | `""` | Address of the network card and broadcast address of the home network, for waking. `ipconfig /all` shows the first |
| `linux.enabled` | `"auto"` | `"auto"`: show the switch if there is a Linux in WSL. `false`: never. `true`: like `"auto"`, and `Check.cmd` reports it if there is none |
| `linux.distro` | `""` | Name from `wsl --list`. Empty: the default one |
| `linux.beforeStop` | `[]` | Commands to run in Linux before it stops, such as `"~/backup.sh"`. Each has 2 minutes. One that fails is written to the log and does not keep Linux on |
| `services` | `[]` | Your services in Linux, see [below](#services-in-linux) |
| `dryRun` | `false` | Do nothing, only write to the log |

### Modes by hand

**Customize → Modes** writes this for you.

```json
{ "id": "music", "name": "Music", "icon": "music", "on": ["win:spotify"], "off": ["linux", "win:discord"], "volume": 30 }
```

| Field | Meaning |
| --- | --- |
| `id` | Short name, only `a-z`, `0-9` and `-` |
| `name` | Name on the button. `play` and `work` may go without: then it is Play or Work in the language of the page |
| `icon` | Optional. One of the [pictures for services](#services-in-linux) |
| `on`, `off` | What it turns on and off: `linux`, `win:<id>` from `apps`, `svc:<id>` from `services`. A service that is turned on brings Linux with it |
| `volume` | Optional. 0 to 100 |

What a mode does not name stays as it is. The mode you chose stays lit while something it turned on is still on, so closing one program does not end it. When all of that is off, the mode that fits is lit. If a mode would stop something that is running in Linux, or close a program that is set to ask before closing, Flick asks first. A mode without anything to do has no button. In **Schedule** you can choose what starts after waking in the morning: nothing, Linux or a mode.

There you can also let a mode start by itself at a set time on chosen days. A minute before, the PC and your devices show a notice, and you can cancel. If a game, a program that is set to ask before closing, or something in your services is running, the mode does not start and Flick tells you why. What the PC slept through is not caught up on.

### Programs by hand

**Customize → Programs → Add a program** writes this for you. By hand you can set more:

```json
{
  "id": "onedrive",
  "name": "OneDrive",
  "processes": ["OneDrive"],
  "exe": "%LOCALAPPDATA%\\Microsoft\\OneDrive\\OneDrive.exe",
  "args": ["/background"],
  "quitArgs": ["/shutdown"],
  "autostart": { "run": "OneDrive", "task": "OneDrive Startup Task*" }
}
```

| Field | Meaning |
| --- | --- |
| `id` | Short name, only `a-z`, `0-9` and `-` |
| `name` | Name on the page |
| `processes` | Process names from Task Manager → Details, without `.exe`. All of them are closed. Parts of Windows are refused |
| `exe` | Full path to the `.exe`. `%LOCALAPPDATA%`, `%APPDATA%`, `%PROGRAMFILES%`, `%PROGRAMFILES(X86)%`, `%PROGRAMDATA%`, `%USERPROFILE%` and `%SYSTEMDRIVE%` work. For a Microsoft Store app: `shell:AppsFolder\\<package>!<app>` |
| `args` | Optional. Arguments for starting |
| `quitArgs` | Optional. Arguments that make the program quit by itself, if it has such a command. It is then never forced to close |
| `confirm` | Optional. `true`: ask before closing |
| `keepDuringGame` | Optional. `true`: a mode leaves it open while a Steam game runs |
| `autostart` | Optional. For the autostart switch: `run` is the name in the registry under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, `store` is `<package family>\\<task>` of a Store app, `task` is an extra scheduled task |

**Closing a program:** Flick asks it to close and ends it after 3 seconds. Unsaved work in it is lost. Set `confirm`, or do not list programs in which you write.

The picture of a program is taken from its file. To use another one, put a PNG into `data\icons\<id>.png`.

### Services in Linux

Only for people who run something in WSL. Nothing has to be installed there: Flick asks `docker` and `systemctl --user` through `wsl.exe`, and never starts Linux just to look.

```json
"services": [
  {
    "id": "films",
    "name": "Films",
    "icon": "film",
    "what": "Finds films and plays them on the TV.",
    "whenOff": "No films until you turn it on.",
    "compose": { "dir": "~/media" },
    "labels": { "media-player-1": "Player" },
    "active": { "command": "ss -Htn state established '( sport = :8096 )'", "name": "a film on the TV" },
    "logins": [
      {
        "id": "player", "name": "Film player", "url": "https://my-pc.example.ts.net:8443",
        "fields": [{ "name": "Password", "command": "cat ~/media/secrets/password" }]
      }
    ]
  },
  {
    "id": "jobs",
    "name": "Night jobs",
    "icon": "bot",
    "units": [{ "unit": "mirror.service", "name": "Mirror" }],
    "timers": [{ "unit": "news.timer", "name": "News" }],
    "backup": { "files": "~/backups/news-*.dump", "unit": "news-backup.service", "staleHours": 36 }
  }
]
```

Each service needs `id`, `name` and at least one of `compose`, `units` and `timers`. The rest is optional:

| Field | Meaning |
| --- | --- |
| `icon` | `box`, `server`, `database`, `film`, `tv`, `music`, `globe`, `bot`, `brain`, `case`, `game`, `home`, `cloud`, `download`, `key` or `code` |
| `what`, `whenOff` | One line each: what it is for, and what stops working without it |
| `confirm` | `true`: ask before turning it off or restarting it |
| `restartOnly` | `true`: no switch, only a restart button |
| `compose` | `dir`: folder with the compose file. `project`: name from `docker compose ls`, if it differs from the folder. `last`: the database service, stopped after the others with 90 seconds of time. `grace`: seconds for the others, 10 if not set |
| `units` | systemd **user** services: `unit`, `name` |
| `timers` | systemd **user** timers: `unit`, `name`, and `runs` if the service has another name than the timer |
| `labels` | Better names for containers |
| `links` | Buttons that open a page: `name`, `url` |
| `logins` | A page with a password. Each field has a `command` that prints the value; it runs when you tap the key. With `"token": true` the page opens with the first value as `?token=` |
| `backup` | `files`: where the copies are, `*` only in the file name. `unit`: the service that makes one, for the button. `staleHours`: when a copy counts as old, 48 if not set |
| `active` | `command` prints something while the service is busy. Flick then asks before Linux stops, and "When everything is done" waits. `name` replaces the output. `notify`: a message when long work is over |
| `waiting` | A command that prints a line for each question waiting for you. New ones come as a notification |

- Flick stops and starts containers that exist (`docker compose stop` and `start`). Create them once with `docker compose up -d`. To have them back after Linux was off, set `restart: unless-stopped`.
- Turning a systemd service off here also disables it, so it stays off after a restart.
- Restart Flick after a change: `node setup.mjs restart`. A mistake in the list is shown by `Check.cmd`.

### The sleep setting

Windows sends a PC that was woken over the network or by a timer back to sleep after two minutes if nobody touches it. Setup can turn this off for the current power plan, plugged in only (`powercfg`, "System unattended sleep timeout"). It asks first, remembers the old value, and uninstall puts it back.

## What a person with access can do

Everyone in `allowedLogins`, everyone who holds their unlocked phone, and every program on the PC itself can:

- put the PC to sleep, turn it off or restart it, also while you work at it;
- close and open the programs from `config.json` (**unsaved work can be lost**) and start Steam games;
- change what starts with Windows, for the programs from `config.json`;
- open any web page in the browser of the PC, where you are signed in to your accounts;
- replace the text on the clipboard;
- save files of any kind to the files folder, programs too, until about 1 GB is left on the drive. Flick never opens them;
- stop and start the Linux distribution, which runs your `beforeStop` commands;
- stop, start and back up the services from `config.json`, restart a single running container, drop the file cache of Linux (`/proc/sys/vm/drop_caches`, as its root), read the logs of everything that runs in Linux, and see the passwords from `logins`;
- change what **Play** closes and **Work** opens, among the programs already in `config.json`;
- see the names of running programs, installed games, the current track, and the network address of the PC.

They cannot add programs (only somebody at the PC can), run commands of their own, read your files or the clipboard, or see the screen. There is no code for that in Flick, but treat access as if you gave them the keyboard.

So:

- **Do not use Tailscale Funnel and do not forward the port in your router.** Both put your PC on the public internet. Flick refuses requests from Funnel, but do not rely on it.
- Do not put another reverse proxy in front of Flick. Only `tailscale serve` guarantees that the login is real.
- Put only your own login into `allowedLogins`. People you share your tailnet with cannot get in without it.
- Devices with a Tailscale tag have no login and cannot use Flick.
- Remove a lost phone in the Tailscale admin console.

More in [SECURITY.md](SECURITY.md).

## If something does not work

Start with a double-click on `Check.cmd`, or `node setup.mjs check`. It changes nothing and lists what is wrong. The log is `data\flick.log`.

| What you see | What to do |
| --- | --- |
| "The Tailscale login … is not in allowedLogins" | Add the login exactly as shown, then `node setup.mjs restart` |
| "forbidden host" | `address` differs from the name you opened. `node setup.mjs check` shows the right one |
| The phone cannot find the address | Is Tailscale on, on both? Is Flick published: `tailscale serve status`? A name with a new certificate can need a minute |
| "Port 8450 is in use" | Flick runs already, or another program has the port. Choose another `port`, then publish it again |
| `npm` "cannot be loaded because running scripts is disabled" | Use `node setup.mjs`, not `npm run setup` |
| "Turn off" does not work | Flick hibernates the PC, so that it can be woken. Turn hibernation on in an administrator terminal: `powercfg /hibernate on` |
| The PC does not wake | See [above](#wake-the-pc-and-send-files-android). First try it from sleep, not from off |
| The PC wakes and falls asleep again | See [the sleep setting](#the-sleep-setting) |
| Windows blocks `Setup.cmd` and there is no "Run anyway" | Did you tick **Unblock** before unpacking? If it still refuses, open the Flick folder, type `cmd` into the address bar, press Enter, and run `node setup.mjs` (needs Node.js). Smart App Control in Windows 11 can block unsigned programs; Flick was not tried with it turned on. Do not turn it off only for Flick |
| Setup closes at once, or Windows cannot find a file | Unpack the ZIP first. Files opened inside it do not see each other |
| No temperature of the graphics card | Only NVIDIA and AMD drivers give it. `Check.cmd` shows what was found. Update the driver |
| No Linux switch | `Check.cmd` shows whether Flick found one. A Linux installed a moment ago appears within 10 minutes |
| A program has no autostart switch | It starts in a way Flick does not know. Only entries of your own account are supported |
| Everything is slow or empty on a work PC | The company may block PowerShell scripts. Flick cannot work around that |

## Update

Download the new ZIP and unpack it. Copy everything from the new folder into your Flick folder, choose **Replace the files**, then double-click `Setup.cmd` there. With git: `git pull`, then `node setup.mjs restart`. Your `config.json` and `data` stay.

## Uninstall

Double-click `Uninstall.cmd`, or:

```
node setup.mjs uninstall
```

This stops Flick, removes its scheduled tasks, stops publishing it with Tailscale, and puts back the sleep setting and the autostart switches as they were. It then asks whether to delete `config.json` and `data`. Things that you or another program changed in the meantime are left alone, and it says so. After that delete the folder. On the phone remove the icon and the category **Flick** in HTTP Shortcuts.

## Development

```
npm test
```

Tests run the real server and setup against a pretend Windows (`test/fake.mjs`), so they cannot turn off your PC. On Windows one more file checks the PowerShell scripts; it opens and closes a small console window. The texts in the code are English; Russian and Ukrainian are in `app/i18n.mjs`; a test finds missing translations.

## Licence

Copyright 2026 Oleksandr Zabolotnyi. The code is open to read, but this is not open source: it is under the [PolyForm Strict License 1.0.0](LICENSE).

- You may download Flick, use it on your own PCs for yourself, and read the code to learn from it.
- You may not use it commercially, change the code, build something on it, or pass it on. Send a link to this page instead.
- Your settings, that is `config.json` and everything in Customize, are yours to change.

The licence text decides, this is only a summary. Ideas and bug reports are welcome as [issues](https://github.com/InM1nd/flick/issues). For anything else, ask me.

Fonts and icons have their own licences: [THIRD-PARTY.md](THIRD-PARTY.md).
