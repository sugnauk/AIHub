/** Build version, injected by vite.config.ts. */
declare const __AIHUB_VERSION__: { version: string; sha: string; builtAt: string };

export const BUILD = typeof __AIHUB_VERSION__ === 'undefined' ? { version: 'dev', sha: 'local', builtAt: '' } : __AIHUB_VERSION__;
export const versionLabel = `v${BUILD.version}`;
export const versionTitle = `AIHub ${versionLabel} · commit ${BUILD.sha}${BUILD.builtAt ? ` · deployed ${new Date(BUILD.builtAt).toLocaleString()}` : ''}`;

/** Checks the deployed version.json every few minutes; calls back once a newer build is live. */
export function watchForUpdates(onUpdate: (version: string) => void, everyMs = 3 * 60e3) {
  if (BUILD.version.endsWith('dev')) return;
  const check = async () => {
    try {
      const r = await fetch(new URL(`version.json?t=${Date.now()}`, document.baseURI), { cache: 'no-store' });
      const v = (await r.json()) as typeof BUILD;
      if (v.sha && v.sha !== BUILD.sha) { onUpdate(v.version); return; }
    } catch { /* offline: try again later */ }
    setTimeout(check, everyMs);
  };
  setTimeout(check, everyMs);
}
