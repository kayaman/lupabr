// NF-D-1: fetch top-3 trending topics and render as hero chips.
// Graceful: if the fetch fails for any reason, the section stays hidden.
(async () => {
  try {
    const res = await fetch('https://api.lupabr.magj.dev/trending', { credentials: 'omit' });
    if (!res.ok) return;
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) return;
    const container = document.getElementById('hero-trending-chips');
    const wrapper = container?.parentElement;
    if (!container || !wrapper) return;
    for (const it of items.slice(0, 3)) {
      const a = document.createElement('a');
      a.className = 'hero-trending-chip';
      a.textContent = it.label;
      a.href = `https://app.lupabr.magj.dev/?ask=${encodeURIComponent(it.slug)}`;
      a.rel = 'nofollow';
      container.appendChild(a);
    }
    wrapper.removeAttribute('hidden');
  } catch {
    // silent — keep the section hidden
  }
})();
