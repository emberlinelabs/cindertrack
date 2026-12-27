// Before anything is drawn: what the root said when the page was last open (frame/look.ts), so that nothing flashes.
try {
  for (const [name, value] of Object.entries(JSON.parse(localStorage.getItem('cindertrack.root')) ?? {})) if (value !== null) document.documentElement.setAttribute(name, value);
} catch {}
// The word beside the mark, in the first language of this browser that we speak.
new MutationObserver((_, seen) => {
  const word = document.querySelector('#begins p');
  if (!word) return;
  seen.disconnect();
  const all = [...word.attributes].map(({ name, value }) => [name.slice('data-'.length), value]);
  const base = (tag) => tag.toLowerCase().split('-')[0];
  const mine = (navigator.languages ?? []).flatMap((tag) => [all.find(([one]) => one === tag.toLowerCase()), all.find(([one]) => base(one) === base(tag))]).find(Boolean) ?? all.find(([one]) => one === 'en');
  word.textContent = mine?.[1] ?? '';
}).observe(document, { childList: true, subtree: true });
// A script lost on a bad line leaves an empty page, and the app on a Home Screen has no button to load it anew.
addEventListener('error', ({ target }) => {
  if (target?.tagName !== 'SCRIPT') return;
  const again = () => fetch('/', { cache: 'no-store' }).then(() => location.reload(), () => setTimeout(again, 2000));
  setTimeout(again, 2000);
}, true);
// The content policy of the core allows no code made out of text, and zod would try at its first schema, before any module of ours could forbid it.
globalThis.__zod_globalConfig = { jitless: true };
