const root = document.documentElement;
root.classList.add('js');

// Install tabs
const tabs = [...document.querySelectorAll('[role="tab"]')];
const select = (tab, focus) => {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
  }
  if (focus) tab.focus();
};
if (tabs.length) {
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  select(tabs.find((t) => /win/i.test(platform) && t.dataset.os === 'windows') || tabs[0]);
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      select(tabs[(i + step + tabs.length) % tabs.length], true);
    });
  });
}

// Copy buttons
for (const btn of document.querySelectorAll('[data-copy]')) {
  const label = btn.textContent;
  let timer;
  btn.addEventListener('click', async () => {
    const text = btn.closest('[data-copy-root]').querySelector('[data-copy-text]').textContent.trim();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    btn.textContent = btn.dataset.copy;
    clearTimeout(timer);
    timer = setTimeout(() => (btn.textContent = label), 1800);
  });
}

// Reveal on scroll
const targets = document.querySelectorAll('[data-reveal]');
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  targets.forEach((el) => io.observe(el));
} else {
  targets.forEach((el) => el.classList.add('in'));
}

// Live values; the static text in the HTML is the fallback.
const fill = (key, value) => {
  if (!value) return;
  for (const el of document.querySelectorAll(`[data-v="${key}"]`)) el.textContent = value;
};

fetch(new URL('version.json', import.meta.url))
  .then((r) => (r.ok ? r.json() : null))
  .then((v) => {
    if (!v) return;
    fill('version', v.version);
    fill('dsh', v.dsh);
  })
  .catch(() => {});

fetch('https://api.github.com/repos/Lum1104/dsh-browser')
  .then((r) => (r.ok ? r.json() : null))
  .then((repo) => {
    const n = repo?.stargazers_count;
    if (!n) return;
    fill('stars', n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));
  })
  .catch(() => {});
