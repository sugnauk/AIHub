/**
 * Password lock for the whole dashboard.
 *
 * The config holds only a PBKDF2 hash of the password, never the password itself. The same
 * derivation also produces an AES-GCM key that encrypts the GitHub token kept in this browser,
 * so reaching GitHub from the dashboard needs the password too.
 *
 * The unlocked key lives in sessionStorage: reloads stay unlocked, and closing the browser locks it.
 */
import { CONFIG } from '../config';
import { h } from './dom';
import { versionLabel, versionTitle } from '../version';

const ROUNDS = 310_000;
const SS_KEY = 'aihub.unlockKey';
const LS_TOKEN = 'aihub.ghToken'; // legacy plain-text token (migrated on unlock)
const LS_TOKEN_ENC = 'aihub.ghTokenEnc';

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let aesKey: CryptoKey | null = null;

export const lockEnabled = () => !!CONFIG.lockHash && !!CONFIG.lockSalt;

/** PBKDF2 → 64 bytes: the first half is the verifier stored in config, the second half the AES key. */
export async function derive(password: string, saltHex: string): Promise<{ verifier: string; keyBits: Uint8Array<ArrayBuffer> }> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations: ROUNDS }, base, 512));
  return { verifier: hex(bits.slice(0, 32)), keyBits: bits.slice(32) };
}

async function useKeyBits(bits: Uint8Array<ArrayBuffer>) {
  aesKey = await crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Try a password; on success the dashboard is unlocked for this browser session. */
export async function tryPassword(password: string): Promise<boolean> {
  const { verifier, keyBits } = await derive(password, CONFIG.lockSalt!);
  if (verifier !== CONFIG.lockHash) return false;
  sessionStorage.setItem(SS_KEY, b64(keyBits));
  await useKeyBits(keyBits);
  return true;
}

export function lockNow() {
  sessionStorage.removeItem(SS_KEY);
  location.reload();
}

// ------------------------------------------------------------------ GitHub token storage
export async function saveToken(token: string) {
  if (!aesKey) { localStorage.setItem(LS_TOKEN, token); return; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new TextEncoder().encode(token)));
  localStorage.setItem(LS_TOKEN_ENC, b64(iv) + '.' + b64(ct));
  localStorage.removeItem(LS_TOKEN);
}

export async function loadToken(): Promise<string | null> {
  const plain = localStorage.getItem(LS_TOKEN);
  if (plain) {
    if (aesKey) await saveToken(plain); // migrate to encrypted
    return plain;
  }
  const enc = localStorage.getItem(LS_TOKEN_ENC);
  if (!enc || !aesKey) return null;
  try {
    const [iv, ct] = enc.split('.').map(unb64);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct));
  } catch {
    return null; // password changed since the token was saved: connect again
  }
}

export function forgetToken() {
  localStorage.removeItem(LS_TOKEN);
  localStorage.removeItem(LS_TOKEN_ENC);
}

// ------------------------------------------------------------------ lock screen
/** Resolves once the dashboard is unlocked (immediately if no lock is configured). */
export async function unlock(): Promise<void> {
  if (!lockEnabled()) return;
  const saved = sessionStorage.getItem(SS_KEY);
  if (saved) {
    await useKeyBits(unb64(saved));
    return;
  }
  return new Promise((resolve) => {
    const input = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password', autofocus: true });
    const msg = h('div', { class: 'lock-msg' }, ' ');
    const button = h('button', { class: 'btn primary' }, 'Unlock');
    const box = h('form', {
      class: 'lock-box',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        if (!input.value) return;
        button.disabled = true;
        msg.textContent = 'Checking…';
        const ok = await tryPassword(input.value);
        button.disabled = false;
        if (ok) {
          screen.remove();
          resolve();
          return;
        }
        msg.textContent = 'Wrong password';
        input.value = '';
        box.classList.remove('shake');
        void box.offsetWidth; // restart the animation
        box.classList.add('shake');
        input.focus();
      },
    },
      h('div', { class: 'lock-icon' }, '🔒'),
      h('div', { class: 'logo' }, 'AI', h('span', {}, 'HUB')),
      h('div', { class: 'muted small' }, 'This office is private.'),
      input, button, msg,
      h('div', { class: 'muted small', title: versionTitle }, versionLabel));
    const screen = h('div', { class: 'lock-screen' }, box);
    document.body.append(screen);
    input.focus();
  });
}
