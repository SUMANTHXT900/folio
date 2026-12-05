/* Folio zero-flash theme boot (Wave 0 — D66).
 * Classic blocking script under script-src 'self': reads the persisted
 * theme BEFORE first paint so reloads never flash the wrong theme.
 * Keep dependency-free and tiny; mirrors app/src/studio/theme.ts. */
(function () {
  try {
    var stored = localStorage.getItem('folio.theme');
    var theme =
      stored === 'og-paper' || stored === 'og-ink' || stored === 'dark-glass'
        ? stored
        : 'dark-glass';
    var root = document.documentElement;
    root.dataset.theme = theme;
    if (theme === 'og-paper') root.classList.remove('dark');
    else root.classList.add('dark');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        theme === 'og-paper' ? '#faf7f2' : theme === 'og-ink' ? '#17130e' : '#000000',
      );
    }
  } catch (e) {
    /* Private mode / no storage: SSR defaults (dark-glass) stand. */
  }
})();
