// 首屏渲染前检查用户上次选择的界面版本：初次默认极光版，后续自动记住选择
(function () {
  var KEY = 'ouyang-theme';
  try {
    var params = new URLSearchParams(location.search);
    var explicit = params.get('theme');
    if (explicit === 'aurora' || explicit === 'minimal') {
      localStorage.setItem(KEY, explicit);
      params.delete('theme');
      var qs = params.toString();
      var nextSearch = qs ? '?' + qs : '';
      if (explicit === 'minimal') {
        location.replace('minimal.html' + nextSearch + location.hash);
        return;
      }
      history.replaceState(null, '', location.pathname + nextSearch + location.hash);
      return;
    }
    if (localStorage.getItem(KEY) === 'minimal') {
      location.replace('minimal.html' + location.search + location.hash);
    }
  } catch (e) { /* 隐私模式或旧环境忽略 */ }
})();
