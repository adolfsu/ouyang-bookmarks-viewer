// 在样式表之前决定配色，避免深色页面先绘制浅色背景。
(function () {
  const key = 'ouyang-minimal-mode';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const theme = document.querySelector('meta[name="theme-color"]');
  let preference = null;
  let button;

  try {
    const saved = localStorage.getItem(key);
    if (saved === 'cards' || saved === 'list') {
      // v3.1 的画廊 / 列表偏好曾占用这个键。
      localStorage.setItem('ouyang-minimal-view', saved);
      localStorage.removeItem(key);
    } else if (saved === 'dark' || saved === 'light') {
      preference = saved;
    }
  } catch { /* 存储不可用时仍可跟随系统或在本页切换 */ }

  function apply() {
    const mode = preference || (system.matches ? 'dark' : 'light');
    root.dataset.mode = mode;
    theme.content = mode === 'dark' ? '#0B0B0D' : '#F5F5F7';
    if (button) {
      button.textContent = mode === 'dark' ? '浅色' : '深色';
      button.title = '切换到' + button.textContent + '模式';
    }
  }

  apply();
  if (system.addEventListener) system.addEventListener('change', apply);
  else system.addListener(apply);

  document.addEventListener('DOMContentLoaded', function () {
    button = document.getElementById('btn-mode');
    apply();
    button.addEventListener('click', function () {
      preference = root.dataset.mode === 'dark' ? 'light' : 'dark';
      apply();
      try { localStorage.setItem(key, preference); } catch { /* 仅本页生效 */ }
    });
  });
})();
