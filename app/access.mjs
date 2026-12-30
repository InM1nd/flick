import os from 'node:os';
// Who may use Flick. One gate in front of every address, files and pictures included.
// `tailscale serve` runs on this PC, so every request comes from 127.0.0.1, and the Host header is whatever the client sent. The headers tell them apart:
// Serve always adds X-Forwarded-* and replaces any Tailscale-User-Login the client made up. A request without them comes from a program on this PC.
const PROXY = /^(x-forwarded|x-real-ip|forwarded|via|tailscale)([-_]|$)/;
// Only this PC itself, not another device. Call it after the gate has said yes.
export const isHere = (headers) => !Object.keys(headers).some((n) => PROXY.test(n));
// The same through the Tailscale address: Serve writes the address of the device itself into X-Forwarded-For, and this PC has it on one of its own network cards.
export const atPc = (headers, own = () => Object.values(os.networkInterfaces()).flat().filter((a) => !a.internal).map((a) => a.address)) => isHere(headers) || own().includes(headers['x-forwarded-for']);
export function createGate({ port, address, allowedLogins }) {
  const local = new Set([`localhost:${port}`, `127.0.0.1:${port}`]), logins = new Set(allowedLogins);
  return (headers) => { // null: come in; otherwise the reason
    const host = String(headers.host ?? '').toLowerCase(), names = Object.keys(headers);
    if (names.some((n) => /^tailscale[-_]funnel/.test(n))) return 'Flick refuses requests from the public internet (Tailscale Funnel). Turn Funnel off.';
    if (!names.some((n) => PROXY.test(n))) return local.has(host) ? null : 'forbidden host';
    if (!address || host !== address) return 'forbidden host';
    const login = headers['tailscale-user-login'];
    if (!login) return 'Tailscale did not say who you are. Devices with a tag have no login and cannot use Flick.';
    return logins.has(login.toLowerCase()) ? null : `The Tailscale login ${login} is not in "allowedLogins" in config.json on the PC.`;
  };
}
