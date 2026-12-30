# Security

## Reporting a problem

Please do not open a public issue for a vulnerability. Use **Security → Report a vulnerability** on the GitHub page of this repository.
Say which version (commit) you use, what an attacker needs, and what they can do. Remove your address, login and keys from logs and from `config.json` first.

Only the latest version gets fixes.

## What Flick protects, and what it does not

- The server listens on `127.0.0.1` only. Other devices reach it through `tailscale serve`.
- Every address, pictures and file upload included, passes one check (`app/access.mjs`). A request from another device must carry the name of this PC and a `Tailscale-User-Login` from `allowedLogins`. With an empty list only this PC gets in.
- Tailscale Serve removes a `Tailscale-User-Login` header sent by a client and writes its own, so the login cannot be made up from another device. **This holds only behind `tailscale serve`.** Do not put another proxy in front of Flick.
- Requests through Tailscale Funnel are refused.
- A request that changes something also needs the right `Origin` and an `X-Control` header, so that another website open in your browser cannot use Flick.
- Values from `config.json` and from the page are given to PowerShell and WSL as data, never as a part of a command. The exceptions are `linux.beforeStop` and every `command` in `services`: these are commands by design and come only from `config.json`.
- Programs can be added, renamed and removed on the page only when it is open on the PC itself, and only from the list that Windows gives for the Start menu. From other devices the page can choose among programs that are already there.
- Passwords from `services` → `logins` are read when somebody asks for them. They are never kept, logged or sent with the rest of the page, and Flick shows them only through Tailscale. That stops curious people at the PC, not a program that makes up the login header, see below. Logs are shown on the PC as well, so a service that prints its own password into its log shows it there.

Not protected against:

- **Programs and people on the PC itself.** Anything that runs on the PC can open `http://localhost:8450`, and so can other Windows accounts on the same PC. Such a program can also send any login header it likes.
- **Somebody with your Tailscale login or your unlocked phone.** To Flick this is you.
- **Somebody who can change files in the Flick folder.** Keep it in your user folder, where other accounts cannot write.

See "What a person with access can do" in the [README](README.md#what-a-person-with-access-can-do).
