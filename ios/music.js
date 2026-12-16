/* 戒烟戒酒跟我走 · 背景音乐（钢琴版 卡农 Canon in D，公版曲，原生循环播放）
   不再用 Web Audio 实时合成 —— 直接播放本地 mp3，彻底没有电流/滋滋声。

   重要：本脚本在 <head> 里通过 document.write 同步注入，此时 <body> 末尾的
   <audio id="bgm"> 还不存在。旧代码 `const el = document.getElementById('bgm');
   if (!el) return;` 会直接返回，导致 window.QuitMusic 从未定义 —— 点音乐按钮
   `if (!window.QuitMusic) return;` 就永远没反应。这里改为「延迟到 DOM 就绪再绑定」。 */
(function (global) {
  const PREF_KEY = 'quitwalk_music';
  const TARGET = 0.42;
  let el = null, fadeTimer = null, playing = false, ready = false;

  function grab() {
    if (!el) el = document.getElementById('bgm');
    if (el && !ready) { el.loop = true; el.volume = 0; ready = true; }
    return el;
  }

  function fadeTo(target, ms, done) {
    const node = grab();
    if (!node) { if (done) done(); return; }
    if (fadeTimer) clearInterval(fadeTimer);
    const start = node.volume, steps = Math.max(1, Math.round(ms / 40));
    let i = 0;
    fadeTimer = setInterval(() => {
      i++;
      node.volume = Math.max(0, Math.min(1, start + (target - start) * (i / steps)));
      if (i >= steps) { clearInterval(fadeTimer); fadeTimer = null; if (done) done(); }
    }, 40);
  }

  function play() {
    const node = grab();
    if (!node) return;
    playing = true;
    /* 关键：不要因为 playing 标志提前 return。自动播放被拦截时 playing 仍为 true、
       但音频实际暂停，旧逻辑会让之后点按钮永远没声音。 */
    if (!node.paused) { fadeTo(TARGET, 600); return; }
    node.volume = 0;
    const p = node.play();
    if (p && p.catch) p.catch(() => { /* 需要用户手势，稍后自动重试 */ });
    fadeTo(TARGET, 1200);
  }

  function stop() {
    playing = false;
    fadeTo(0, 400, () => { const n = grab(); if (n) { try { n.pause(); } catch (e) {} } });
  }

  /* 默认关闭：用户点顶部 🎵 才开启，避免“点了没反应/以为开了其实被拦截”的困惑 */
  function enabled() { return localStorage.getItem(PREF_KEY) === '1'; }
  function setEnabled(v) { localStorage.setItem(PREF_KEY, v ? '1' : '0'); }

  /* 浏览器自动播放限制：首次交互后再尝试 */
  document.addEventListener('pointerdown', () => {
    const n = grab();
    if (enabled() && playing && n && n.paused) { try { n.play().catch(() => {}); } catch (e) {} }
  }, { passive: true });

  global.QuitMusic = { play, stop, enabled, setEnabled };

  /* DOM 就绪后预取元素；若用户已开启则标记待播（下一次交互即响） */
  function boot() {
    grab();
    if (enabled()) playing = true;
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
