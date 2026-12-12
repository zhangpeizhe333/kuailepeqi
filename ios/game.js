/* 戒烟戒酒跟我走 · 主逻辑（单机 · localStorage 存档 · 多存档） */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const pad2 = (n) => String(n).padStart(2, '0');
  const startLabel = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}月${d.getDate()}日<span class="stat-sub">${tlPad(d.getHours())}:${tlPad(d.getMinutes())}</span>`; };
  /* 今日已得积分：打卡最多 3 分 + 逗一逗最多 2 分 = 5 分 */
  function todayPoints() {
    const d = todayStr();
    const a = S && S.pointsToday && S.pointsToday.d === d ? S.pointsToday.n : 0;
    const b = S && S.teaseToday && S.teaseToday.d === d ? S.teaseToday.n : 0;
    return a + b;
  }

  const DB_KEY = 'quitwalk_accounts_v1';
  /* 可选聊天头像（全员可自选；🐰🐯🦁🦄 为会员专属，随机分配时跳过） */
  const AVATARS = ['🐣', '🐻', '🦊', '🐼', '🐨', '🐮', '🐸', '🐷', '🐵', '🐶', '🐱', '🐧', '🐰', '🐯', '🦁', '🦄'];
  const VIP_AVATARS = ['🐰', '🐯', '🦁', '🦄'];

  let DB = null;
  let S = null;
  let tab = 'peki';
  let lastDay = todayStr();
  const sceneIdxs = { smoke: 0, alcohol: 0, fit: 0 };
  const infoOpen = { smoke: false, alcohol: false, fit: false };

  /* ---------------- 存档 ---------------- */
  function loadDB() {
    try { DB = JSON.parse(localStorage.getItem(DB_KEY)) || null; } catch (e) { DB = null; }
    if (!DB || typeof DB !== 'object' || !DB.accounts) DB = { current: null, accounts: {} };
  }
  function persist() {
    if (S) S.updatedAt = Date.now();
    localStorage.setItem(DB_KEY, JSON.stringify(DB));
    scheduleSavePush();
  }

  /* ---------------- 同账号三端存档同步（整份存档上云） ----------------
     以前云端只存昵称和打卡天数，佩奇状态/闹钟/日历/悄悄话/积分全在本机，
     所以同一个账号在网页、iOS、安卓登录后各是各的。现在整份存档按账号存，
     改动后 1.5 秒静默上传，登录和切回前台时拉云端最新的一份。         */
  let savePushTimer = null, lastPushAt = 0, saveDirty = false;
  /* 云同步诊断：菜单「云同步」面板直接显示每一步状态，卡在哪一眼能看出来 */
  const SYNC = { up: 0, down: 0, cloudTs: 0, note: '', err: '' };
  function scheduleSavePush() {
    if (!S || !S.acct) return;                 /* 只有账号密码登录的存档才云同步 */
    saveDirty = true;
    clearTimeout(savePushTimer);
    savePushTimer = setTimeout(savePush, 1500);
  }
  async function savePush(force) {
    if (!S || !S.acct) return;
    /* 时间戳一律用本机当前时间，不沿用云端时间，避免设备时间不准卡死同步 */
    const ts = Date.now();
    if (!force && ts - lastPushAt < 800) return;   /* 短时间内的重复请求合并掉 */
    lastPushAt = ts;
    S.updatedAt = ts;
    localStorage.setItem(DB_KEY, JSON.stringify(DB));
    const c = cloudId();
    try {
      await sbRpc('pk_save_push', {
        p_uid: c.uid, p_token: c.token,
        p_save: S, p_ts: ts,
      });
      saveDirty = false;
      SYNC.up = Date.now(); SYNC.err = ''; SYNC.note = '已上传本机记录';
    } catch (e) {
      SYNC.err = '上传失败：' + ((e && e.message) || e);
      /* 断网/失败：改动留在本机，15 秒后自动重试（下次联网也会补传），不会丢 */
      if (saveDirty) setTimeout(() => { if (saveDirty) savePush(); }, 15000);
    }
  }
  async function savePullAndApply(silent) {
    if (!S || !S.acct) return;
    const c = cloudId();
    let r;
    try { r = await sbRpc('pk_save_pull', { p_uid: c.uid, p_token: c.token }); }
    catch (e) { SYNC.err = '拉取失败：' + ((e && e.message) || e); return; }
    if (!r || !r.ok) { SYNC.err = '云端返回异常'; return; }
    if (!r.save) { SYNC.note = '云端还没有这份存档，已上传本机'; savePush(true); return; }
    const ts = Number(r.ts) || 0;
    SYNC.cloudTs = ts;
    /* 本机更新或一样新：把断网时攒下的改动补传上去（之前失败/没来得及传的），
       不能在这里用本机旧存档去覆盖云端 */
    if (ts <= (Number(S.updatedAt) || 0)) {
      SYNC.note = '本机较新，保留本机记录';
      if (saveDirty) savePush();
      return;
    }
    /* 云端更新：正在弹层里输入时不打断，下次切回前台再同步 */
    if (!silent && document.querySelector('.sheet-mask')) return;
    /* 整份覆盖，但保留本机的账号与云端凭据 */
    const keep = { acct: S.acct, cloud: S.cloud, recCode: S.recCode, g: S.g };
    /* 旧版设备上传的签名还是「三页共用一个字符串」的旧格式：
       这种存档不覆盖本机已分开的三页签名，否则会把独立签名打回共用 */
    if (typeof r.save.signature !== 'object' && S.signature && typeof S.signature === 'object') {
      keep.signature = S.signature;
    }
    const merged = fixSave(Object.assign({}, r.save, keep));
    /* 时间戳沿用云端的，不能取 Date.now()：否则拉取完本机就"显得最新"，
       同一会话里后续拉取会被误判成「本机较新」而跳过 */
    merged.updatedAt = ts;
    DB.accounts[DB.current] = merged;
    S = merged;
    saveDirty = false;                                  /* 云端这份已经是最新，无需再传 */
    localStorage.setItem(DB_KEY, JSON.stringify(DB));   /* 不调 persist，保留云端时间戳 */
    if (typeof render === 'function' && document.getElementById('app') && !document.getElementById('app').classList.contains('hidden')) render();
    SYNC.down = Date.now(); SYNC.err = ''; SYNC.note = '已拉取云端最新记录';
    if (!silent) toast('已从云端同步最新记录', '☁️');
  }
  /* 手动立即同步：先上传本机（若待传），再拉云端 */
  async function syncNow() {
    if (!S || !S.acct) return;
    await savePush(true);
    await savePullAndApply(true);
  }
  function fmtTs(t) {
    if (!t) return '—';
    const d = new Date(t), p = (n) => ('0' + n).slice(-2);
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function syncSheet() {
    const show = () => {
      const rows = [
        ['登录方式', S.g ? 'Google 登录（支持云同步）' : S.acct ? '账号密码登录（支持云同步）' : '一键登录 / 游客（只存本机，不同步）'],
        ['账号', S.acct || '—'],
        ['本机最后改动', fmtTs(S.updatedAt)],
        ['上次上传成功', fmtTs(SYNC.up) + (saveDirty ? ' · 有改动待上传' : '')],
        ['上次拉取云端', fmtTs(SYNC.down)],
        ['云端记录时间', fmtTs(SYNC.cloudTs)],
        ['最近结果', SYNC.note || '—'],
        ['错误', SYNC.err || '无'],
      ];
      const html = rows.map(([k, v]) =>
        `<div class="sync-row"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`).join('');
      sheet(`<h3>☁️ 云同步</h3>
        <p class="sheet-sub">同一账号在多台设备之间同步打卡、签名、会员等记录。云端以最后修改的那台设备为准。</p>
        <div class="sync-box">${html}</div>
        ${S.acct ? '' : '<p class="sheet-sub" style="margin-top:10px">当前是一键登录（游客）存档，数据只在本机，永远不会同步。要用同步请先登录账号。</p>'}
        <div class="sheet-actions col">
          ${S.acct ? '<button class="btn btn-primary btn-lg" id="syncNow">立即同步</button>'
                   : '<button class="btn btn-primary btn-lg" id="syncLogin">账号密码登录</button>'}
          <button class="btn btn-ghost btn-lg" id="syncOk">知道了</button>
        </div>`);
      const sn = $('#syncNow');
      if (sn) sn.onclick = async () => {
        sn.disabled = true; sn.textContent = '同步中…';
        await syncNow();
        show();
        toast(SYNC.err ? '同步失败，看下方错误' : '已同步', SYNC.err ? '⚠️' : '☁️');
      };
      const sl = $('#syncLogin');
      if (sl) sl.onclick = () => { closeSheet(); openAcctLogin(); };
      $('#syncOk').onclick = closeSheet;
    };
    show();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S && S.acct) savePullAndApply();  /* 切回前台：先拉云端最新，本机有没传上去的会自动补传 */
  });
  /* 断网时攒下的改动，网络一恢复就补传 */
  window.addEventListener('online', () => { if (S && S.acct && saveDirty) savePush(); });
  /* 离开页面/锁屏前尽量把改动发出去；来不及也没关系，切回前台会补传 */
  document.addEventListener('pagehide', () => { if (S && S.acct && saveDirty) savePush(); });
  function freshSave() {
    return {
      wx: null, nickname: '', gender: 'boy', age: '', signature: { smoke: '无语中..', alcohol: '无语中..', fit: '无语中..' }, avatar: '🐣',
      smoke: null, alcohol: null, fit: null,
      points: 0, pointsToday: { d: '', n: 0 }, teaseToday: { d: '', n: 0 }, notes: [], msgs: [], pekiCheer: 0,
      makeup: { smoke: [], alcohol: [], fit: [] },
      vip: { until: 0 }, vipFree: { d: '', used: false }, cloud: null, acct: '',
      peki: { charm: 0, lastFeed: 0, lastTease: 0, ghostUntil: 0, bigUntil: 0, girlUntil: 0, ptUntil: 0, dead: false },
      clock: { target: 0 },
      createdAt: Date.now(), updatedAt: 0
    };
  }
  function fixSave(s) {
    const f = freshSave();
    for (const k of Object.keys(f)) if (s[k] === undefined) s[k] = f[k];
    /* 个性签名：老存档是三页共用的一个字符串，改成戒烟/戒酒/运动各自独立，老签名三页先用 */
    if (!s.signature || typeof s.signature !== 'object' || Array.isArray(s.signature)) {
      const old = (typeof s.signature === 'string' && s.signature.trim()) || '无语中..';
      s.signature = { smoke: old, alcohol: old, fit: old };
    }
    for (const k of ['smoke', 'alcohol', 'fit']) {
      if (typeof s.signature[k] !== 'string' || !s.signature[k].trim()) s.signature[k] = '无语中..';
      /* 英文界面保存时，翻译层会把输入框里的默认签名「无语中..」改写成 Speechless..；
         存档里一律存中文原句（显示时才翻译），否则切回中文会看到英文 */
      else if (s.signature[k] === 'Speechless..') s.signature[k] = '无语中..';
    }
    /* 补签记录：老存档可能没有，补齐三个模块的数组 */
    if (!s.makeup || typeof s.makeup !== 'object') s.makeup = { smoke: [], alcohol: [], fit: [] };
    for (const k of ['smoke', 'alcohol', 'fit']) if (!Array.isArray(s.makeup[k])) s.makeup[k] = [];
    /* 悄悄话最多保留 5 句，超出裁掉 */
    if (Array.isArray(s.msgs) && s.msgs.length > 5) s.msgs = s.msgs.slice(0, 5);
    /* 打卡日历历史：老存档补 days 数组（把最近打卡日算进去） */
    for (const k of ['smoke', 'alcohol', 'fit']) {
      const m = s[k];
      if (m && typeof m === 'object') {
        if (!Array.isArray(m.days)) m.days = m.lastDate ? [m.lastDate] : [];
      }
    }
    return s;
  }

  /* ---------------- 弹层 / 提示 ----------------
     防「幽灵点击」：手机上双击、或者弹层关闭后紧接着的那一下，
     会因为落点上的元素已经换了，误触到下面的按钮（切标签、点菜单行）。
     所以弹层打开后 300ms 内的点击一律吞掉，关闭后 320ms 内也吞掉。 */
  let uiGuardUntil = 0;
  function uiGuard(ms) { uiGuardUntil = Math.max(uiGuardUntil, Date.now() + (ms || 320)); }
  function uiBlocked() { return Date.now() < uiGuardUntil; }
  function sheet(html) {
    uiGuard(300);
    $('#sheetRoot').innerHTML = `<div class="sheet-mask in"><div class="sheet in">${html}</div></div>`;
    $('.sheet-mask').addEventListener('click', (e) => { if (e.target.classList.contains('sheet-mask')) closeSheet(); });
  }
  function closeSheet() {
    uiGuard(320);
    $('#sheetRoot').innerHTML = '';
    if (typeof feedTimer !== 'undefined' && feedTimer) { clearInterval(feedTimer); feedTimer = null; }
  }
  function toast(msg, ico) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = `${ico || '💬'} ${esc(msg)}`;
    $('#toastWrap').appendChild(t);
    setTimeout(() => t.classList.add('out'), 2200);
    setTimeout(() => t.remove(), 2600);
  }

  /* ---------------- 货币单位 ----------------
     用户填的烟价/酒价是他当地的真实价格，所以单位要跟着他所在的国家走，
     不是跟着界面语言走（一个在日本的用户用英文界面，也该看到日元）。
     不看汇率、不做换算：数值就是他填的数，只是换个单位写法。 */
  function curUnit() {
    const loc = String((typeof navigator !== 'undefined' && navigator.language) || '').toLowerCase();
    if (loc.indexOf('zh') === 0) return '元';
    if (loc.indexOf('ja') === 0) return '日元';
    if (loc.indexOf('ko') === 0) return '원';
    if (loc.indexOf('en-gb') === 0) return '£';
    if (loc.indexOf('en') === 0) return '$';
    if (loc.indexOf('pt-br') === 0) return 'R$';
    if (/^(de|fr|es|it|pt|nl|el|fi|sv|da|no|pl|cs|ro|hu)/.test(loc)) return '€';
    if (loc.indexOf('ru') === 0) return '₽';
    if (loc.indexOf('hi') === 0) return '₹';
    if (loc.indexOf('th') === 0) return '฿';
    if (loc.indexOf('vi') === 0) return '₫';
    if (loc.indexOf('id') === 0) return 'Rp';
    if (loc.indexOf('tr') === 0) return '₺';
    if (loc.indexOf('ar') === 0) return 'SAR';
    return '$';
  }

  /* ---------------- 违规词（与服务端词库同源，前端先拦一次，提示更友好） ---------------- */
  const BAD_WORDS = [
    '加微信', '加我微信', '微信号', '加vx', '加v信', '加薇', '薇信', '加扣扣', '加qq', 'q群',
    'telegram', '电报群', '纸飞机', 'whatsapp', '代购', '刷单', '日赚', '躺赚', '兼职日结',
    '博彩', '赌博', '棋牌', '彩票', '下注', '网贷', '贷款秒批', '引流', '推广加', '扫码加',
    'http://', 'https://', 'www.', 't.me',
    '约炮', '一夜情', '裸聊', '色情', '成人视频', 'porn', 'onlyfans',
    '傻逼', '傻b', '煞笔', '草泥马', '操你妈', '去死吧', '贱人', '婊子',
    'fuck you', 'motherfucker', 'bitch', 'asshole',
  ];
  function badWordHit(text) {
    const s = String(text || '').toLowerCase();
    if (!s) return '';
    for (let i = 0; i < BAD_WORDS.length; i++) {
      if (s.indexOf(BAD_WORDS[i]) >= 0) return BAD_WORDS[i];
    }
    return '';
  }
  /* 发送前统一检查；返回 true 表示放行 */
  function passGuard(text) {
    if (!badWordHit(text)) return true;
    toast('这句话里有不合规的词，换个说法吧', '⚠️');
    return false;
  }

  /* ---------------- 称号 ---------------- */
  const SMOKE_TITLES = [
    [0, '游客', '还没有开始打卡，先定个小目标：明天见！'],
    [1, '小趴菜', '打卡第 1 天，腿软手抖但方向对了。'],
    [2, '打不死的小强', '连续两天顶住了，生命力和小强一样顽强。'],
    [7, '热血少年', '一周整！肺已经开始感谢你了。'],
    [15, '铁血硬汉', '半个月不动摇，意志力钢铁一般。'],
    [30, '空气净化器', '一个月不吸烟，走到哪都是清新空气。'],
    [50, '世外高人', '五十天看破烟云，境界已经不一样了。'],
    [75, '法外狂徒', '七十五天了，烟见了你都得绕道走。'],
    [100, '纯爱战神', '一百天！对自己的身体爱得彻彻底底。'],
  ];
  const ALCOHOL_TITLES = [
    [0, '游客', '还没有开始打卡，清醒之旅从明天开始。'],
    [1, '欢乐戒酒人', '第一天没喝，快乐是清醒的快乐。'],
    [2, '酒蒙子觉醒', '两天了，酒蒙子的眼睛开始睁开。'],
    [7, '清醒大佐', '一周滴酒未沾，头脑清晰指挥若定。'],
    [15, '人间清醒', '半个月，整个世界都清楚了。'],
    [30, '无情哈拉少', '一个月不碰酒，又猛又清醒，哈拉少！'],
    [50, '反酒同盟会', '五十天，你已经是我们同盟的中坚力量。'],
    [75, '酒精过敏综合症', '七十五天，看酒就想绕着走。'],
    [100, '酒局终结者', '一百天！酒局来了你都能笑着挡回去。'],
  ];
  const FIT_TITLES = [
    [0, '游客', '还没打卡，运动会等你第一天。'],
    [1, '推门就跑', '第一天就冲了，气势拉满。'],
    [7, '办卡会员', '一周了，健身房都记住你的脸了。'],
    [15, '铁汁附体', '半个月，肌肉开始跟你称兄道弟。'],
    [30, '挥汗机器', '一个月，汗水都快汇成小河了。'],
    [60, '撸铁大师', '两个月，铁见了你都服气。'],
    [90, '吨位怪兽', '三个月，深蹲架都是你的主场。'],
    [180, '施瓦辛格', '半年，体型已经开始有大佬的影子。'],
    [360, '人形高达', '一年！你已经不是普通人，是人形高达。'],
  ];
  function titleOf(list, days) {
    let cur = list[0];
    for (const t of list) if (days >= t[0]) cur = t;
    return cur;
  }

  /* ---------------- 健康恢复 ---------------- */
  const SMOKE_HEALTH = [['气色', 60], ['抽烟习惯', 90], ['味觉与嗅觉', 150], ['烟瘾', 300], ['抵抗力', 1000], ['循环代谢', 3000]];
  const ALCOHOL_HEALTH = [['身体代谢', 60], ['气色', 90], ['精力状态', 150], ['酒瘾', 300], ['睡眠与专注', 1000], ['脑力状态', 3000]];
  function elapsedDays(started) { return started ? (Date.now() - started) / 86400000 : 0; }
  function pctText(p) {
    if (p <= 0) return '0%';
    if (p >= 100) return '100%';
    return (p < 10 ? p.toFixed(1) : Math.round(p)) + '%';
  }
  function fmtDur(ms) {
    if (ms < 60000) return '0分钟';
    const mins = Math.floor(ms / 60000);
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d > 0) return `${d}天${h}小时${m}分钟`;
    if (h > 0) return `${h}小时${m}分钟`;
    return `${m}分钟`;
  }

  /* ---------------- 登录 ---------------- */
  function showLogin() { $('#login').classList.remove('hidden'); $('#app').classList.add('hidden'); }
  function openWxAuth() {
    /* 一键登录只列本机存档，账号密码注册的账号不在这里显示（走「账号密码登录」按钮） */
    const ids = Object.keys(DB.accounts).filter((id) => !id.startsWith('acct_'));
    const rows = ids.map((id) => {
      const a = DB.accounts[id];
      return `<div class="wx-account">
        <button class="wx-pick" data-wx="${id}">
          <span class="ava big">${a.avatar}</span>
          <span class="wx-nick">${esc(a.nickname || '玩家')}</span>
          <em>${a.smoke || a.alcohol || a.fit ? '已在坚持' : '还没开始'}</em>
        </button>
        <button class="wx-del" data-del="${id}" title="删除这条登录记录">✕</button>
      </div>`;
    }).join('');
    sheet(`<h3>一键登录</h3>
      <p class="sheet-sub">每个存档独立记录，换存档就是换一份坚持</p>
      <div class="wx-accounts">${rows || '<p class="muted tiny" style="text-align:center;padding:10px 0">还没有登录记录，新建一个吧</p>'}</div>
      <button class="wx-new" id="wxNew"><span>＋</span>新建一个存档</button>
      <button class="wx-recover" id="wxRecover">🛟 用找回码找回存档</button>
      <p class="muted tiny" style="text-align:center;margin-top:12px">一键登录存本机，重装前先在菜单里保存找回码</p>`);
    $$('.wx-pick').forEach((b) => b.addEventListener('click', () => {
      const acc = DB.accounts[b.dataset.wx];
      if (acc && acc.acct) { closeSheet(); return openAcctLogin(acc.acct); }
      S = fixSave(DB.accounts[b.dataset.wx]);
      DB.current = b.dataset.wx;
      persist(); closeSheet();
      setTimeout(enterApp, 150);
    }));
    $$('.wx-del').forEach((b) => b.addEventListener('click', () => delAccount(b.dataset.del)));
    $('#wxNew').onclick = openRegForm;
    $('#wxRecover').onclick = openRecoverLogin;
  }
  /* 删除登录记录时同步清除云端资料：好友搜索、好友列表、社区成员都会一起消失。
     云端函数 pk_delete_account 未部署时，退一步把昵称改成「已注销xxxx」，至少搜不到旧昵称 */
  async function purgeCloud(acc) {
    const cl = acc && acc.cloud;
    if (!cl || !cl.uid || !cl.token) return true;
    try {
      const r = await sbRpc('pk_delete_account', { p_uid: cl.uid, p_token: cl.token });
      if (r && r.ok) return true;
    } catch (e) { /* 函数未部署 / 网络异常，走下面的兜底 */ }
    try {
      const tag = String(cl.uid).slice(-4);
      await sbRpc('pk_upsert', {
        p_uid: cl.uid, p_token: cl.token, p_nick: '已注销' + tag, p_avatar: '🐣',
        p_smoke: 0, p_alcohol: 0, p_fit: 0, p_gender: '', p_vip: false,
      });
    } catch (e2) {}
    return false;
  }
  function delAccount(id) {
    const a = DB.accounts[id];
    if (!a) return openWxAuth();
    sheet(`<h3>删除这条登录记录？</h3>
      <p class="sheet-sub">「${esc(a.nickname || '玩家')}」的打卡记录、积分、小纸条都会被删除，无法恢复。<br>云端资料和群成员身份一起清除，好友和群里都搜不到；和别人发过的私聊内容会保留。</p>
      <div class="sheet-actions">
        <button class="btn btn-ghost" id="delNo">取消</button>
        <button class="btn btn-danger" id="delYes">删除记录</button>
      </div>`);
    $('#delNo').onclick = openWxAuth;
    $('#delYes').onclick = async () => {
      const btn = $('#delYes');
      btn.disabled = true; btn.textContent = '正在清除…';
      await purgeCloud(DB.accounts[id]);
      delete DB.accounts[id];
      if (DB.current === id) DB.current = null;
      persist(); closeSheet();
      toast('已删除该登录记录和云端资料', '🗑️');
      setTimeout(openWxAuth, 200);
    };
  }
  function openRegForm() {
    sheet(`<h3>创建角色</h3>
      <div class="form">
        <label>昵称</label>
        <input id="regNick" maxlength="12" placeholder="给自己起个昵称">
        <label>性别</label>
        <div class="seg" id="regGender">
          <button class="seg-b active" data-v="boy">👦 男孩</button>
          <button class="seg-b" data-v="girl">👧 女孩</button>
        </div>
        <label>年龄</label>
        <input id="regAge" type="number" min="1" max="120" placeholder="几岁了？">
        <button class="btn btn-primary btn-lg" id="regGo" style="margin-top:10px">进入小镇</button>
      </div>`);
    $$('#regGender .seg-b').forEach((b) => b.addEventListener('click', () => {
      $$('#regGender .seg-b').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
    }));
    $('#regGo').onclick = () => {
      const nick = $('#regNick').value.trim();
      const age = parseInt($('#regAge').value, 10);
      if (!nick) return toast('先给自己起个昵称吧', '✏️');
      if (!age || age < 1) return toast('填一下年龄呀', '🎂');
      const gender = $('#regGender .active').dataset.v;
      S = fixSave(freshSave());
      S.wx = { wxid: 'wx_' + Date.now().toString(36), nick };
      S.nickname = nick; S.gender = gender; S.age = age;
      S.avatar = pick(AVATARS.filter((a) => !VIP_AVATARS.includes(a)));
      DB.accounts[S.wx.wxid] = S;
      DB.current = S.wx.wxid;
      persist(); closeSheet();
      setTimeout(() => { toast(`欢迎你，${nick}！`, '🎉'); enterApp(); }, 150);
    };
  }
  /* ---------------- 存档找回码（一键登录数据 · 重装/换机可凭码找回） ---------------- */
  async function ensureRecCode() {
    if (!S || S.acct) return null;
    if (S.recCode) return S.recCode;
    try {
      const c = cloudId();
      const r = await sbRpc('pk_ensure_rec_code', { p_uid: c.uid, p_token: c.token });
      if (r && r.ok && r.code) { S.recCode = r.code; persist(); return r.code; }
    } catch (e) {}
    return null;
  }
  function recCodeSheet() {
    const show = () => {
      sheet(`<h3>🛟 存档找回码</h3>
        <p class="sheet-sub">重装 App、清除数据或换手机后，在登录页点「用找回码找回存档」输入这个码，打卡记录、会员都会回来</p>
        <div class="rec-code">${esc(S.recCode || '')}</div>
        <div class="sheet-actions">
          <button class="btn btn-ghost" id="recCopy">复制找回码</button>
          <button class="btn btn-primary" id="recOk">知道了</button>
        </div>
        <p class="muted tiny" style="text-align:center;margin-top:8px">记得截图保存 · 码给别人，别人就能拿走这份记录</p>`);
      $('#recCopy').onclick = async () => { await copyText(S.recCode); toast('找回码已复制', '🛟'); };
      $('#recOk').onclick = closeSheet;
    };
    if (S.recCode) return show();
    sheet(`<h3>🛟 存档找回码</h3><p class="sheet-sub">正在生成…</p>`);
    ensureRecCode().then((code) => {
      if (code) show();
      else { closeSheet(); toast('生成失败，稍后再试', '⚠️'); }
    });
  }
  function applyRecover(r) {
    const key = 'wx_recover_' + r.uid;
    let acc = DB.accounts[key];
    if (!acc) {
      acc = fixSave(freshSave());
      acc.wx = { wxid: key, nick: r.nickname || '玩家' };
      acc.nickname = r.nickname || '玩家';
      acc.avatar = r.avatar || '🐣';
      acc.gender = r.gender === 'girl' ? 'girl' : 'boy';
      restoreDays(acc, r);
    }
    acc.cloud = { uid: r.uid, token: r.token };
    if (r.rec_code) acc.recCode = r.rec_code;
    if (r.vip && (!acc.vip || (acc.vip.until || 0) < Date.now())) {
      /* 云端有精确到期时间就按它还原（客服设几天就是几天），老数据退回 30 天 */
      const vu = r.vip_until ? Date.parse(r.vip_until) : 0;
      acc.vip = { until: vu > Date.now() ? vu : Date.now() + 30 * DAY, plan: '找回恢复', code: '' };
    }
    acc.acct = acc.acct || '';
    DB.accounts[key] = acc;
    DB.current = key;
    S = acc;
    persist(); closeSheet();
    setTimeout(() => { toast('存档找回来啦！', '🛟'); enterApp(); }, 150);
  }
  function openRecoverLogin() {
    sheet(`<h3>🛟 用找回码找回存档</h3>
      <p class="sheet-sub">输入之前保存的找回码，这份记录就会回到这台手机</p>
      <div class="form">
        <input id="recInput" maxlength="16" placeholder="例如 KP1A2B3C4D" autocomplete="off" autocapitalize="characters">
        <button class="btn btn-primary btn-lg" id="recGo" style="margin-top:10px">找回并登录</button>
      </div>`);
    const go = $('#recGo');
    $('#recInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
    setTimeout(() => { const i = $('#recInput'); if (i) i.focus(); }, 60);
    go.onclick = async () => {
      const code = $('#recInput').value.trim().toUpperCase();
      if (!code) return toast('把找回码粘进来', '🛟');
      go.disabled = true;
      try {
        const r = await sbRpc('pk_recover', { p_code: code });
        if (r && r.ok) applyRecover(r);
        else { go.disabled = false; toast('没有找到对应的存档，检查一下码', '⚠️'); }
      } catch (e) { go.disabled = false; toast('连不上云端，检查一下网络', '📡'); }
    };
  }

  /* ---------------- 账号密码登录（与本地一键登录并存） ---------------- */
  function restoreDays(acc, r) {
    const now = Date.now();
    if (r.smoke > 0 && !acc.smoke) acc.smoke = { cfg: { years: 0, cigs: 0, price: 0, started: now - r.smoke * DAY }, total: r.smoke, lastDate: '', lastTime: null, kidName: '', days: [] };
    if (r.alcohol > 0 && !acc.alcohol) acc.alcohol = { cfg: { years: 0, baijiu: 0, baijiuP: 0, bottle: 0, bottleP: 0, started: now - r.alcohol * DAY }, total: r.alcohol, lastDate: '', lastTime: null, days: [] };
    if (r.fit > 0 && !acc.fit) acc.fit = { cfg: { h: 170, w: 65, started: now - r.fit * DAY }, total: r.fit, lastDate: '', lastTime: null, days: [] };
  }
  function applyAcctLogin(user, r) {
    const key = 'acct_' + user;
    let acc = DB.accounts[key];
    if (!acc) {
      acc = fixSave(freshSave());
      acc.wx = { wxid: key, nick: r.nickname || user };
      acc.nickname = r.nickname || user;
      acc.avatar = r.avatar || '🐷';
      restoreDays(acc, r);
    }
    acc.acct = user;
    acc.g = false;
    acc.cloud = { uid: r.uid, token: r.token };
    DB.accounts[key] = acc;
    DB.current = key;
    S = acc;
    /* 先不刷新本机时间戳，才能正确判断云端是否有更新的存档 */
    localStorage.setItem(DB_KEY, JSON.stringify(DB));
    closeSheet();
    /* 后台拉同账号其它设备的记录（拉到更新数据时会自动重绘，不阻塞登录） */
    savePullAndApply(true);
    setTimeout(() => { toast(`欢迎回来，${S.nickname}！`, '🎉'); enterApp(); }, 150);
  }
  /* ---------------- Google 一键登录（iOS / Android 通用） ---------------- */
  function googleBridge() {
    if (window.NativeGoogle && window.NativeGoogle.available && window.NativeGoogle.available()) return 'android';
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.google) return 'ios';
    return null;
  }
  function initGoogleBtn() {
    const wrap = $('#googleWrap');
    if (!wrap) return;
    if (!googleBridge()) { wrap.remove(); return; }
    wrap.innerHTML = '<button class="btn btn-google btn-lg" id="acctGoogle">' +
      '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>' +
      '<span>' + LZ('用 Google 账号继续', 'Continue with Google') + '</span></button>' +
      '<div class="or-line"><span>' + LZ('或', 'or') + '</span></div>';
    $('#acctGoogle').onclick = googleSignIn;
  }
  let googleBusy = false;
  function googleSignIn() {
    if (googleBusy || !googleBridge()) return;
    googleBusy = true;
    try {
      if (window.NativeGoogle) window.NativeGoogle.signIn();
      else window.webkit.messageHandlers.google.postMessage({ action: 'signIn' });
    } catch (e) { googleBusy = false; toast(LZ('Google 登录打不开，稍后再试', "Can't open Google Sign-In, try again later"), '⚠️'); }
  }
  /* 原生层回调：iOS {ok:true, session:{access_token,...}}；Android {ok:true, idToken, email, name}；失败 {ok:false, err} */
  window.__googleResult = async function (r) {
    googleBusy = false;
    if (!r || !r.ok) {
      if (r && r.err === 'cancel') toast(LZ('已取消', 'Cancelled'), 'ℹ️');
      else if (r && r.err === 'noconfig') toast(LZ('Google 登录还没配置好', 'Google Sign-In is not configured yet'), '⚠️');
      else toast(LZ('Google 登录失败，可以改用账号密码登录', 'Google Sign-In failed. Try email and password instead.'), '⚠️');
      return;
    }
    try {
      let at = '', email = 'Google', nick = '';
      if (r.session && r.session.access_token) {
        at = r.session.access_token;
        const u = await fetch(SB_URL + '/auth/v1/user', {
          headers: { apikey: SB_KEY, Authorization: 'Bearer ' + at },
        }).then((x) => x.json());
        email = (u && u.email) || 'Google';
        const md = (u && u.user_metadata) || {};
        nick = String(md.full_name || md.name || '').slice(0, 12);
      } else if (r.idToken) {
        const ex = await fetch(SB_URL + '/auth/v1/token?grant_type=id_token', {
          method: 'POST',
          headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'google', id_token: r.idToken }),
        }).then((x) => x.json());
        if (!ex || !ex.access_token) { toast(LZ('Google 登录失败，可以改用账号密码登录', 'Google Sign-In failed. Try email and password instead.'), '⚠️'); return; }
        at = ex.access_token;
        email = (ex.user && ex.user.email) || r.email || 'Google';
        const md2 = (ex.user && ex.user.user_metadata) || {};
        nick = String(md2.full_name || md2.name || r.name || '').slice(0, 12);
      } else { toast(LZ('Google 登录失败，可以改用账号密码登录', 'Google Sign-In failed. Try email and password instead.'), '⚠️'); return; }
      const res = await sbRpc('pk_login_google', { p_nick: nick || 'Player' }, at);
      if (res && res.ok) applyGoogleLogin(res, email);
      else toast(LZ('登录没成功，稍后再试', "Couldn't sign in. Try again later."), '⚠️');
    } catch (e) { toast(LZ('连不上云端，检查一下网络', "Can't reach the cloud. Check your network."), '📡'); }
  };
  function applyGoogleLogin(r, email) {
    const key = 'acct_g_' + r.uid;
    let acc = DB.accounts[key];
    if (!acc) {
      acc = fixSave(freshSave());
      acc.wx = { wxid: key, nick: r.nickname || 'Player' };
      acc.nickname = r.nickname || 'Player';
      acc.avatar = r.avatar || '🐷';
      restoreDays(acc, r);
    }
    acc.acct = email || 'Google';
    acc.g = true;
    acc.cloud = { uid: r.uid, token: r.token };
    DB.accounts[key] = acc;
    DB.current = key;
    S = acc;
    localStorage.setItem(DB_KEY, JSON.stringify(DB));
    closeSheet();
    savePullAndApply(true);
    setTimeout(() => { toast(LZ('欢迎回来，' + S.nickname + '！', 'Welcome back, ' + S.nickname + '!'), '🎉'); enterApp(); }, 150);
  }

  /* ---------------- Sign in with Apple（iOS 原生 AuthenticationServices） ---------------- */
  function appleBridge() {
    return (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.apple) ? 'ios' : null;
  }
  let appleBusy = false;
  function appleSignIn() {
    if (appleBusy || !appleBridge()) return;
    appleBusy = true;
    try { window.webkit.messageHandlers.apple.postMessage({ action: 'signIn' }); }
    catch (e) { appleBusy = false; toast(LZ('Apple 登录打不开，稍后再试', "Can't open Sign in with Apple — try again later"), '⚠️'); }
  }
  /* 原生回调：{ok:true, idToken, email, name, user} / {ok:false, err:'cancel'|...} */
  window.__appleResult = async function (r) {
    appleBusy = false;
    if (!r || !r.ok) {
      if (r && r.err === 'cancel') toast(LZ('已取消', 'Cancelled'), 'ℹ️');
      else toast(LZ('Apple 登录失败，可以改用账号密码登录', 'Apple sign-in failed — try account login instead'), '⚠️');
      return;
    }
    try {
      let at = '', email = r.email || 'Apple', nick = String(r.name || '').slice(0, 12);
      if (r.idToken) {
        const ex = await fetch(SB_URL + '/auth/v1/token?grant_type=id_token', {
          method: 'POST',
          headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'apple', id_token: r.idToken }),
        }).then((x) => x.json());
        if (!ex || !ex.access_token) { toast(LZ('Apple 登录失败，可以改用账号密码登录', 'Apple sign-in failed — try account login instead'), '⚠️'); return; }
        at = ex.access_token;
        const u = ex.user || {};
        email = u.email || email;
        const md = u.user_metadata || {};
        nick = String(md.full_name || md.name || nick || '').slice(0, 12);
      } else { toast(LZ('Apple 登录失败，可以改用账号密码登录', 'Apple sign-in failed — try account login instead'), '⚠️'); return; }
      /* 优先 apple 专用 RPC；未部署时回退到已上线的 google 登录 RPC（同样按 auth.uid 识别） */
      let res = await sbRpc('pk_login_apple', { p_nick: nick || 'Player' }, at).catch(() => null);
      if (!res || !res.ok) res = await sbRpc('pk_login_google', { p_nick: nick || 'Player' }, at).catch(() => null);
      if (res && res.ok) applySocialLogin(res, email, 'apple');
      else toast(LZ('登录没成功，稍后再试', "Couldn't sign in. Try again later."), '⚠️');
    } catch (e) { toast(LZ('连不上云端，检查一下网络', "Can't reach the cloud. Check your network."), '📡'); }
  };
  /* Google 与 Apple 共用的落地：区分本地 key 前缀，保留原有恢复/拉取逻辑 */
  function applySocialLogin(r, email, provider) {
    const key = (provider === 'apple' ? 'acct_a_' : 'acct_g_') + r.uid;
    let acc = DB.accounts[key];
    if (!acc) {
      acc = fixSave(freshSave());
      acc.wx = { wxid: key, nick: r.nickname || 'Player' };
      acc.nickname = r.nickname || 'Player';
      acc.avatar = r.avatar || '🐷';
      restoreDays(acc, r);
    }
    acc.acct = email || provider;
    acc.g = true;
    acc.provider = provider;
    acc.cloud = { uid: r.uid, token: r.token };
    DB.accounts[key] = acc;
    DB.current = key;
    S = acc;
    localStorage.setItem(DB_KEY, JSON.stringify(DB));
    closeSheet();
    savePullAndApply(true);
    setTimeout(() => { toast(LZ('欢迎回来，' + S.nickname + '！', 'Welcome back, ' + S.nickname + '!'), '🎉'); enterApp(); }, 150);
  }
  /* Google 登录也走统一的落地函数 */
  function applyGoogleLogin(r, email) { applySocialLogin(r, email, 'google'); }
  /* 登录页社交按钮：Apple + Google 直接排在登录卡片里；原生桥不存在时对应按钮自动隐藏 */
  function renderLoginSocial() {
    const wrap = $('#socialBtns');
    if (!wrap) return;
    const gSVG = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
    const aSVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M17.05 12.54c-.03-2.6 2.12-3.85 2.22-3.91-1.21-1.77-3.1-2.01-3.77-2.03-1.6-.16-3.13.94-3.95.94-.82 0-2.08-.92-3.42-.9-1.76.02-3.38 1.02-4.28 2.59-1.83 3.17-.47 7.86 1.31 10.43.87 1.26 1.91 2.67 3.27 2.62 1.31-.05 1.81-.85 3.39-.85 1.58 0 2.03.85 3.41.82 1.41-.02 2.3-1.28 3.16-2.55.99-1.46 1.4-2.87 1.42-2.94-.03-.01-2.72-1.04-2.76-4.22zM14.62 4.9c.72-.87 1.21-2.08 1.08-3.28-1.04.04-2.3.7-3.05 1.57-.67.77-1.26 2-1.1 3.18 1.16.09 2.35-.59 3.07-1.47z"/></svg>';
    let html = '';
    if (appleBridge()) html += '<button class="btn btn-apple btn-lg" id="appleLoginBtn">' + aSVG + '<span>' + LZ('用 Apple 登录', 'Sign in with Apple') + '</span></button>';
    if (googleBridge()) html += '<button class="btn btn-google btn-lg" id="googleLoginBtn">' + gSVG + '<span>' + LZ('用 Google 账号继续', 'Continue with Google') + '</span></button>';
    wrap.innerHTML = html;
    if (appleBridge()) $('#appleLoginBtn').onclick = appleSignIn;
    if (googleBridge()) $('#googleLoginBtn').onclick = googleSignIn;
  }
  /* 覆盖 GOOGLE_JS_IOS 里的同名函数：Google 按钮不再塞进账号弹窗 */
  function initGoogleBtn() { renderLoginSocial(); }
  /* “先逛逛，稍后再登录”：不登录直接进入，复用本机已有游客存档，没有就新建一个 */
  function guestEnter() {
    const ids = Object.keys(DB.accounts).filter((id) => !id.startsWith('acct_'));
    if (ids.length) {
      S = fixSave(DB.accounts[ids[0]]); DB.current = ids[0];
    } else {
      const key = 'wx_' + Date.now().toString(36);
      S = fixSave(freshSave());
      S.wx = { wxid: key, nick: '玩家' };
      S.nickname = '玩家';
      DB.accounts[key] = S; DB.current = key;
    }
    persist(); closeSheet();
    setTimeout(enterApp, 120);
  }

  function acctErrMsg(err, mode) {
    const map = {
      user_taken: '这个账号已经被注册了，换一个吧',
      bad_user: '账号要 6-16 位字母或数字',
      bad_pass: mode === 'login' ? '密码不对，再想想' : '密码至少 6 位',
      no_user: '没有这个账号，切到「注册新账号」吧',
      locked: '密码错太多次了，10 分钟后再试',
    };
    return map[err] || '操作失败，稍后再试';
  }
  function openAcctLogin(prefill) {
    sheet(`<h3>🔑 账号登录</h3>
      <p class="sheet-sub">登录后换手机、换浏览器也能找回打卡记录</p>
      <div class="seg" id="acctMode">
        <button class="seg-b active" data-m="login">登录</button>
        <button class="seg-b" data-m="reg">注册新账号</button>
      </div>
      <div class="form">
        <label>账号</label>
        <input id="acctUser" maxlength="16" placeholder="6-16 位字母或数字" autocomplete="username" value="${esc(prefill || '')}">
        <label>密码</label>
        <input id="acctPass" type="password" maxlength="32" placeholder="至少 6 位" autocomplete="current-password">
        <div id="acctNickWrap" class="hidden"><label>昵称</label>
          <input id="acctNick" maxlength="12" placeholder="显示在好友列表里的名字"></div>
        <button class="btn btn-primary btn-lg" id="acctGo" style="margin-top:12px">登录</button>
      </div>
      <p class="muted tiny" style="text-align:center;margin-top:10px">忘记密码无法找回，请记牢 · 账号只用来同步记录</p>`);
    let mode = 'login';
    const go = $('#acctGo');
    $$('#acctMode .seg-b').forEach((b) => b.addEventListener('click', () => {
      mode = b.dataset.m;
      $$('#acctMode .seg-b').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      $('#acctNickWrap').classList.toggle('hidden', mode !== 'reg');
      go.textContent = mode === 'reg' ? '注册并登录' : '登录';
    }));
    const submit = async () => {
      const user = $('#acctUser').value.trim().toLowerCase();
      const pass = $('#acctPass').value;
      if (!/^[a-z0-9_]{3,16}$/.test(user)) return toast('账号要 6-16 位字母或数字', '🔑');
      /* 注册要求 6-16 位；登录放宽到 3-16 位，兼容早期注册的老账号 */
      if (mode === 'reg' && user.length < 6) return toast('账号要 6-16 位字母或数字', '🔑');
      if (pass.length < 6) return toast('密码至少 6 位', '🔒');
      go.disabled = true;
      try {
        const r = mode === 'reg'
          ? await sbRpc('pk_register', { p_user: user, p_pass: pass, p_nick: ($('#acctNick').value || '').trim() })
          : await sbRpc('pk_login', { p_user: user, p_pass: pass });
        if (!r || !r.ok) { go.disabled = false; return toast(acctErrMsg(r && r.err, mode), '⚠️'); }
        applyAcctLogin(user, r);
      } catch (e) { go.disabled = false; toast('连不上云端，检查一下网络', '📡'); }
    };
    go.onclick = submit;
    $('#acctPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  }
  function acctChangePass() {
    if (!S || !S.acct) return;
    sheet(`<h3>${LZ('🔒 修改密码', '🔒 Change password')}</h3>
      <p class="sheet-sub">${LZ('账号：' + esc(S.acct), 'Account: ' + esc(S.acct))}</p>
      <div class="form">
        <label>${LZ('当前密码', 'Current password')}</label><input id="pwOld" type="password" maxlength="32">
        <label>${LZ('新密码', 'New password')}</label><input id="pwNew" type="password" maxlength="32" placeholder="${LZ('至少 6 位', 'At least 6 characters')}">
        <button class="btn btn-primary btn-lg" id="pwGo" style="margin-top:12px">${LZ('保存新密码', 'Save new password')}</button>
      </div>`);
    $('#pwGo').onclick = async () => {
      const o = $('#pwOld').value, n = $('#pwNew').value;
      if (n.length < 6) return toast(LZ('新密码至少 6 位', 'At least 6 characters'), '🔒');
      const c = cloudId();
      try {
        const r = await sbRpc('pk_change_pass', { p_uid: c.uid, p_token: c.token, p_old: o, p_new: n });
        if (r && r.ok) { closeSheet(); toast(LZ('密码已更新，记牢它', 'Password updated'), '🔒'); }
        else if (r && r.err === 'wrong_old') toast(LZ('当前密码不对', 'Current password is wrong'), '⚠️');
        else if (r && r.err === 'bad_new') toast(LZ('新密码至少 6 位', 'At least 6 characters'), '⚠️');
        else toast(LZ('没改成，稍后再试', 'Could not change it — try again'), '⚠️');
      } catch (e) { toast(LZ('连不上云端，检查一下网络', 'Cannot reach the server — check your network'), '📡'); }
    };
  }
  function accountSheet() {
    if (!S) return;
    sheet(`<h3>${LZ('🔑 我的账号', '🔑 My Account')}</h3>
      ${(() => { let wl; if (S.g) { const pv = S.provider === 'google' ? LZ('Google 账号', 'Google account') : LZ('Apple 账号', 'Apple account'); wl = (S.nickname ? esc(S.nickname) + ' · ' : '') + pv; } else { wl = esc(S.acct || LZ('本机存档', 'Local save')); } return `<p class="sheet-sub">${LZ('当前账号：' + wl + ' · 换手机登录这个账号就能找回记录', 'Signed in as ' + wl + ' · sign in on a new phone to restore your data')}</p>`; })()}
      <div class="sheet-actions col">
        ${(!S.g && S.acct) ? `<button class="btn btn-primary btn-lg" id="acctPwd">${LZ('修改密码', 'Change password')}</button>` : ''}
        <button class="btn btn-danger" id="acctDel">${LZ('注销账号', 'Delete account')}</button>
      </div>
      <p class="muted tiny" style="text-align:center;margin-top:10px">${LZ('注销后账号、打卡记录、帖子、聊天记录全部删除，无法恢复', 'This permanently deletes your account, check-ins, posts and chats. It cannot be undone.')}</p>`);
    if ($('#acctPwd')) $('#acctPwd').onclick = acctChangePass;
    $('#acctDel').onclick = acctDelete;
  }

  /* 注销账号：先清云端（账号凭据 + 打卡 + 帖子 + 聊天 + 好友），再删本机存档 */
  function acctDelete() {
    sheet(`<h3>${LZ('确定要注销账号吗？', 'Delete your account?')}</h3>
      <p class="sheet-sub">${LZ('「' + esc(S.nickname || '玩家') + '」的账号、打卡记录、积分、小纸条、花园帖子、聊天记录会被永久删除，好友和社区里都搜不到你。此操作不可恢复。', 'Everything for "' + esc(S.nickname || 'Player') + '" — account, check-ins, points, notes, garden posts and chats — will be deleted for good. Friends and the community will no longer find you. This cannot be undone.')}</p>
      <p class="sheet-sub">${LZ('如果只是想删掉某条帖子或聊天，可以在对应页面单独删除，不必注销账号。', 'If you only want to remove a post or a chat, delete it on that page instead — no need to delete the account.')}</p>
      <div class="sheet-actions">
        <button class="btn btn-ghost" id="acctDelNo">${LZ('再想想', 'Cancel')}</button>
        <button class="btn btn-danger" id="acctDelYes">${LZ('确认注销', 'Delete')}</button>
      </div>`);
    $('#acctDelNo').onclick = accountSheet;
    $('#acctDelYes').onclick = async () => {
      const btn = $('#acctDelYes');
      btn.disabled = true; btn.textContent = LZ('正在删除…', 'Deleting…');
      const id = DB.current;
      try { await purgeCloud(S); } catch (e) {}
      try { if (id) delete DB.accounts[id]; DB.current = null; persist(); } catch (e) {}
      closeSheet();
      toast(LZ('账号与全部数据已删除', 'Account and all data deleted'), '🗑️');
      setTimeout(() => location.reload(), 900);
    };
  }

  function logout() {
    sheet(`<h3>${LZ('退出当前账号？', 'Log out?')}</h3><p class="sheet-sub">${LZ('退出后这份坚持记录会保留，重新登录即可继续。', 'Your records stay on this device — log back in to continue.')}</p>
      <div class="sheet-actions"><button class="btn btn-ghost" id="noOut">${LZ('取消', 'Cancel')}</button>
      <button class="btn btn-danger" id="yesOut">${LZ('退出登录', 'Log out')}</button></div>`);
    $('#noOut').onclick = closeSheet;
    $('#yesOut').onclick = () => { DB.current = null; persist(); location.reload(); };
  }
  function resetModule(mod) {
    const names = { smoke: LZ('戒烟', 'smoking'), alcohol: LZ('戒酒', 'drinking'), fit: LZ('运动', 'workout') };
    sheet(`<h3>${LZ('重新开始' + names[mod] + '？', 'Restart ' + names[mod] + '?')}</h3><p class="sheet-sub">${LZ('会清空' + names[mod] + '的全部打卡记录和开始时间，不能撤销。', 'This clears all your ' + names[mod] + ' check-ins and start date. It cannot be undone.')}</p>
      <div class="sheet-actions"><button class="btn btn-ghost" id="noReset">${LZ('取消', 'Cancel')}</button>
      <button class="btn btn-danger" id="yesReset">${LZ('重新开始', 'Restart')}</button></div>`);
    $('#noReset').onclick = closeSheet;
    $('#yesReset').onclick = () => {
      S[mod] = null;
      persist(); closeSheet();
      toast(LZ('已重新开始' + names[mod], 'Restarted ' + names[mod]), '🌱');
      render();
    };
  }

  /* ---------------- 入口 ---------------- */
  function enterApp() {
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    render();
    if (window.QuitMusic && QuitMusic.enabled()) QuitMusic.play();
    /* 静默把昵称和天数同步到云端，好友才搜得到 */
    setTimeout(() => { if (S && S.nickname) sbSync().catch(() => {}); }, 2500);
    setTimeout(() => { logCloudPull().catch(() => {}); }, 4000);
    /* 同账号三端同步：已有本机存档直接进 App 时，也拉一次云端最新记录 */
    setTimeout(() => { if (S && S.acct) savePullAndApply(true); }, 1200);
    /* 静默生成存档找回码，重装/换机可凭码找回 */
    setTimeout(() => { ensureRecCode(); }, 4000);
    /* 私信提醒：马上查一次，之后每 30 秒查一次 */
    setTimeout(dmCheck, 3000);
    if (dmPollTimer) clearInterval(dmPollTimer);
    dmPollTimer = setInterval(dmCheck, 30000);
    const bell = $('#dmBell');
    if (bell) bell.onclick = dmBellSheet;
  }

  /* ---------------- 打卡 ---------------- */
  function doCheckin(mod, replyIco) {
    const m = S[mod];
    if (!m) return;
    if (m.lastDate === todayStr()) return toast('今天已经打卡过啦，明天再来～', '✅');
    if (!m.cfg.started) m.cfg.started = Date.now();     // 首次打卡才算开始
    m.total = (m.total || 0) + 1;
    m.lastDate = todayStr();
    m.lastTime = Date.now();
    if (!Array.isArray(m.days)) m.days = [];
    if (!m.days.includes(m.lastDate)) m.days.push(m.lastDate);   // 打卡日历历史
    if (S.pointsToday.d !== todayStr()) S.pointsToday = { d: todayStr(), n: 0 };
    let pts = 0;
    if (S.pointsToday.n < 3) { S.points += 1; S.pointsToday.n += 1; pts = 1; }
    persist();
    toast('加油，宝贝' + (pts ? '  ⭐+1' : ''), replyIco || '💪');
    render();
  }

  /* ---------------- 场景 / 小朋友 ---------------- */
  function sceneK(mod) {
    const hairC = S.gender === 'boy' ? '#3d3244' : '#5a3d3d';
    const shirt = mod === 'smoke' ? '#8fd6b8' : mod === 'alcohol' ? '#f0b48c' : '#9fc4ff';
    const vip = vipOn();
    if (mod === 'fit') {
      const c = S.fit && S.fit.cfg;
      let body = 'normal';
      if (c && c.h && c.w) {
        const bmi = c.w / Math.pow(c.h / 100, 2);
        body = bmi > 23.9 ? 'fat' : bmi < 18.5 ? 'thin' : 'normal';
      }
      return { gender: S.gender, stage: 2, body, hairC, shirt, vip };
    }
    const m = S[mod];
    const years = m.cfg.years;
    const stage = QuitArt.stageOf(years, m.total || 0);
    return { gender: S.gender, stage, hairC, shirt, vip, iv: mod === 'alcohol' && years > 10 && (m.total || 0) < 5 };
  }
  function isDay() {
    const f = localStorage.getItem('quitwalk_force_period');
    if (f === 'day') return true;
    if (f === 'night') return false;
    const h = new Date().getHours();
    return h >= 7 && h < 19;
  }
  function stageHTML(mod, goalText) {
    const sceneSvg = QuitArt.scene(isDay() ? 'day' : 'night', sceneIdxs[mod], sceneK(mod));
    const pageSign = (S.signature && typeof S.signature === 'object') ? (S.signature[mod] || '') : (S.signature || '');
    return `<div class="stage">
      ${sceneSvg}
      <button class="scene-btn" data-act="scene" title="换个场景">🖼️</button>
      <div class="goal-banner">${goalText}</div>
      ${pageSign ? `<div class="goal-sign">“${esc(pageSign)}”</div>` : ''}
    </div>`;
  }
  function titleBar(mod, list) {
    return `<div class="title-bar">
      ${titleBadge(list, S[mod].total || 0)}
      <button class="lv-mini" data-lv="${mod}">等级说明</button>
    </div>`;
  }
  function titleBadge(list, days) {
    const t = titleOf(list, days);
    return `<button class="title-badge" data-act="titleInfo"><span class="tb-ico">🎖️</span>${t[1]}<small>· 第 ${days} 天</small></button>`;
  }
  function healthHTML(list, started) {
    const days = elapsedDays(started);
    const rows = list.map(([name, dur]) => {
      const p = Math.min(100, days / dur * 100);
      return `<div class="hp-row"><span class="hp-name">${name}</span>
        <div class="hp-bar"><i style="width:${p}%"></i></div><b class="hp-pct ${p >= 100 ? 'gold' : ''}">${pctText(p)}</b></div>`;
    }).join('');
    return `<div class="card"><h3>🌿 身体变化参考</h3>${rows}
      <p class="muted tiny" style="margin:10px 0 0;line-height:1.65;text-align:left">上面的进度是常见科普里提到的大致时间，用来给自己打气的参考，不是体检结果，也不能代替医生的建议。</p></div>`;
  }
  function statsRow(items) {
    return `<div class="stats-grid">${items.map(([k, v]) => `<div class="stat"><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;
  }
  function bindScene() {
    const b = $('.scene-btn');
    if (b) b.addEventListener('click', () => { sceneIdxs[tab] = 1 - sceneIdxs[tab]; render(); });
  }
  function bindTitle(list, mod) {
    const tb = $('.title-badge');
    if (tb) tb.addEventListener('click', () => {
      const t = titleOf(list, S[mod].total || 0);
      sheet(`<h3>🎖️ ${t[1]}</h3><p class="sheet-sub">${t[2]}</p>
        <p class="muted tiny">打卡断了也不影响称号，随时可以接着打。当前累计打卡 ${S[mod].total || 0} 天。</p>
        <button class="btn btn-primary btn-lg" onclick="document.querySelector('.sheet-mask').remove()">知道啦</button>`);
    });
  }
  function levelsSheet(list, mod) {
    const total = (S[mod] && S[mod].total) || 0;
    const rows = list.map(([d, name, desc]) => `<div class="lv-row ${total >= d && total > 0 ? '' : ''}">
      <span class="lv-day">${d === 0 ? '未打卡' : '第 ' + d + ' 天'}</span>
      <span class="lv-name">${name}</span>
      <small>${desc}</small></div>`).join('');
    sheet(`<h3>🏅 等级说明</h3><p class="sheet-sub">按累计打卡天数升级，断了也不掉级</p>
      <div class="lv-list">${rows}</div>
      <button class="btn btn-primary btn-lg" style="margin-top:12px" onclick="document.querySelector('.sheet-mask').remove()">看完了</button>`);
  }
  function infoCard(mod, title, fieldsHtml, saveHandler) {
    const open = infoOpen[mod];
    const el = `<div class="card info-card">
      <button class="info-toggle" data-info="${mod}">⚙️ 基本信息 <em>${open ? '收起' : '点击展开'}</em></button>
      <div class="info-body ${open ? '' : 'hidden'}" id="info_${mod}">
        <div class="form form-row">${fieldsHtml}</div>
        <button class="btn btn-ghost sm save-btn" id="save_${mod}">保存修改</button>
        <button class="btn btn-danger sm restart-btn" data-restart="${mod}">🔄 重新开始${title}</button>
      </div>
    </div>`;
    return el;
  }
  function bindInfo(mod, handler) {
    const tb = $(`[data-info="${mod}"]`);
    if (tb) tb.addEventListener('click', () => { infoOpen[mod] = !infoOpen[mod]; render(); });
    const sb = $(`#save_${mod}`);
    if (sb) sb.onclick = handler;
    const rb = $(`[data-restart="${mod}"]`);
    if (rb) rb.onclick = () => resetModule(mod);
  }

  /* ---------------- 戒烟 ---------------- */
  function renderSmoke() {
    const m = S.smoke;
    if (!m || !m.cfg) return smokeForm();
    const days = elapsedDays(m.cfg.started);
    const cigs = days * m.cfg.cigs;
    const money = days * m.cfg.cigs / 20 * m.cfg.price;
    const life = (days * 0.3).toFixed(1);
    const started = m.cfg.started;
    const t = titleOf(SMOKE_TITLES, m.total || 0);
    const today = m.lastDate === todayStr();

    $('#main').innerHTML = `
      ${stageHTML('smoke', '断崖式戒烟，目标100天！')}
      <div class="dock">
        <button class="act" data-act="hug">🤗 抱一抱</button>
        <button class="act" data-act="punch">👊 打一拳</button>
        <button class="act" data-act="chest">🩻 肺部小窗</button>
        <button class="act primary" data-act="checkin" ${today ? 'disabled' : ''}>${today ? '✅ 今日已打卡' : '戒烟打卡'}</button>
      </div>
      ${titleBar('smoke', SMOKE_TITLES)}
      <div class="card">
        <h3>📊 戒烟数据</h3>
        ${statsRow([
          ['开始戒烟', started ? startLabel(started) : '未开始'],
          ['已戒烟', started ? fmtDur(Date.now() - started) : '未开始'],
          ['累计少吸', cigs.toFixed(1) + ' 支'],
          ['节省金额', money.toFixed(1) + ' ' + curUnit()],
          ['寿命', life + ' 天']
        ])}
      </div>
      ${healthHTML(SMOKE_HEALTH, started)}
      ${communityCard('smoke')}
      ${infoCard('smoke', '戒烟', `
        <div><label>烟龄（年）</label><input id="eYears" type="number" min="0" value="${m.cfg.years}"></div>
        <div><label>每天（支）</label><input id="eCigs" type="number" min="1" value="${m.cfg.cigs}"></div>
        <div><label>元/包</label><input id="ePrice" type="number" min="1" step="0.5" value="${m.cfg.price}"></div>
        <div style="flex-basis:100%"><label>个性签名</label><input id="eSign" maxlength="20" value="${esc(S.signature.smoke || '')}"></div>`)}
    `;
    bindScene(); bindTitle(SMOKE_TITLES, 'smoke');
    const kidBox = () => $('.scene-kid');
    $$('.act').forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.act;
      if (a === 'hug') { anim(kidBox(), 'jump'); toast(pick(['爱你哦～', '抱抱最温暖啦', '嘿嘿，被你抱住啦']), '🤗'); }
      if (a === 'punch') { anim(kidBox(), 'shake'); toast(pick(['我错了', '别打脸！', '呜呜下次不敢了']), '👊'); }
      if (a === 'chest') openChest();
      if (a === 'checkin') doCheckin('smoke', '🚭');
    }));
    bindInfo('smoke', () => {
      S.smoke.cfg.years = Math.max(0, parseInt($('#eYears').value, 10) || 0);
      S.smoke.cfg.cigs = Math.max(1, parseInt($('#eCigs').value, 10) || 20);
      S.smoke.cfg.price = Math.max(0.5, parseFloat($('#ePrice').value) || 10);
      S.signature.smoke = $('#eSign').value.trim();
      persist(); toast('已保存', '✏️'); render();
    });
    const lv = $('[data-lv="smoke"]');
    if (lv) lv.onclick = () => levelsSheet(SMOKE_TITLES, 'smoke');
  }

  function smokeForm() {
    $('#main').innerHTML = `
      <div class="card setup-card">
        <h3>🚬 开始戒烟</h3>
        <p class="muted tiny">先填几项基本信息，开始时间从你第一次打卡开始算</p>
        <div class="form">
          <label>烟龄（年）</label><input id="smYears" type="number" min="0" max="80" value="10">
          <label>每天抽烟数量（支）</label><input id="smCigs" type="number" min="1" max="100" value="20">
          <label>香烟价格（元/包 20支）</label><input id="smPrice" type="number" min="1" step="0.5" value="10">
          <label>个性签名（选填）</label><input id="smSign" maxlength="20" placeholder="默认：无语中..">
          <button class="btn btn-primary btn-lg" id="smGo" style="margin-top:12px">断崖式戒烟，开始！</button>
        </div>
      </div>`;
    $('#smGo').onclick = () => {
      const years = Math.max(0, parseInt($('#smYears').value, 10) || 0);
      const cigs = Math.max(1, parseInt($('#smCigs').value, 10) || 20);
      const price = Math.max(0.5, parseFloat($('#smPrice').value) || 10);
      const sign = $('#smSign').value.trim() || '无语中..';
      S.smoke = { cfg: { years, cigs, price, started: null }, total: 0, lastDate: '', lastTime: null, kidName: '' };
      S.signature.smoke = sign;
      persist();
      toast('填好啦，点打卡就算正式开始！', '🚬');
      render();
    };
  }

  function openChest() {
    const gone = Math.min(100, S.smoke.total || 0);
    sheet(`<h3>🩻 肺部小窗</h3><div class="organ-box">${QuitArt.lungs(gone)}</div>
      <p class="muted tiny" style="text-align:center;margin-top:10px">趣味示意，不是医学影像，也不能用来判断身体情况。</p>`);
  }

  /* ---------------- 戒酒 ---------------- */
  function renderAlcohol() {
    const m = S.alcohol;
    if (!m || !m.cfg) return alcoholForm();
    const days = elapsedDays(m.cfg.started);
    const bj = (days * m.cfg.baijiu).toFixed(1);
    const beer = (days * m.cfg.bottle).toFixed(1);
    const money = days * (m.cfg.baijiu * m.cfg.baijiuP + m.cfg.bottle * m.cfg.bottleP);
    const life = (days * 0.3).toFixed(1);
    const started = m.cfg.started;
    const today = m.lastDate === todayStr();

    $('#main').innerHTML = `
      ${stageHTML('alcohol', '保持清醒，目标 100 天！')}
      <div class="dock">
        <button class="act" data-act="kick">🦵 踹一脚</button>
        <button class="act" data-act="pat">🖐️ 拍拍肩</button>
        <button class="act" data-act="liver">🫀 肝脏小窗</button>
        <button class="act primary" data-act="checkin" ${today ? 'disabled' : ''}>${today ? '✅ 今日已打卡' : '戒酒打卡'}</button>
      </div>
      ${titleBar('alcohol', ALCOHOL_TITLES)}
      <div class="card">
        <h3>📊 戒酒数据</h3>
        ${statsRow([
          ['开始戒酒', started ? startLabel(started) : '未开始'],
          ['已戒酒', started ? fmtDur(Date.now() - started) : '未开始'],
          ['少喝白酒', bj + ' 斤'],
          ['少喝啤酒', beer + ' 瓶'],
          ['节省金额', money.toFixed(1) + ' ' + curUnit()],
          ['寿命', life + ' 天']
        ])}
      </div>
      ${healthHTML(ALCOHOL_HEALTH, started)}
      ${communityCard('alcohol')}
      ${infoCard('alcohol', '戒酒', `
        <div><label>酒龄（年）</label><input id="aYears" type="number" min="0" value="${m.cfg.years}"></div>
        <div><label>白酒（斤/天）</label><input id="aBJ" type="number" min="0" step="0.1" value="${m.cfg.baijiu}"></div>
        <div><label>白酒 元/斤</label><input id="aBJP" type="number" min="0" value="${m.cfg.baijiuP}"></div>
        <div><label>啤酒（瓶/天）</label><input id="aBeer" type="number" min="0" value="${m.cfg.bottle}"></div>
        <div><label>啤酒 元/瓶</label><input id="aBeerP" type="number" min="0" step="0.5" value="${m.cfg.bottleP}"></div>
        <div style="flex-basis:100%"><label>个性签名</label><input id="aSign" maxlength="20" value="${esc(S.signature.alcohol || '')}"></div>`)}
    `;
    bindScene(); bindTitle(ALCOHOL_TITLES, 'alcohol');
    const kidBox = () => $('.scene-kid');
    $$('.act').forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.act;
      if (a === 'kick') { anim(kidBox(), 'shake'); toast(pick(['哎哟！我错了', '再也不喝了', '疼疼疼，知道错了']), '🦵'); }
      if (a === 'pat') { anim(kidBox(), 'nod'); toast(pick(['肩膀都松快了', '谢谢你的手', '一下子清醒了']), '🖐️'); }
      if (a === 'liver') openLiver();
      if (a === 'checkin') doCheckin('alcohol', '🍺');
    }));
    bindInfo('alcohol', () => {
      const c = S.alcohol.cfg;
      c.years = Math.max(0, parseInt($('#aYears').value, 10) || 0);
      c.baijiu = Math.max(0, parseFloat($('#aBJ').value) || 0);
      c.baijiuP = Math.max(0, parseFloat($('#aBJP').value) || 0);
      c.bottle = Math.max(0, parseFloat($('#aBeer').value) || 0);
      c.bottleP = Math.max(0, parseFloat($('#aBeerP').value) || 0);
      S.signature.alcohol = $('#aSign').value.trim();
      persist(); toast('已保存', '✏️'); render();
    });
    const lv = $('[data-lv="alcohol"]');
    if (lv) lv.onclick = () => levelsSheet(ALCOHOL_TITLES, 'alcohol');
  }

  function alcoholForm() {
    $('#main').innerHTML = `
      <div class="card setup-card">
        <h3>🍺 开始戒酒</h3>
        <p class="muted tiny">填一下基本信息，看看小朋友现在被酒泡成什么样了</p>
        <div class="form">
          <label>酒龄（年）</label><input id="alYears" type="number" min="0" max="80" value="10">
          <label>平均每天白酒（斤）</label><input id="alBJ" type="number" min="0" step="0.1" value="1">
          <label>白酒价格（元/斤）</label><input id="alBJP" type="number" min="0" value="50">
          <label>平均每天啤酒（瓶 500ML）</label><input id="alBeer" type="number" min="0" value="2">
          <label>啤酒价格（元/瓶 500ML）</label><input id="alBeerP" type="number" min="0" step="0.5" value="3">
          <label>个性签名（选填）</label><input id="alSign" maxlength="20" placeholder="默认：无语中..">
          <button class="btn btn-primary btn-lg" id="alGo" style="margin-top:12px">保持清醒，开始！</button>
        </div>
      </div>`;
    $('#alGo').onclick = () => {
      S.alcohol = {
        cfg: {
          years: Math.max(0, parseInt($('#alYears').value, 10) || 0),
          baijiu: Math.max(0, parseFloat($('#alBJ').value) || 0),
          baijiuP: Math.max(0, parseFloat($('#alBJP').value) || 0),
          bottle: Math.max(0, parseFloat($('#alBeer').value) || 0),
          bottleP: Math.max(0, parseFloat($('#alBeerP').value) || 0),
          started: null
        }, total: 0, lastDate: '', lastTime: null
      };
      const sg = $('#alSign').value.trim();
      if (sg) S.signature.alcohol = sg;
      persist();
      toast('填好啦，点打卡就算正式开始！', '🍺');
      render();
    };
  }

  function openLiver() {
    const gone = Math.min(100, S.alcohol.total || 0);
    sheet(`<h3>🫀 肝脏小窗</h3><div class="organ-box">${QuitArt.liver(gone)}</div>
      <p class="muted tiny" style="text-align:center;margin-top:10px">趣味示意，不是医学影像，也不能用来判断身体情况。</p>`);
  }

  function openBelly() {
    const gone = Math.min(100, S.fit.total || 0);
    sheet(`<h3>🫃 体脂小窗</h3><div class="organ-box">${QuitArt.belly(gone)}</div>
      <p class="muted tiny" style="text-align:center;margin-top:10px">趣味示意，不是医学测量，也不能用来判断身体情况。</p>`);
  }

  /* ---------------- 减肥健身 ---------------- */
  function renderFit() {
    const m = S.fit;
    if (!m || !m.cfg) return fitForm();
    const c = m.cfg;
    const bmi = c.w / Math.pow(c.h / 100, 2);
    const today = m.lastDate === todayStr();

    $('#main').innerHTML = `
      ${stageHTML('fit', '生命在于运动，目标360天！')}
      <div class="dock">
        <button class="act" data-act="pat">🤚 摸摸头</button>
        <button class="act" data-act="feed">🍗 疯狂喂食</button>
        <button class="act" data-act="belly">🫃 体脂小窗</button>
        <button class="act primary" data-act="checkin" ${today ? 'disabled' : ''}>${today ? '✅ 今日已打卡' : '运动打卡'}</button>
      </div>
      ${titleBar('fit', FIT_TITLES)}
      <div class="card">
        <h3>📊 运动数据</h3>
        ${statsRow([['BMI', bmi.toFixed(1)], ['身材', bmi > 23.9 ? '偏胖' : bmi < 18.5 ? '偏瘦' : '完美'], ['已坚持', Math.max(0, Math.floor((Date.now() - c.started) / DAY)) + ' 天'], ['开始日期', (() => { const d = new Date(c.started); return (d.getMonth() + 1) + '月' + d.getDate() + '日'; })()]])}
      </div>
      ${communityCard('fit')}
      ${logCard()}
      ${infoCard('fit', '健身', `
        <div><label>身高（cm）</label><input id="fH" type="number" min="50" max="250" value="${c.h}"></div>
        <div><label>体重（kg）</label><input id="fW" type="number" min="10" max="400" step="0.1" value="${c.w}"></div>
        <div style="flex-basis:100%"><label>个性签名</label><input id="fSign" maxlength="20" value="${esc(S.signature.fit || '')}"></div>`)}
    `;
    bindScene(); bindTitle(FIT_TITLES, 'fit'); bindLog();
    const kidBox = () => $('.scene-kid');
    $$('.act').forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.act;
      if (a === 'pat') { anim(kidBox(), 'nod'); toast(pick(['好舒服呀', '头头被摸聪明了', '再摸摸～']), '🤚'); }
      if (a === 'feed') {
        anim(kidBox(), 'eat');
        toast(pick(['嗷呜——好吃！', '咔嚓咔嚓真香', bmi > 23.9 ? '再喂真要成球啦！' : '能量满满，练起来！']), '🍗');
      }
      if (a === 'belly') openBelly();
      if (a === 'checkin') doCheckin('fit', '🏃');
    }));
    bindInfo('fit', () => {
      c.h = Math.max(50, parseFloat($('#fH').value) || 0);
      c.w = Math.max(10, parseFloat($('#fW').value) || 0);
      S.signature.fit = $('#fSign').value.trim();
      persist(); toast('已保存', '✏️'); render();
    });
    const lv = $('[data-lv="fit"]');
    if (lv) lv.onclick = () => levelsSheet(FIT_TITLES, 'fit');
  }

  function fitForm() {
    $('#main').innerHTML = `
      <div class="card setup-card">
        <h3>🏃 开始健身打卡</h3>
        <p class="muted tiny">填一下身高体重，小朋友会变成你的抽象身材镜子</p>
        <div class="form">
          <label>身高（cm）</label><input id="ftH" type="number" min="50" max="250" placeholder="例如 170">
          <label>体重（kg）</label><input id="ftW" type="number" min="10" max="400" step="0.1" placeholder="例如 65">
          <button class="btn btn-primary btn-lg" id="ftGo" style="margin-top:12px">生命在于运动，开始！</button>
        </div>
      </div>`;
    $('#ftGo').onclick = () => {
      const h = parseFloat($('#ftH').value), w = parseFloat($('#ftW').value);
      if (!h || !w) return toast('身高体重都要填哦', '📏');
      S.fit = { cfg: { h, w, started: Date.now() }, total: 0, lastDate: '', lastTime: null };
      persist();
      const bmi = w / Math.pow(h / 100, 2);
      toast(bmi > 23.9 ? '胖成球的小盆友来陪你练！' : bmi < 18.5 ? '瘦成棍的小盆友来陪你吃！' : '完美身材的小伙伴来啦！', '🏃');
      render();
    };
  }

  /* ---------------- 训练日志 v2：健身/有氧/HIIT + 28天记录 + 云同步 ---------------- */
  function fitLog() {
    if (!S.fit.tlog || typeof S.fit.tlog !== 'object') S.fit.tlog = { hist: [] };
    if (!Array.isArray(S.fit.tlog.hist)) S.fit.tlog.hist = [];
    return S.fit.tlog;
  }
  function LZ(zh, en) { return (window.KKI18N && KKI18N.lang() === 'en') ? en : zh; }
  function tlPad(n) { return String(n).padStart(2, '0'); }
  function fmtSec(sec) { sec = Math.max(0, Math.floor(sec)); const m = Math.floor(sec / 60), s = sec % 60; return tlPad(m) + ':' + tlPad(s); }
  function pruneLog() {
    const L = fitLog(), cutoff = Date.now() - 28 * DAY;
    L.hist = L.hist.filter((r) => (r.ts || 0) >= cutoff).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 200);
  }
  function saveRec(rec) {
    rec.id = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    rec.ts = Date.now(); rec.d = todayStr();
    const L = fitLog(); L.hist.unshift(rec); pruneLog(); persist(); logCloudPush();
  }
  function logCloudPush() {
    const c = cloudId(); if (!c || !c.uid) return Promise.resolve();
    return sbRpc('pk_log_set', { p_uid: c.uid, p_token: c.token, p_data: { hist: fitLog().hist } }).catch(() => {});
  }
  async function logCloudPull() {
    const c = cloudId(); if (!c || !c.uid) return;
    try {
      const r = await sbRpc('pk_log_get', { p_uid: c.uid, p_token: c.token });
      const h = r && r.hist;
      if (!Array.isArray(h) || !h.length) return;
      const L = fitLog(), map = {};
      for (const x of L.hist) map[x.id] = x;
      for (const x of h) if (!map[x.id] || (x.ts || 0) > (map[x.id].ts || 0)) map[x.id] = x;
      L.hist = Object.values(map).sort((a, b) => (b.ts || 0) - (a.ts || 0));
      pruneLog(); persist();
    } catch (e) {}
  }
  const LOG_TYPES = { strength: ['💪', '健身训练', 'Strength'], cardio: ['🏃', '有氧训练', 'Cardio'], hiit: ['🔥', 'HIIT', 'HIIT'] };
  function logCard() {
    return `<div class="card"><h3>🏋️ ${LZ('训练日志', 'Training Log')}</h3>
      <p class="muted tiny" style="margin:0">${LZ('训练记录只保存在「运动记录」里，点进去看详细的动作和时长', 'Records are kept in History — tap in for exercises and time.')}</p>
      <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
        <button class="btn btn-primary" id="logTrain">🏃 ${LZ('运动训练', 'Train')}</button>
        <button class="btn btn-ghost" id="logRec3">📅 ${LZ('运动记录', 'History')}</button>
      </div></div>`;
  }
  function bindLog() {
    const a = $('#logTrain'); if (a) a.onclick = logTrainSheet;
    const b = $('#logRec3'); if (b) b.onclick = () => woOpen('hist');
  }
  function logTrainSheet() {
    const btn = (k) => { const [ico, zh, en] = LOG_TYPES[k]; return `<button class="btn btn-primary btn-lg" style="margin-top:10px" data-wo="${k}">${ico} ${LZ(zh, en)}</button>`; };
    sheet(`<h3>🏋️ ${LZ('选择训练类型', 'Choose a workout type')}</h3>
      <div style="display:flex;flex-direction:column;gap:2px;margin-top:8px">${btn('strength')}${btn('cardio')}${btn('hiit')}</div>`);
    $$('[data-wo]').forEach((b) => { b.onclick = () => woOpen(b.dataset.wo); });
  }
  /* ----- 训练全屏页 ----- */
  const TL = { timer: null, view: 'run', kind: 'strength', detail: null };
  function woStyle() {
    if ($('#woStyle')) return;
    const st = document.createElement('style'); st.id = 'woStyle';
    st.textContent = `
    #woRoot{position:fixed;inset:0;z-index:9998;background:#141126;color:#f2f2f8;overflow-y:auto;-webkit-overflow-scrolling:touch}
    .wo-top{display:flex;align-items:center;gap:10px;padding:12px 14px;position:sticky;top:0;background:rgba(20,17,38,.97);z-index:5}
    .wo-back{font-size:24px;background:none;border:none;color:#fff;padding:2px 8px;cursor:pointer}
    .wo-h1{flex:1;text-align:center;font-size:16px;font-weight:700}
    .wo-add{background:#5b8def;border:none;color:#fff;border-radius:10px;padding:9px 12px;font-size:13px;font-weight:600;white-space:nowrap;cursor:pointer}
    .wo-timer{display:flex;align-items:center;justify-content:center;gap:12px;margin:14px 0 4px;flex-wrap:wrap}
    .wo-clock{font-size:46px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:1px}
    .wo-clock.sm{font-size:28px}
    .wo-btn{padding:10px 16px;border-radius:12px;border:none;font-size:14px;font-weight:600;cursor:pointer}
    .wo-btn.go{background:#5b8def;color:#fff}
    .wo-btn.gh{background:rgba(255,255,255,.14);color:#fff}
    .wo-btn.fin{background:#3ecf8e;color:#06281a}
    .wo-btn.del{background:#ff5a5a;color:#fff}
    .wo-act{display:flex;gap:10px;margin:12px 14px 0}
    .wo-act .wo-btn{flex:1;padding:12px;font-size:15px;border-radius:13px}
    .wo-hint{text-align:center;color:#8f88b8;font-size:12px;margin:10px 14px 8px;line-height:1.5}
    .wo-box{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:12px;margin:10px 14px}
    .wo-row{display:flex;gap:6px;align-items:center;margin-top:8px}
    .wo-in{flex:1;min-width:0;padding:9px 2px;border-radius:9px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;text-align:center;font-size:14px;box-sizing:border-box}
    .wo-in.sm{flex:.58}
    .wo-in.nm{flex:2;text-align:left;padding:9px 10px}
    .wo-tag{flex:0 0 46px;font-size:12px;font-weight:700;color:#aeb4ff;white-space:nowrap}
    .wo-mini{background:rgba(255,255,255,.14);border:none;color:#fff;border-radius:9px;padding:8px 12px;font-size:12px;font-weight:600;white-space:nowrap;cursor:pointer}
    .wo-txt{background:none;border:none;color:#ff7d7d;font-size:13px;font-weight:700;padding:6px 2px;cursor:pointer;white-space:nowrap}
    .wo-x{background:none;border:none;color:#ff7d7d;font-size:17px;line-height:1;padding:0 2px;cursor:pointer;flex:0 0 14px}
    .ring{cursor:pointer;user-select:none;flex:0 0 42px}
    .ring text{fill:#fff;font-size:11px;font-weight:700}
    .hist-row{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.08);cursor:pointer}
    .hist-row:active{background:rgba(255,255,255,.05)}
    .hist-main{flex:1;min-width:0}
    .hist-main b{display:block;font-size:14px}
    .hist-main small{color:#a9a3cc;font-size:12px}
    .hist-date{flex:0 0 76px;text-align:right;font-size:11px;color:#8f88b8}
    .hiit-top{text-align:center;padding:18px 14px 2px}
    .hiit-round{font-size:15px;color:#aeb4ff;font-weight:700}
    .hiit-state{font-size:28px;font-weight:800;margin-top:4px}
    .hiit-big{font-size:min(26vw,160px);font-weight:900;text-align:center;font-variant-numeric:tabular-nums;line-height:1.12}
    .hiit-total{text-align:center;color:#8f88b8;font-size:13px}
    .hiit-total b{color:#cfcae8}
    .hiit-btns{display:flex;flex-direction:column;gap:10px;padding:18px 22px 8px}
    .hiit-btns .wo-btn{padding:15px;border-radius:15px;font-size:16px}
    .hiit-btns .semi{background:rgba(255,255,255,.16);color:#fff}
    .det-top{text-align:center;padding:18px 14px 6px}
    .det-type{font-size:21px;font-weight:800}
    .det-date{color:#8f88b8;font-size:12px;margin-top:5px}
    .det-time{margin-top:12px;font-size:14px;color:#cfcae8}
    .det-time b{font-size:19px;color:#3ecf8e;margin-left:4px}
    .det-list{margin:12px 14px 0;background:rgba(255,255,255,.05);border-radius:14px;padding:2px 12px}
    .det-row{padding:11px 0;border-bottom:1px dashed rgba(255,255,255,.12)}
    .det-row:last-child{border-bottom:none}
    .det-h{display:flex;justify-content:space-between;font-size:14px;gap:10px}
    .det-h span{color:#a9a3cc;font-size:12px;white-space:nowrap}
    .det-s{color:#a9a3cc;font-size:12px;margin-top:4px}
    .wo-mask{position:fixed;inset:0;z-index:10001;background:rgba(0,0,0,.62);display:flex;align-items:center;justify-content:center;padding:26px}
    .wo-dlg{width:100%;max-width:320px;background:#221d3c;border-radius:16px;padding:20px 18px;color:#f2f2f8;box-shadow:0 18px 50px rgba(0,0,0,.55)}
    .wo-dlg p{margin:0 0 16px;font-size:15px;line-height:1.55;text-align:center}
    .wo-dlg-btns{display:flex;gap:10px}
    .wo-dlg-btns .wo-btn{flex:1;padding:11px}
    `;
    document.head.appendChild(st);
  }
  function woClockHTML(id, secs) { return `<div class="wo-clock" id="${id}">${fmtSec(secs || 0)}</div>`; }
  function woTimerRow(id, secs) {
    return `<div class="wo-timer">${woClockHTML(id, secs)}
      <button class="wo-btn go" data-woact="toggle">${TL.run ? LZ('暂停', 'Pause') : LZ('开始', 'Start')}</button>
      <button class="wo-btn gh" data-woact="reset">${LZ('重置', 'Reset')}</button></div>`;
  }
  function woSecs() { return TL.acc + (TL.run ? (Date.now() - TL.t0) / 1000 : 0); }
  function woPaintClock() { const c = $('#woClock'); if (c) c.textContent = fmtSec(woSecs()); }
  /* 同一时间只允许一个计时器在跑：开始新的，就把其他的先暂停（时间保留，不会丢） */
  function stopOtherTimers(keep) {
    if (keep !== 'main' && TL.run) { TL.acc = woSecs(); TL.run = false; TL.t0 = null; }
    for (const rid in TL.rings) {
      const st = TL.rings[rid];
      if (rid !== keep && st && st.run) { st.done += (Date.now() - st.t0) / 1000; st.run = false; st.t0 = null; }
    }
    TL.cards.forEach((c, ci) => {
      if ('c' + ci !== keep && c.run) { c.acc = cardSecs(c); c.run = false; c.t0 = null; }
    });
  }
  function paintTimers() {
    const b = $('[data-woact="toggle"]');
    if (b) b.textContent = TL.run ? LZ('暂停', 'Pause') : LZ('开始', 'Start');
    TL.cards.forEach((c, ci) => {
      const el = $(`[data-woact="ctoggle"][data-ci="${ci}"]`);
      if (el) el.textContent = c.run ? LZ('暂停', 'Pause') : LZ('开始', 'Start');
      cardPaint(ci);
    });
    for (const rid in TL.rings) ringPaint(rid);
    woPaintClock();
  }
  function woToggle() {
    if (TL.run) { TL.acc = woSecs(); TL.run = false; TL.t0 = null; }
    else { stopOtherTimers('main'); TL.t0 = Date.now(); TL.run = true; }
    paintTimers();
  }
  function woReset() {
    TL.acc = 0; TL.run = false; TL.t0 = null;
    paintTimers();
  }
  /* 组间休息圆环 */
  function ringState(rid) {
    if (!TL.rings[rid]) TL.rings[rid] = { total: 0, done: 0, t0: null, run: false, mk: '' };
    return TL.rings[rid];
  }
  function ringRemain(r) { return Math.max(0, r.total - (r.done + (r.run ? (Date.now() - r.t0) / 1000 : 0))); }
  function ringHTML(rid) {
    const st = ringState(rid);
    const rem = ringRemain(st), pct = st.total > 0 ? Math.min(1, 1 - rem / st.total) : 0;
    return `<svg class="ring" viewBox="0 0 48 48" width="42" height="42" data-rid="${rid}">
      <circle cx="24" cy="24" r="20" fill="#0d0b1a" stroke="#000" stroke-width="4"></circle>
      <circle class="ring-fg" data-rfg="${rid}" cx="24" cy="24" r="20" fill="none" stroke="#5b8def" stroke-width="5" stroke-linecap="round"
        stroke-dasharray="125.66" stroke-dashoffset="${(125.66 * pct).toFixed(1)}" transform="rotate(-90 24 24)"></circle>
      <text data-rtx="${rid}" x="24" y="27" text-anchor="middle">${st.total > 0 ? fmtSec(Math.ceil(rem)) : '--:--'}</text></svg>`;
  }
  function ringPaint(rid) {
    const st = TL.rings[rid]; if (!st) return;
    const rem = ringRemain(st), pct = st.total > 0 ? Math.min(1, 1 - rem / st.total) : 0;
    const tx = $(`[data-rtx="${rid}"]`), fg = $(`[data-rfg="${rid}"]`);
    if (tx) tx.textContent = st.total > 0 ? fmtSec(Math.ceil(rem)) : '--:--';
    if (fg) fg.setAttribute('stroke-dashoffset', String((125.66 * pct).toFixed(1)));
  }
  function woOpen(kind) {
    closeSheet(); woStyle();
    TL.kind = kind === 'hist' ? 'hist' : kind;
    TL.view = kind === 'hist' ? 'hist' : 'run';
    TL.detail = null;
    TL.acc = 0; TL.run = false; TL.t0 = null;
    TL.rings = {};
    TL.blocks = [{ name: '', sets: [{ kg: '', reps: '', m: '', s: '' }] }];
    TL.cards = [{ title: '', acc: 0, t0: null, run: false }];
    TL.h = { steps: [{ n: '', m: '', s: '' }], idx: 0, done: 0, run: false, t0: null };
    if (!$('#woRoot')) { const d = document.createElement('div'); d.id = 'woRoot'; document.body.appendChild(d); }
    woRender();
    if (TL.timer) clearInterval(TL.timer);
    TL.timer = setInterval(woTick, 500);
  }
  function woClose() { if (TL.timer) { clearInterval(TL.timer); TL.timer = null; } const d = $('#woRoot'); if (d) d.remove(); render(); }
  function woTop(right) {
    const name = TL.kind === 'cardio' ? LZ('有氧训练', 'Cardio') : TL.kind === 'hiit' ? 'HIIT' : LZ('健身训练', 'Strength');
    return `<div class="wo-top"><button class="wo-back" data-woact="back">←</button>
      <div class="wo-h1">${name}</div>${right || ''}</div>`;
  }
  function woRender() {
    const r = $('#woRoot'); if (!r) return;
    if (TL.view === 'hist') return woRenderHist(r);
    if (TL.view === 'detail') return woRenderDetail(r);
    if (TL.kind === 'cardio') return woRenderCardio(r);
    if (TL.kind === 'hiit') return woRenderHiit(r);
    return woRenderStrength(r);
  }
  function woConfirm(msg, onOk) {
    const d = document.createElement('div');
    d.className = 'wo-mask';
    d.innerHTML = `<div class="wo-dlg"><p>${esc(msg)}</p>
      <div class="wo-dlg-btns"><button class="wo-btn gh" data-no>${LZ('取消', 'Cancel')}</button>
      <button class="wo-btn del" data-yes>${LZ('删除', 'Delete')}</button></div></div>`;
    document.body.appendChild(d);
    d.querySelector('[data-no]').onclick = () => d.remove();
    d.querySelector('[data-yes]').onclick = () => { d.remove(); onOk(); };
    d.onclick = (e) => { if (e.target === d) d.remove(); };
  }
  /* ----- 健身训练 ----- */
  function woRenderStrength(r) {
    const boxes = TL.blocks.map((b, bi) => {
      const sets = b.sets.map((s, si) => {
        const rid = 'r' + bi + '_' + si;
        const st = ringState(rid);
        const total = (parseInt(s.m, 10) || 0) * 60 + (parseInt(s.s, 10) || 0);
        const mk = String(s.m) + '|' + String(s.s);
        if (st.mk !== mk) { st.mk = mk; st.total = total; st.done = 0; st.run = false; st.t0 = null; }
        return `<div class="wo-row"><span class="wo-tag">${LZ('第' + (si + 1) + '组', 'Set ' + (si + 1))}</span>
          <input class="wo-in" data-bk="${bi}" data-set="${si}" data-f="kg" inputmode="decimal" placeholder="kg" value="${esc(s.kg)}">
          <input class="wo-in" data-bk="${bi}" data-set="${si}" data-f="reps" inputmode="numeric" placeholder="${LZ('次', 'reps')}" value="${esc(s.reps)}">
          <input class="wo-in sm" data-bk="${bi}" data-set="${si}" data-f="m" inputmode="numeric" placeholder="${LZ('分', 'm')}" value="${esc(s.m)}">
          <input class="wo-in sm" data-bk="${bi}" data-set="${si}" data-f="s" inputmode="numeric" placeholder="${LZ('秒', 's')}" value="${esc(s.s)}">
          ${ringHTML(rid)}
          ${b.sets.length > 1 ? `<button class="wo-x" data-woact="delset" data-bk="${bi}" data-set="${si}">×</button>` : ''}</div>`;
      }).join('');
      return `<div class="wo-box">
        <div class="wo-row" style="margin-top:0">
          <input class="wo-in nm" data-bk="${bi}" data-f="name" maxlength="16" placeholder="${LZ('动作名称，如 深蹲', 'Exercise, e.g. Squat')}" value="${esc(b.name)}">
          <button class="wo-txt" data-woact="delbox" data-bk="${bi}">${LZ('删除', 'Delete')}</button></div>
        ${sets}
        <div style="text-align:right;margin-top:8px"><button class="wo-mini" data-woact="addset" data-bk="${bi}">＋ ${LZ('新增一组', 'Add set')}</button></div></div>`;
    }).join('');
    r.innerHTML = woTop('')
      + woTimerRow('woClock', TL.acc)
      + `<div class="wo-act"><button class="wo-btn go" data-woact="addbox">＋ ${LZ('新增动作', 'Add exercise')}</button>
         <button class="wo-btn fin" data-woact="finish">${LZ('完成训练', 'Finish')}</button></div>`
      + `<p class="wo-hint">${LZ('kg · 次数 · 组间休息（分/秒）都要填，点圆圈开始倒计时', 'Fill kg, reps and rest time (min/sec). Tap the circle to count down.')}</p>`
      + boxes;
    woBind(r);
    r.querySelectorAll('[data-f]').forEach((el) => {
      el.oninput = () => {
        const bi = +el.dataset.bk, f = el.dataset.f;
        if (f === 'name') { TL.blocks[bi].name = el.value; return; }
        const si = +el.dataset.set;
        TL.blocks[bi].sets[si][f] = el.value;
        if (f === 'm' || f === 's') {
          const rid = 'r' + bi + '_' + si, st = ringState(rid), s = TL.blocks[bi].sets[si];
          st.total = (parseInt(s.m, 10) || 0) * 60 + (parseInt(s.s, 10) || 0);
          st.done = 0; st.run = false; st.t0 = null;
          st.mk = String(s.m) + '|' + String(s.s);
          ringPaint(rid);
        }
      };
    });
    r.querySelectorAll('.ring').forEach((el) => {
      el.onclick = () => {
        const rid = el.dataset.rid, st = ringState(rid);
        if (st.total <= 0) return toast(LZ('先填组间休息时间', 'Set a rest time first'), '⏱️');
        if (st.run) { st.done += (Date.now() - st.t0) / 1000; st.run = false; st.t0 = null; ringPaint(rid); return; }
        stopOtherTimers(rid);                       /* 别的计时先停 */
        if (st.done >= st.total) st.done = 0;
        st.t0 = Date.now(); st.run = true;
        paintTimers();
      };
    });
  }
  /* ----- 有氧训练 ----- */
  function cardSecs(c) { return (c.acc || 0) + (c.run ? (Date.now() - c.t0) / 1000 : 0); }
  function cardPaint(ci) {
    const el = $(`[data-cdclk="${ci}"]`), c = TL.cards[ci];
    if (el && c) el.textContent = fmtSec(cardSecs(c));
  }
  function woRenderCardio(r) {
    const blocks = TL.cards.map((c, ci) => `<div class="wo-box">
      <div class="wo-row" style="margin-top:0">
        <input class="wo-in nm" data-cd="${ci}" data-f="title" maxlength="16" placeholder="${LZ('训练名称，如 跑步', 'Name, e.g. Run')}" value="${esc(c.title || '')}">
        <button class="wo-txt" data-woact="delcard" data-ci="${ci}">${LZ('删除', 'Delete')}</button></div>
      <div class="wo-timer" style="margin:10px 0 0"><div class="wo-clock sm" data-cdclk="${ci}">${fmtSec(cardSecs(c))}</div>
        <button class="wo-btn go" data-woact="ctoggle" data-ci="${ci}">${c.run ? LZ('暂停', 'Pause') : LZ('开始', 'Start')}</button>
        <button class="wo-btn gh" data-woact="creset" data-ci="${ci}">${LZ('重置', 'Reset')}</button></div></div>`).join('');
    r.innerHTML = woTop('')
      + `<div class="wo-act"><button class="wo-btn go" data-woact="addcard">＋ ${LZ('新增训练', 'Add cardio')}</button>
         <button class="wo-btn fin" data-woact="cfinish">${LZ('完成训练', 'Finish')}</button></div>`
      + `<p class="wo-hint">${LZ('每个训练单独计时，完成后一起保存，记录里算作几个动作', 'Each block times itself; saved together as separate items.')}</p>`
      + blocks;
    woBind(r);
    r.querySelectorAll('[data-cd][data-f]').forEach((el) => { el.oninput = () => { TL.cards[+el.dataset.cd].title = el.value; }; });
  }
  /* ----- HIIT ----- */
  function hStepSecs(st) { return (parseInt(st.m, 10) || 0) * 60 + (parseInt(st.s, 10) || 0); }
  function hPlan() { return TL.h.steps.reduce((t, st) => t + hStepSecs(st), 0); }
  function hRemain() {
    const h = TL.h, st = h.steps[h.idx];
    const total = st ? hStepSecs(st) : 0;
    return Math.max(0, total - (h.done + (h.run ? (Date.now() - h.t0) / 1000 : 0)));
  }
  function hElapsed() {
    const h = TL.h;
    let t = 0;
    for (let i = 0; i < h.idx && i < h.steps.length; i++) t += hStepSecs(h.steps[i]);
    if (h.idx < h.steps.length) t += Math.max(0, hStepSecs(h.steps[h.idx]) - hRemain());
    return t;
  }
  function hiitPaint() {
    const h = TL.h, n = h.steps.length, i = Math.min(h.idx + 1, n), st = h.steps[h.idx];
    const finished = h.idx >= n;
    const set = (sel, txt) => { const el = $(sel); if (el) el.textContent = txt; };
    set('#hiitRound', LZ('第 ' + i + ' / ' + n + ' 轮', 'Round ' + i + ' / ' + n));
    set('#hiitState', finished ? LZ('训练完成', 'Done!') : ((st && String(st.n).trim()) || LZ('全力冲刺', 'ALL OUT')));
    set('#hiitBig', finished ? '00:00' : fmtSec(hRemain()));
    set('#hiitPlan', fmtSec(hPlan()));
    set('#hiitElapsed', fmtSec(hElapsed()));
    const b = $('[data-woact="htoggle"]');
    if (b) b.textContent = h.run ? LZ('暂停', 'Pause') : (h.idx > 0 || h.done > 0 ? LZ('继续', 'Resume') : LZ('开始', 'Start'));
  }
  function woRenderHiit(r) {
    const h = TL.h, n = h.steps.length, i = Math.min(h.idx + 1, n), st = h.steps[h.idx];
    const finished = h.idx >= n;
    const rows = h.steps.map((x, k) => `<div class="wo-row" style="margin-top:8px">
      <input class="wo-in nm" data-hs="${k}" data-f="n" maxlength="12" placeholder="${LZ('动作名称（不填默认全力冲刺）', 'Name (default ALL OUT)')}" value="${esc(x.n)}">
      <input class="wo-in sm" data-hs="${k}" data-f="m" inputmode="numeric" placeholder="${LZ('分', 'm')}" value="${esc(x.m)}">
      <input class="wo-in sm" data-hs="${k}" data-f="s" inputmode="numeric" placeholder="${LZ('秒', 's')}" value="${esc(x.s)}">
      ${n > 1 ? `<button class="wo-x" data-woact="delstep" data-i="${k}">×</button>` : ''}</div>`).join('');
    r.innerHTML = woTop(`<button class="wo-add" data-woact="addstep">＋ ${LZ('添加动作', 'Add')}</button>`)
      + `<div class="hiit-top"><div class="hiit-round" id="hiitRound">${LZ('第 ' + i + ' / ' + n + ' 轮', 'Round ' + i + ' / ' + n)}</div>
        <div class="hiit-state" id="hiitState">${finished ? LZ('训练完成', 'Done!') : ((st && String(st.n).trim()) || LZ('全力冲刺', 'ALL OUT'))}</div></div>
      <div class="hiit-big" id="hiitBig">${finished ? '00:00' : fmtSec(hRemain())}</div>
      <div class="hiit-total">${LZ('总时长', 'Total')} <b id="hiitPlan">${fmtSec(hPlan())}</b> · ${LZ('已进行', 'Elapsed')} <b id="hiitElapsed">${fmtSec(hElapsed())}</b></div>
      <div class="hiit-btns">
        <button class="wo-btn semi" data-woact="htoggle">${h.run ? LZ('暂停', 'Pause') : (h.idx > 0 || h.done > 0 ? LZ('继续', 'Resume') : LZ('开始', 'Start'))}</button>
        <button class="wo-btn fin" data-woact="hfinish">${LZ('完成训练', 'Finish')}</button>
      </div>
      <p class="wo-hint" style="margin-top:16px">${LZ('按顺序从上到下进行，每个动作的时长都能单独改', 'Steps run top to bottom; each step has its own duration.')}</p>
      <div class="wo-box">${rows}</div>`;
    woBind(r);
    r.querySelectorAll('[data-hs]').forEach((el) => {
      el.oninput = () => {
        const k = +el.dataset.hs, f = el.dataset.f;
        TL.h.steps[k][f] = el.value;
        if (f !== 'n' && k === TL.h.idx && (TL.h.run || TL.h.done)) { TL.h.run = false; TL.h.done = 0; TL.h.t0 = null; }
        hiitPaint();
      };
    });
  }
  /* ----- 运动记录（28 天） ----- */
  function woStamp(ts) {
    const d = new Date(ts || Date.now());
    return tlPad(d.getMonth() + 1) + '-' + tlPad(d.getDate()) + ' ' + tlPad(d.getHours()) + ':' + tlPad(d.getMinutes());
  }
  function woTypeName(t) { const d = LOG_TYPES[t] || ['📝', '训练', 'Workout']; return d[0] + ' ' + LZ(d[1], d[2]); }
  function woRecItems(rec) { return Array.isArray(rec.items) ? rec.items : []; }
  function woRecTime(rec) { return rec.secs > 0 ? fmtSec(rec.secs) : LZ('无', 'None'); }
  function woRecBrief(rec) {
    const n = woRecItems(rec).length;
    return (n ? n + LZ(' 个动作 · ', ' items · ') : '') + LZ('时长 ', 'Time ') + woRecTime(rec);
  }
  function woRenderHist(r) {
    const H = fitLog().hist.slice();
    const rows = H.length ? H.map((rec) => `<div class="hist-row" data-rec="${rec.id}">
        <div class="hist-main"><b>${woTypeName(rec.t)}</b><small>${esc(woRecBrief(rec))}</small></div>
        <span class="hist-date">${esc(woStamp(rec.ts))}</span>
        <button class="wo-txt" data-woact="delrec" data-id="${rec.id}">${LZ('删除', 'Delete')}</button></div>`).join('')
      : `<p class="wo-hint" style="margin-top:30px">${LZ('最近 28 天还没有记录', 'No records in the last 28 days.')}</p>`;
    r.innerHTML = `<div class="wo-top"><button class="wo-back" data-woact="back">←</button>
        <div class="wo-h1">${LZ('运动记录', 'History')}</div></div>
      <div style="font-size:11px;color:#8f88b8;padding:8px 14px 0">${LZ('最近 28 天', 'Last 28 days')}</div>`
      + rows;
    woBind(r);
    r.querySelectorAll('[data-rec]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('[data-woact]')) return;
        TL.detail = el.dataset.rec; TL.view = 'detail'; woRender();
      };
    });
  }
  function woRenderDetail(r) {
    const rec = fitLog().hist.find((x) => x.id === TL.detail);
    if (!rec) { TL.view = 'hist'; return woRenderHist(r); }
    const items = woRecItems(rec);
    const rows = items.length ? items.map((it, i) => `<div class="det-row">
        <div class="det-h"><b>${i + 1}. ${esc(it.name || LZ('未命名动作', 'Untitled'))}</b>
          <span>${it.secs > 0 ? fmtSec(it.secs) : ''}</span></div>
        ${Array.isArray(it.sets) ? it.sets.map((s, k) => `<div class="det-s">${LZ('第' + (k + 1) + '组', 'Set ' + (k + 1))} · ${esc(s.kg)}kg × ${esc(s.reps)} · ${LZ('组间', 'Rest')} ${tlPad(parseInt(s.m, 10) || 0)}:${tlPad(parseInt(s.s, 10) || 0)}</div>`).join('') : ''}
      </div>`).join('') : `<p class="wo-hint">${LZ('这条记录没有动作明细', 'No exercise details in this record')}</p>`;
    r.innerHTML = `<div class="wo-top"><button class="wo-back" data-woact="hlist">←</button>
        <div class="wo-h1">${LZ('训练详情', 'Workout Details')}</div></div>
      <div class="det-top"><div class="det-type">${woTypeName(rec.t)}</div>
        <div class="det-date">${esc(woStamp(rec.ts))}</div>
        <div class="det-time">${LZ('总时长', 'Total')} <b>${woRecTime(rec)}</b></div></div>
      <div class="det-list">${rows}</div>
      <div style="text-align:center;margin:26px 14px 44px"><button class="wo-txt" data-woact="delrec" data-id="${rec.id}" style="border:1px solid rgba(255,125,125,.45);border-radius:12px;padding:12px 28px;font-size:14px">${LZ('删除这条记录', 'Delete this record')}</button></div>`;
    woBind(r);
  }
  function woBind(r) {
    const back = r.querySelector('[data-woact="back"]'); if (back) back.onclick = woClose;
    r.querySelectorAll('[data-woact]').forEach((el) => {
      const a = el.dataset.woact;
      if (a === 'toggle') el.onclick = woToggle;
      if (a === 'reset') el.onclick = woReset;
      if (a === 'finish') el.onclick = woFinish;
      if (a === 'addbox') el.onclick = () => { TL.blocks.push({ name: '', sets: [{ kg: '', reps: '', m: '', s: '' }] }); woRender(); };
      if (a === 'delbox') el.onclick = () => {
        const bi = +el.dataset.bk, nm = String(TL.blocks[bi].name || '').trim();
        woConfirm(LZ('确定删除' + (nm ? '「' + nm + '」' : '这个动作') + '和它的全部组数？', 'Delete ' + (nm ? '"' + nm + '"' : 'this exercise') + ' and all its sets?'), () => {
          TL.blocks.splice(bi, 1);
          if (!TL.blocks.length) TL.blocks.push({ name: '', sets: [{ kg: '', reps: '', m: '', s: '' }] });
          TL.rings = {}; woRender();
        });
      };
      if (a === 'addset') el.onclick = () => {
        const b = TL.blocks[+el.dataset.bk];
        if (b.sets.length >= 20) return toast(LZ('最多 20 组', 'Max 20 sets'), '🔢');
        b.sets.push({ kg: '', reps: '', m: '', s: '' });
        woRender();
      };
      if (a === 'delset') el.onclick = () => {
        const bi = +el.dataset.bk, si = +el.dataset.set, b = TL.blocks[bi];
        b.sets.splice(si, 1);
        if (!b.sets.length) b.sets.push({ kg: '', reps: '', m: '', s: '' });
        TL.rings = {}; woRender();
      };
      if (a === 'addcard') el.onclick = () => { TL.cards.push({ title: '', acc: 0, t0: null, run: false }); woRender(); };
      if (a === 'delcard') el.onclick = () => {
        const ci = +el.dataset.ci, nm = String(TL.cards[ci].title || '').trim();
        woConfirm(LZ('确定删除' + (nm ? '「' + nm + '」' : '这个训练') + '？', 'Delete ' + (nm ? '"' + nm + '"' : 'this cardio') + '?'), () => {
          TL.cards.splice(ci, 1);
          if (!TL.cards.length) TL.cards.push({ title: '', acc: 0, t0: null, run: false });
          woRender();
        });
      };
      if (a === 'ctoggle') el.onclick = () => {
        const ci = +el.dataset.ci, c = TL.cards[ci];
        if (c.run) { c.acc = cardSecs(c); c.run = false; c.t0 = null; }
        else { stopOtherTimers('c' + ci); c.t0 = Date.now(); c.run = true; }
        paintTimers();
      };
      if (a === 'creset') el.onclick = () => {
        const ci = +el.dataset.ci, c = TL.cards[ci];
        c.acc = 0; c.run = false; c.t0 = null;
        paintTimers();
      };
      if (a === 'cfinish') el.onclick = woFinishCardio;
      if (a === 'addstep') el.onclick = () => { if (TL.h.steps.length >= 30) return toast(LZ('最多 30 个动作', 'Max 30 steps'), '🔢'); TL.h.steps.push({ n: '', m: '', s: '' }); woRender(); };
      if (a === 'delstep') el.onclick = () => {
        const i = +el.dataset.i, h = TL.h;
        if (h.steps.length <= 1) return;
        h.steps.splice(i, 1);
        if (h.idx >= h.steps.length) { h.idx = h.steps.length - 1; h.done = 0; h.run = false; h.t0 = null; }
        woRender();
      };
      if (a === 'htoggle') el.onclick = () => {
        const h = TL.h;
        if (h.idx >= h.steps.length) { h.idx = 0; h.done = 0; h.t0 = null; h.run = false; }
        if (h.run) { h.done += (Date.now() - h.t0) / 1000; h.run = false; h.t0 = null; }
        else {
          if (hPlan() <= 0) return toast(LZ('先给动作设置时间再开始', 'Set a step duration first'), '⏱️');
          h.t0 = Date.now(); h.run = true;
        }
        hiitPaint();
      };
      if (a === 'hfinish') el.onclick = () => {
        const h = TL.h, secs = Math.floor(hElapsed());
        if (h.idx >= h.steps.length) { woClose(); return; }
        if (secs <= 0) return toast(LZ('还没开始训练哦', "You haven't started training yet"), '⏸');
        if (hPlan() <= 0) return toast(LZ('先给动作设置时间', 'Set a duration first'), '⏱');
        saveRec({
          t: 'hiit', title: LZ('HIIT 间歇训练', 'HIIT'), secs,
          sum: Math.min(h.idx + 1, h.steps.length) + '/' + h.steps.length + LZ(' 轮 · ', ' rounds · ') + fmtSec(secs),
          items: h.steps.map((x) => ({ name: String(x.n).trim() || LZ('全力冲刺', 'ALL OUT'), secs: hStepSecs(x) })),
        });
        woClose(); toast(LZ('训练已保存', 'Workout saved'), '🔥');
      };
      if (a === 'hlist') el.onclick = () => { TL.view = 'hist'; woRender(); };
      if (a === 'delrec') el.onclick = (e) => {
        e.stopPropagation();
        const id = el.dataset.id;
        woConfirm(LZ('确定删除这条训练记录？删了就找不回来了', 'Delete this workout record? This cannot be undone.'), () => {
          const L = fitLog(); L.hist = L.hist.filter((x) => x.id !== id);
          pruneLog(); persist(); logCloudPush();
          if (TL.view === 'detail') TL.view = 'hist';
          woRender(); toast(LZ('已删除', 'Deleted'), '🗑');
        });
      };
    });
  }
  function woFinish() {
    const blocks = [], errs = [];
    for (let bi = 0; bi < TL.blocks.length; bi++) {
      const b = TL.blocks[bi], name = String(b.name || '').trim();
      const anyData = b.sets.some((s) => ['kg', 'reps', 'm', 's'].some((f) => String(s[f] == null ? '' : s[f]).trim() !== ''));
      if (!name && !anyData) continue;                        /* 整块空的，直接忽略 */
      if (!name) { errs.push(LZ('有一个动作还没填名称', 'An exercise has no name')); break; }
      const sets = [];
      let bad = null;
      for (let si = 0; si < b.sets.length; si++) {
        const s = b.sets[si];
        const v = { kg: String(s.kg).trim(), reps: String(s.reps).trim(), m: String(s.m).trim(), s: String(s.s).trim() };
        const missZh = [], missEn = [];
        if (!v.kg) { missZh.push('kg'); missEn.push('kg'); }
        if (!v.reps) { missZh.push('次数'); missEn.push('reps'); }
        if (!v.m) { missZh.push('组间分钟'); missEn.push('rest min'); }
        if (!v.s) { missZh.push('组间秒数'); missEn.push('rest sec'); }
        if (missZh.length) { bad = { si, missZh, missEn, all: missZh.length === 4 }; break; }
        sets.push(v);
      }
      if (bad) {
        const zh = bad.all
          ? '「' + name + '」第' + (bad.si + 1) + '组还是空的，填完整或者删掉这一组'
          : '「' + name + '」第' + (bad.si + 1) + '组还差：' + bad.missZh.join('、');
        const en = bad.all
          ? '"' + name + '" set ' + (bad.si + 1) + ' is empty — fill it or delete the set'
          : '"' + name + '" set ' + (bad.si + 1) + ' is missing: ' + bad.missEn.join(', ');
        errs.push(LZ(zh, en)); break;
      }
      blocks.push({ name, sets });
    }
    if (errs.length) return toast(errs[0], '📝');
    if (!blocks.length) return toast(LZ('还没有动作记录，请先填动作名称、kg、次数和组间时间，全部填完整才能记录', 'Add an exercise with name, kg, reps and rest time — all required'), '📝');
    const secs = Math.floor(woSecs());
    saveRec({
      t: 'strength', title: LZ('健身训练', 'Strength'), secs,
      sum: blocks.length + LZ(' 个动作 · ', ' exercises · ') + (secs > 0 ? fmtSec(secs) : LZ('总时长 无', 'no time')),
      items: blocks,
    });
    woClose(); toast(LZ('训练已保存', 'Workout saved'), '💪');
  }
  function woFinishCardio() {
    const items = [];
    for (const c of TL.cards) {
      const secs = Math.floor(cardSecs(c)), title = String(c.title || '').trim();
      if (!title && secs <= 0) continue;
      if (!title) return toast(LZ('有训练没填名称，填上或删掉它才能记录', 'A cardio block has no name — name it or delete it'), '📝');
      items.push({ name: title, secs });
    }
    if (!items.length) return toast(LZ('还没开始训练哦', "You haven't started training yet"), '⏸');
    const total = items.reduce((t, i) => t + i.secs, 0);
    saveRec({
      t: 'cardio', title: LZ('有氧训练', 'Cardio'), secs: total,
      sum: items.length + LZ(' 个动作 · ', ' items · ') + fmtSec(total), items,
    });
    woClose(); toast(LZ('训练已保存', 'Workout saved'), '🏃');
  }
  function woTick() {
    if (TL.view !== 'run') return;
    if (TL.kind === 'strength') {
      if (TL.run || TL.acc) woPaintClock();
      for (const rid in TL.rings) {
        const st = TL.rings[rid];
        if (!st) continue;
        if (st.run) {
          if (ringRemain(st) <= 0) { st.run = false; st.done = st.total; }
          ringPaint(rid);
        }
      }
    } else if (TL.kind === 'cardio') {
      TL.cards.forEach((c, ci) => { if (c.run || c.acc) cardPaint(ci); });
    } else if (TL.kind === 'hiit') {
      const h = TL.h;
      if (h.run && h.idx < h.steps.length && hRemain() <= 0) {
        h.done = 0; h.idx++;
        if (h.idx >= h.steps.length) { h.run = false; saveHiitAuto(); }
        hiitPaint();
      } else if (h.run) {
        hiitPaint();
      }
    }
  }
  function saveHiitAuto() {
    const h = TL.h, secs = Math.floor(hElapsed());
    if (secs <= 0) return;
    saveRec({
      t: 'hiit', title: LZ('HIIT 间歇训练', 'HIIT'), secs,
      sum: h.steps.length + '/' + h.steps.length + LZ(' 轮 · ', ' rounds · ') + fmtSec(secs),
      items: h.steps.map((x) => ({ name: String(x.n).trim() || LZ('全力冲刺', 'ALL OUT'), secs: hStepSecs(x) })),
    });
    toast(LZ('训练已保存', 'Workout saved'), '🔥');
  }

  /* ---------------- 佩奇 ---------------- */
  /* 小纸条：古诗词与句子（共 47 张） */
  const NOTES = [
    '顺其自然，随遇而安。——《庄子》',
    '本来无一物，何处惹尘埃。—— 惠能',
    '人生如逆旅，我亦是行人。—— 苏轼',
    '乱花渐欲迷人眼，浅草才能没马蹄。—— 白居易',
    '知足者常乐，终身不辱。—— 老子',
    '盛年不重来，一日难再晨。—— 陶渊明',
    '浆声灯影里的日子，过一天，少一天。—— 朱自清',
    '水满则溢，月盈则亏。——《淮南子》',
    '天下事有难易乎？为之，则难者亦易矣。—— 彭端淑',
    '临渊羡鱼，不如退而结网。——《汉书》',
    '志士惜日短，愁人知夜长。—— 傅玄',
    '海纳百川，有容乃大。—— 林则徐',
    '绳锯木断，水滴石穿。—— 罗大经',
    '锲而不舍，金石可镂。——《荀子·劝学》',
    '千里之行，始于足下。——《老子》',
    '业精于勤，荒于嬉。—— 韩愈',
    '己所不欲，勿施于人。—— 孔子',
    '世事一场大梦，人生几度秋凉。—— 苏轼',
    '莫道桑榆晚，为霞尚满天。—— 刘禹锡',
    '回首向来萧瑟处，归去，也无风雨也无晴。—— 苏轼',
    '竹杖芒鞋轻胜马，谁怕？一蓑烟雨任平生。—— 苏轼',
    '长风破浪会有时，直挂云帆济沧海。—— 李白',
    '天行健，君子以自强不息。——《周易》',
    '胜人者有力，自胜者强。—— 老子',
    '路漫漫其修远兮，吾将上下而求索。—— 屈原',
    '博观而约取，厚积而薄发。—— 苏轼',
    '一个人只拥有此生此世是不够的。——《爱你就像爱生命》',
    '岁月极美，在于它必然的流逝。——《温柔的夜》',
    '我们听过无数的道理，却仍旧过不好这一生。——《后会无期》',
    '世事离局，局内人迷里糊涂。——《围城》',
    '你如果认识从前的我，就会原谅我。——《倾城之恋》',
    '孤独从一开始就注定要跟随你一生。——《百年孤独》',
    '人是为了活着本身而活着的。——《活着》',
    '现在无法挽留，未来无法预期。——《解忧杂货店》',
    '越是深沉的痛苦，越是无声。——《平凡的世界》',
    '我爱这土地，眼里常含泪水。——《艾青诗选》',
    '习惯了黑暗，就不要恐惧光明。——《黑暗的左手》',
    '一个人可以被毁灭，但不能被打败。——《老人与海》',
    '逃避现实的人，才会沉溺于幻想。——《呼啸山庄》',
    '生存还是毁灭，这是一个问题。——《哈姆雷特》',
    '人是生而自由的，却无往不在枷锁中。——《社会契约论》',
    '知者不惑，仁者不忧，勇者不惧。——《论语》',
    '路遥知马力，日久见人心。——《元曲选》',
    '过去都是假的，回忆是一条没有归途的路。——《百年孤独》',
    '天生我材必有用，千金散尽还复来。—— 李白',
    '宝剑锋从磨砺出，梅花香自苦寒来。——《警世贤文》',
    '行路难，行路难，多歧路，今安在？—— 李白',
  ];
  /* 点头像时的回应（睡着时不回应） */
  const TAP_LINES = {
    peki: [['嘿嘿，被你戳到啦', '🐷'], ['我在呢我在呢', '🐷'], ['摸摸头～', '🥰'], ['今天也要好好加油鸭', '💪']],
    girl: [['诶？是在叫我吗', '👧'], ['我叫小美，你好呀', '👧'], ['佩奇的朋友就是我', '✨'], ['别戳啦，痒痒的', '😆']],
    mini: [['小小的我在这里', '✨'], ['我是小佩奇', '✨'], ['戳我干嘛呀', '😝'], ['嘿咻～', '🌟']],
  };
  const FEED_CD = 5 * 60 * 1000;
  const PK_DUR = 24 * 3600 * 1000;
  const TEASE_CD = 60 * 1000;
  const DOG_AT = 50;
  const JOY_MAX = 10 * 60 * 1000;
  const DAY = 86400000;
  const LIFE_FOODS = ['apple', 'cake', 'mushroom'];
  let pkClockTimer = null;
  let feedTimer = null;
  let dmPollTimer = null;

  /* 生命值：满值 100% = 72 小时（1% = 43.2 分钟）。
     苹果/蛋糕/蘑菇各最多贡献 24 小时（33%），随现实时间消耗；
     初始 1%：只在生命 ≤1% 时按 43.2 分钟倒计时（不喂就归零变十字架），
     生命高于 1% 时初始 1% 固定保留、不消耗 */
  const BASE_MS = 2592e3; /* 43.2 分钟 = 1% */
  function lifeLeft(st) {
    const now = Date.now();
    const food = LIFE_FOODS.reduce((sum, k) => sum + Math.max(0, Math.min(DAY, (st.life[k] || 0) - now)), 0);
    const foodPct = food / (DAY * 3) * 100;
    const base = foodPct >= 1 ? BASE_MS : Math.max(0, (st.graceUntil || 0) - now);
    return food + base;
  }
  function lifePct(st) {
    const left = lifeLeft(st);
    if (left <= 0) return 0;
    /* 只要还活着就至少显示 1%（初始 1% 会随 43.2 分钟倒计时，但显示不为 0） */
    return Math.max(1, Math.min(100, Math.floor(left / (DAY * 3) * 100)));
  }
  function effectPct(st, k) {
    const until = k === 'apple' ? st.ghostUntil : k === 'cake' ? st.bigUntil : st.girlUntil;
    return Math.round(Math.max(0, until - Date.now()) / PK_DUR * 100);
  }

  function clockText() {
    const t = S.clock && S.clock.target;
    if (!t) return '⏰ 小闹钟 · 点我设倒计时';
    const left = t - Date.now();
    if (left <= 0) return '⏰ 时间到啦！🎉';
    const d = Math.floor(left / 86400000), h = Math.floor((left % 86400000) / 3600000), m = Math.floor((left % 3600000) / 60000);
    return `⏰ 距离目标还剩 ${d}天${h}小时${m}分`;
  }

  /* 小闹钟：自绘日历 + 时分步进器，网页 / 安卓 App / iOS 三端完全一致。
     不用系统原生 datetime 选择器——各端弹的界面都不同，安卓 WebView 里还会闪退，
     原生选择器自带的「清除」键也一并去掉。 */
  function openClock() {
    if (!S.clock || typeof S.clock !== 'object') S.clock = { target: 0 };
    const base = S.clock.target > Date.now() ? new Date(S.clock.target) : new Date(Date.now() + 100 * 86400000);
    const pad = (n) => String(n).padStart(2, '0');
    const WK = ['日', '一', '二', '三', '四', '五', '六'];
    const pick = { y: base.getFullYear(), m: base.getMonth(), d: base.getDate(), h: base.getHours(), mi: base.getMinutes() };
    const view = { y: pick.y, m: pick.m };
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);

    const sumText = () => `${pick.y} 年 ${pick.m + 1} 月 ${pick.d} 日 周${WK[new Date(pick.y, pick.m, pick.d).getDay()]} · ${pad(pick.h)}:${pad(pick.mi)}`;

    const calHtml = () => {
      const days = new Date(view.y, view.m + 1, 0).getDate();
      const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7; /* 周一开头 */
      let cells = ['一', '二', '三', '四', '五', '六', '日'].map((w) => `<i class="cal-cell cal-w">${w}</i>`).join('');
      for (let i = 0; i < lead; i++) cells += '<i class="cal-cell empty"></i>';
      for (let d = 1; d <= days; d++) {
        const sel = view.y === pick.y && view.m === pick.m && d === pick.d;
        const past = new Date(view.y, view.m, d).getTime() < today0.getTime();
        cells += `<i class="cal-cell${sel ? ' sel' : ''}${past ? ' dis' : ''}" data-cd="${d}">${d}</i>`;
      }
      const canPrev = new Date(view.y, view.m, 1).getTime() > today0.getTime();
      return `<div class="cal-box ck-cal">
        <div class="cal-head">
          <button class="cal-nav" data-ckm="-1"${canPrev ? '' : ' disabled'}>‹</button>
          <b>${view.y} 年 ${view.m + 1} 月</b>
          <button class="cal-nav" data-ckm="1">›</button>
        </div>
        <div class="cal-grid">${cells}</div>
      </div>`;
    };

    sheet(`<h3>⏰ 小闹钟</h3>
      <p class="sheet-sub">定一个目标时间，页面顶部会一直显示倒计时</p>
      <div class="ck-sum" id="ckSum">${sumText()}</div>
      <div class="clock-presets">
        <button class="btn btn-ghost" data-p="7">7 天后</button>
        <button class="btn btn-ghost" data-p="30">30 天后</button>
        <button class="btn btn-ghost" data-p="100">100 天后</button>
      </div>
      <p class="ck-label">选日期</p>
      <div id="ckCal">${calHtml()}</div>
      <p class="ck-label">选时间</p>
      <div class="ck-time">
        <div class="ck-step"><button data-ck="h-1" aria-label="小时减">−</button><b id="ckH">${pad(pick.h)}</b><span class="ck-unit">时</span><button data-ck="h1" aria-label="小时加">＋</button></div>
        <div class="ck-step"><button data-ck="m-5" aria-label="分钟减">−</button><b id="ckM">${pad(pick.mi)}</b><span class="ck-unit">分</span><button data-ck="m5" aria-label="分钟加">＋</button></div>
      </div>
      <div class="sheet-actions">
        <button class="btn btn-ghost" id="clockNo">取消</button>
        <button class="btn btn-primary" id="clockSave">保存</button>
      </div>`);

    const bindCal = () => {
      $$('.ck-cal .cal-nav').forEach((b) => b.onclick = () => {
        const t = new Date(view.y, view.m + (+b.dataset.ckm), 1);
        view.y = t.getFullYear(); view.m = t.getMonth();
        $('#ckCal').innerHTML = calHtml();
        bindCal();
      });
      $$('.ck-cal .cal-cell[data-cd]').forEach((el) => el.onclick = () => {
        if (el.classList.contains('dis')) return;
        pick.y = view.y; pick.m = view.m; pick.d = +el.dataset.cd;
        $('#ckCal').innerHTML = calHtml();
        bindCal();
        $('#ckSum').textContent = sumText();
      });
    };
    bindCal();

    $$('.clock-presets .btn').forEach((b) => b.onclick = () => {
      const t = new Date(Date.now() + parseInt(b.dataset.p, 10) * 86400000);
      pick.y = t.getFullYear(); pick.m = t.getMonth(); pick.d = t.getDate();
      pick.h = t.getHours(); pick.mi = t.getMinutes();
      view.y = pick.y; view.m = pick.m;
      $('#ckCal').innerHTML = calHtml();
      bindCal();
      $('#ckSum').textContent = sumText();
      $('#ckH').textContent = pad(pick.h);
      $('#ckM').textContent = pad(pick.mi);
    });

    $$('.ck-step button').forEach((b) => b.onclick = () => {
      const k = b.dataset.ck;
      if (k === 'h-1') pick.h = (pick.h + 23) % 24;
      else if (k === 'h1') pick.h = (pick.h + 1) % 24;
      else if (k === 'm-5') pick.mi = (pick.mi + 55) % 60;
      else pick.mi = (pick.mi + 5) % 60;
      $('#ckH').textContent = pad(pick.h);
      $('#ckM').textContent = pad(pick.mi);
      $('#ckSum').textContent = sumText();
    });

    $('#clockSave').onclick = () => {
      const t = new Date(pick.y, pick.m, pick.d, pick.h, pick.mi).getTime();
      if (!t || t <= Date.now()) return toast('要定一个将来的时间哦', '⏰');
      S.clock.target = t;
      persist(); closeSheet();
      toast('小闹钟设好啦', '⏰');
      renderPeki();
    };
    $('#clockNo').onclick = closeSheet;
  }

  function spawnCat() {
    if (tab !== 'peki') return;
    const svg = document.querySelector('.peki-stage .scene-svg');
    if (!svg) return;
    const NS = 'http://www.w3.org/2000/svg';
    const outer = document.createElementNS(NS, 'g');
    outer.setAttribute('transform', 'translate(648 500) scale(1.45)');
    const inner = document.createElementNS(NS, 'g');
    inner.innerHTML = QuitArt.catSit();
    outer.appendChild(inner);
    svg.appendChild(outer);
    inner.classList.add('cat-drop');
    toast('🐱 喵呜…', '🐱');
    setTimeout(() => inner.classList.replace('cat-drop', 'cat-lick'), 2400);
    setTimeout(() => inner.classList.replace('cat-lick', 'cat-leave'), 6400);
    setTimeout(() => outer.remove(), 8300);
  }
  const STARVE = 3 * 24 * 3600 * 1000;

  function pkState() {
    if (!S.peki || typeof S.peki !== 'object') S.peki = {};
    const st = S.peki;
    if (typeof st.charm !== 'number') st.charm = 0;
    ['lastFeed', 'lastTease', 'ghostUntil', 'bigUntil', 'girlUntil', 'ptUntil'].forEach((k) => {
      if (typeof st[k] !== 'number') st[k] = 0;
    });
    if (typeof st.dead !== 'boolean') st.dead = false;
    if (typeof st.graceUntil !== 'number') st.graceUntil = 0;
    if (typeof st.teaseCount !== 'number') st.teaseCount = 0;
    if (typeof st.cheerTotal !== 'number') st.cheerTotal = 0;
    if (typeof st.joy !== 'number') st.joy = 0;
    /* 快乐值 = 剩余快乐额度（上限 10 分钟），用到期时间戳存，随时间实时减少 */
    if (typeof st.joyUntil !== 'number' || !(st.joyUntil > 0)) st.joyUntil = Date.now() + Math.max(0, Math.min(10, st.joy)) * 60000;
    if (!st.lastFeed) st.lastFeed = Date.now();
    if (!st.life || typeof st.life !== 'object') {
      /* 老存档迁移：原来 3 天不喂才离开，等于三种食物各留 1 天 */
      const base = st.lastFeed;
      st.life = { apple: base + DAY, cake: base + DAY, mushroom: base + DAY };
    }
    LIFE_FOODS.forEach((k) => { if (typeof st.life[k] !== 'number') st.life[k] = 0; });
    return st;
  }
  /* 剩余快乐毫秒数（0 ~ 10 分钟） */
  function joyLeft(st) {
    return Math.max(0, Math.min(JOY_MAX, (st.joyUntil || 0) - Date.now()));
  }
  function pkTick() {
    const st = pkState();
    const now = Date.now();
    /* 生命高于 1% 时持续为初始 1% 续期；跌破 1% 后用剩余宽限（43.2 分钟）倒计时 */
    const food = LIFE_FOODS.reduce((s, k) => s + Math.max(0, Math.min(DAY, (st.life[k] || 0) - now)), 0);
    if (!st.dead && food / (DAY * 3) * 100 >= 1) st.graceUntil = now + BASE_MS;
    if (!st.dead && lifeLeft(st) <= 0) {
      st.dead = true;
      st.charm = 0;
      st.joy = 0;
      st.joyUntil = 0;
      st.ghostUntil = st.bigUntil = st.girlUntil = 0;
      persist();
    }
    if (!st.dead) st.joy = joyLeft(st) / 60000;
    return st;
  }
  function fmtLeft(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    if (s >= 3600) return Math.floor(s / 3600) + '小时' + (Math.floor((s % 3600) / 60) ? Math.floor((s % 3600) / 60) + '分' : '');
    if (s >= 60) return Math.floor(s / 60) + '分' + (s % 60) + '秒';
    return s + '秒';
  }

  function openFeed() {
    const st = pkTick();
    if (st.dead) return toast('佩奇已经不在了…', '🪦');
    const now = Date.now();
    const cd = FEED_CD - (now - st.lastFeed);
    const items = [
      ['apple', '🍎', '苹果', st.ghostUntil > now],
      ['cake', '🍰', '蛋糕', st.bigUntil > now],
      ['mushroom', '🍄', '蘑菇', st.girlUntil > now],
    ];
    sheet(`<h3>🍽️ 喂佩奇吃点东西</h3>
      <p class="sheet-sub" id="feedCd">${cd > 0 ? `刚喂过啦，${Math.ceil(cd / 1000)} 秒后才能再喂` : '每 300 秒可以喂一次，效果持续 24 小时'}</p>
      <div class="food-list">${items.map(([k, ico, nm, on]) => {
        const pc = effectPct(st, k);
        return `<button class="food-row" data-food="${k}" ${cd > 0 ? 'disabled' : ''}>
        <span class="food-ico">${ico}</span>
        <span class="food-main">
          <b>${nm}${on ? '<em class="on">生效中 +1</em>' : ''}</b>
          <span class="food-meter"><span class="food-bar"><i data-bar="${k}" style="width:${pc}%"></i></span><em data-pct="${k}">${pc}%</em></span>
        </span>
      </button>`;
      }).join('')}</div>`);
    $$('.food-row').forEach((b) => { b.onclick = () => feedPeki(b.dataset.food); });
    clearInterval(feedTimer);
    feedTimer = setInterval(() => {
      const rows = $$('.food-row');
      if (!rows.length) return clearInterval(feedTimer);
      const nowSt = pkState();
      $$('[data-bar]').forEach((el) => { el.style.width = effectPct(nowSt, el.dataset.bar) + '%'; });
      $$('[data-pct]').forEach((el) => { el.textContent = effectPct(nowSt, el.dataset.pct) + '%'; });
      const cd = Math.max(0, FEED_CD - (Date.now() - nowSt.lastFeed));
      const cdEl = $('#feedCd');
      if (cdEl) cdEl.textContent = cd > 0 ? `刚喂过啦，${Math.ceil(cd / 1000)} 秒后才能再喂` : '每 300 秒可以喂一次，效果持续 24 小时';
      rows.forEach((b) => { if (cd > 0) b.setAttribute('disabled', ''); else b.removeAttribute('disabled'); });
    }, 1000);
  }

  function feedPeki(kind) {
    const st = pkTick();
    if (st.dead) return;
    const now = Date.now();
    const cd = FEED_CD - (now - st.lastFeed);
    if (cd > 0) { closeSheet(); return toast(`佩奇刚吃过，${Math.ceil(cd / 1000)} 秒后再喂`, '⏳'); }
    st.lastFeed = now;
    st.life[kind] = now + DAY;
    let msg = '', ico = '🍽️', gotCharm = false;
    if (kind === 'apple') {
      if (st.ghostUntil > now) { st.charm += 1; gotCharm = true; msg = '佩奇已经在泡澡啦，魅力 +1'; }
      else { st.ghostUntil = now + PK_DUR; msg = '佩奇跳进洗澡池里啦！'; }
      ico = '👻';
    } else if (kind === 'cake') {
      if (st.bigUntil > now) { st.charm += 1; gotCharm = true; msg = '脑袋已经很大了，魅力 +1'; }
      else { st.bigUntil = now + PK_DUR; msg = '佩奇的脑袋大了一圈！'; }
      ico = '🍰';
    } else {
      if (st.girlUntil > now) { st.charm += 1; gotCharm = true; msg = '女孩已经在啦，魅力 +1'; }
      else { st.girlUntil = now + PK_DUR; msg = '旁边出现了一个双马尾女孩！'; }
      ico = '🍄';
    }
    persist();
    closeSheet();
    toast(gotCharm ? `${msg} · 魅力 ${st.charm}` : msg, ico);
    renderPeki();
  }

  function teasePeki() {
    const st = pkTick();
    if (st.dead) return toast('佩奇已经不在了…', '🪦');
    if (joyLeft(st) <= 0) return toast('佩奇睡着啦，先陪它玩一下～', '😴');
    const now = Date.now();
    const left = TEASE_CD - (now - st.lastTease);
    if (left > 0) return toast(`佩奇喘口气，${Math.ceil(left / 1000)} 秒后再逗`, '⏳');
    st.lastTease = now;
    st.teaseCount = (st.teaseCount || 0) + 1;
    const catDue = st.teaseCount >= 10;
    if (catDue) st.teaseCount = 0;
    /* 逗一逗也能加分：每次 +1 分，一天最多 2 分 */
    if (!S.teaseToday || typeof S.teaseToday !== 'object' || S.teaseToday.d !== todayStr()) S.teaseToday = { d: todayStr(), n: 0 };
    let tp = 0;
    if (S.teaseToday.n < 2) { S.points += 1; S.teaseToday.n += 1; tp = 1; }
    persist();
    const el = $('.peki-kid');
    if (el) { el.classList.remove('dance'); void el.offsetWidth; el.classList.add('dance'); setTimeout(() => el.classList.remove('dance'), 5100); }
    toast(pick(['佩奇跳起了小舞～', '扭起来了！', '佩奇：快看我表演']) + (tp ? '  ⭐+1' : ''), '💃');
    if (catDue) setTimeout(spawnCat, 900);
    updatePekiBtns();
    const dt = $('#todayPts');
    if (dt) dt.textContent = todayPoints() + '/5';
    const cp = $('#curPts');
    if (cp) cp.textContent = S.points;
  }

  function playPeki() {
    const st = pkTick();
    if (st.dead) return toast('佩奇已经不在了…', '🪦');
    const now = Date.now();
    const left = joyLeft(st);
    const wasFull = left >= JOY_MAX - 1000;
    const wasAsleep = left <= 0;
    /* 玩耍 +1 分钟快乐，上限 10 分钟（已经归零就从现在重新算） */
    if (!wasFull) st.joyUntil = Math.min(now + JOY_MAX, Math.max(now, st.joyUntil) + 60000);
    st.joy = joyLeft(st) / 60000;
    persist();
    if (wasAsleep) {
      renderPeki();
      toast(pick(['唔…睡醒了！', '佩奇揉揉眼睛爬起来啦', '呀，你回来啦～']), '🌞');
      return;
    }
    if (wasFull) toast(pick(['我很快乐！！', '已经快乐到满格啦～', '嘿嘿，我超快乐！']), '🌈');
    else toast(pick(['佩奇开心地转圈圈', '嘿嘿，最喜欢和你玩啦', '再来一次！', '佩奇笑得眼睛都没了']), '🎈');
    const fill = $('#joyFill'), txt = $('#joyTxt');
    if (fill) fill.style.width = (st.joy * 10).toFixed(1) + '%';
    if (txt) txt.textContent = st.joy.toFixed(1) + '/10 分';
  }

  function updatePekiBtns() {
    const st = pkState();
    if (st.dead) return;
    const now = Date.now();
    const fb = $('#feedBtn'), tb = $('#teaseBtn');
    if (fb) {
      const d = FEED_CD - (now - st.lastFeed);
      fb.innerHTML = d > 0 ? '🍽️ 冷却 ' + Math.ceil(d / 1000) + 's' : '🍽️ 喂食';
    }
    if (tb) {
      const d = TEASE_CD - (now - st.lastTease);
      tb.innerHTML = d > 0 ? `💃 冷却 ${Math.ceil(d / 1000)}s` : '💃 逗一逗';
    }
  }

  function pekiRules() {
    sheet(`<h3>📖 佩奇规则说明</h3>
      <div class="rule-list">
        <p><b>🍽️ 喂食</b>每 300 秒可以喂一次，每次选苹果、蛋糕或蘑菇其中的一样。</p>
        <p><b>🍎 苹果</b>佩奇跳进一个大洗澡池里泡澡（有泡泡和小黄鸭），持续 24 小时。</p>
        <p><b>🍰 蛋糕</b>佩奇脑袋变大 30%，持续 24 小时。</p>
        <p><b>🍄 蘑菇</b>佩奇旁边出现一个漂亮的双马尾女孩，持续 24 小时。</p>
        <p><b>＋1 魅力</b>状态已经在生效时，再喂同一样东西，魅力值 +1。</p>
        <p><b>💃 逗一逗</b>每 1 分钟可以逗一次，佩奇会跳舞 5 秒。</p>
        <p><b>📝 小纸条</b>：戒烟、戒酒、运动每打卡一次 +1 积分，一天最多 3 积分；逗一逗佩奇每次 +1 积分，一天最多 2 积分。20 积分抽一张小纸条，随机抽，佩奇写给你的话都在这儿。</p>
        <p><b>⏰ 小闹钟</b>点顶部的「小闹钟」可以定一个目标时间，之后会一直显示距离目标还剩多少天多少小时多少分。</p>
        <p><b>✨ 小佩奇</b>魅力 10 / 50 / 200 会出现 1 / 2 / 3 个小佩奇，发色依次是黄、白、红，最多 3 个。</p>
        <p><b>🪦 会离开</b>现实时间 3 天没有喂佩奇，佩奇就会离开，魅力值清零。之后可以重新养一只。</p>
      </div>
      <button class="btn btn-primary btn-lg" style="margin-top:14px" onclick="document.querySelector('.sheet-mask').remove()">看完了</button>`);
  }

  function revivePeki() {
    /* 直接重新开始，不再二次确认 */
    const keep = S.peki && typeof S.peki.cheerTotal === 'number' ? S.peki.cheerTotal : 0;
    const t0 = Date.now();
    S.peki = { charm: 0, lastFeed: t0, lastTease: 0, ghostUntil: 0, bigUntil: 0, girlUntil: 0, ptUntil: 0, dead: false, cheerTotal: keep, teaseCount: 0, joy: 0, joyUntil: 0, graceUntil: t0 + BASE_MS, life: { apple: 0, cake: 0, mushroom: 0 } };
    persist();
    toast('新佩奇来啦，43 分钟内记得喂它', '🐣');
    renderPeki();
  }

  /* 已抽到的纸条索引（去重，按抽到的先后排；重复抽到只保留一条） */
  function noteUniq() {
    const seen = [];
    (S.notes || []).forEach((i) => {
      if (NOTES[i] !== undefined && !seen.includes(i)) seen.push(i);
    });
    return seen;
  }

  /* 已抽到的小纸条：单独一页展示 */
  function noteAllSheet() {
    const seen = noteUniq();
    sheet(`<h3>📝 已抽到的小纸条</h3>
      <p class="sheet-sub">共 ${seen.length} 张${seen.length ? ' · 点一条看全文' : ''}</p>
      ${seen.length
        ? `<div class="note-list note-list-all">${seen.map((i, j) => `<button class="note-item" data-note="${i}" data-idx="${j + 1}"><span class="note-idx">${j + 1}</span><span class="note-txt">${esc(NOTES[i])}</span></button>`).join('')}</div>`
        : '<p class="muted tiny" style="text-align:center;padding:26px 0">还没有抽过小纸条，攒够 20 积分来抽一张吧</p>'}
      <button class="btn btn-ghost btn-lg" id="noteAllClose" style="margin-top:14px">收起</button>`);
    $('#noteAllClose').onclick = closeSheet;
    $$('.note-item[data-note]').forEach((b) => {
      b.onclick = () => {
        const i = +b.dataset.note, idx = +b.dataset.idx;
        sheet(`<h3>📝 第 ${idx} 张纸条</h3>
          <div class="note-big" style="margin-top:10px">${esc(NOTES[i])}</div>
          <div class="sheet-actions">
            <button class="btn btn-ghost" id="noteBack">返回列表</button>
            <button class="btn btn-primary" id="noteDone">收好了</button>
          </div>`);
        $('#noteBack').onclick = noteAllSheet;
        $('#noteDone').onclick = closeSheet;
      };
    });
  }

  /* VIP：围绕角色一圈的小星星（一闪一闪） */
  function vipStars(scale, seed, n) {
    const r = 92 * (scale / 1.75);
    let out = '<g class="vip-stars">';
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 / n) * i + seed;
      const rr = r * (0.86 + 0.26 * ((i * 37) % 11) / 10);
      const x = Math.cos(a) * rr * 1.12;
      const y = Math.sin(a) * rr * 0.9 - 4;
      const s = (0.7 + 0.5 * (((i * 53) % 7) / 6)).toFixed(2);
      out += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${s})"><path class="vip-star" style="animation-delay:-${(i * 0.31).toFixed(2)}s" d="M0 -7 L1.7 -1.7 L7 0 L1.7 1.7 L0 7 L-1.7 1.7 L-7 0 L-1.7 -1.7 Z" fill="#ffe9a8"/></g>`;
    }
    return out + '</g>';
  }

  function renderPeki() {
    const got = noteUniq().length;
    const todayN = todayPoints();
    const st = pkTick();
    const now = Date.now();
    if (!S.clock || typeof S.clock !== 'object') S.clock = { target: 0 };
    const dead = st.dead;
    const bathing = !dead && st.ghostUntil > now;
    const big = !dead && st.bigUntil > now;
    const girlOn = !dead && st.girlUntil > now;
    const dogOn = !dead && (st.cheerTotal || 0) >= DOG_AT;
    const charm = dead ? 0 : st.charm;
    /* 小佩奇：魅力 10 / 50 / 200 各出现一个，发色依次黄、白、红 */
    const MINI_AT = [10, 50, 200];
    const MINI_HAIR = ['#e8b93e', '#f3effa', '#d95a4e'];
    const minis = charm >= MINI_AT[2] ? 3 : charm >= MINI_AT[1] ? 2 : charm >= MINI_AT[0] ? 1 : 0;
    const ps = big ? 2.275 : 1.75;
    const gs = ps * 1.06;
    const lifeP = dead ? 0 : lifePct(st);
    const joyV = dead ? 0 : joyLeft(st) / 60000;
    const sleepy = !dead && joyV <= 0;

    const bgSvg = `<svg class="scene-svg" viewBox="0 0 800 588" preserveAspectRatio="xMidYMax slice" xmlns="http://www.w3.org/2000/svg">
          <defs><radialGradient id="pkG" cx=".5" cy=".35" r=".7"><stop offset="0" stop-color="#3a3158"/><stop offset="1" stop-color="#241f38"/></radialGradient></defs>
          <rect width="800" height="588" fill="url(#pkG)"/>
          ${[[260, 110], [520, 130], [380, 80], [460, 210], [320, 220], [600, 200]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="2.2" fill="#ffe9a8" class="spk" style="animation-delay:${i * .5}s"/>`).join('')}
        </svg>`;

    let actors = '';
    if (dead) {
      actors = QuitArt.grave();
    } else {
      const vip = vipOn();
      const tub = bathing ? QuitArt.bath(girlOn ? 412 : 400, girlOn ? (big ? 210 : 198) : (big ? 164 : 150)) : null;
      const px = girlOn ? 328 : 400;
      if (tub) actors += tub.back;
      if (girlOn) {
        /* 女孩先画：马尾垂在佩奇脸后面，不会挡住佩奇 */
        actors += `<g transform="translate(508 300)"><g class="peki-float" style="animation-delay:-1.4s">
          <g class="pk-tap" data-who="girl">${QuitArt.girlHead(gs, sleepy)}</g>
        </g>${vip ? vipStars(gs, 0.7, 10) : ''}</g>`;
      }
      actors += `<g transform="translate(${px} 300)"><g class="peki-float">
          <g class="kid-anim peki-kid pk-tap" data-who="peki">${QuitArt.pekiHead(ps, sleepy)}</g>
        </g>${vip ? vipStars(ps, 0.15, 12) : ''}</g>`;
      if (sleepy) {
        const zf = ps / 1.75;
        actors += `<g transform="translate(${(px - 88 * zf).toFixed(0)} ${(300 - 92 * zf).toFixed(0)})">
          <text class="zzz" x="0" y="0" font-family="Helvetica, Arial, sans-serif" font-size="${(20 * zf).toFixed(1)}" font-weight="700" fill="#cfc6f0">Z</text>
          <text class="zzz" style="animation-delay:1.1s" x="${(20 * zf).toFixed(0)}" y="${(-18 * zf).toFixed(0)}" font-family="Helvetica, Arial, sans-serif" font-size="${(15 * zf).toFixed(1)}" font-weight="700" fill="#cfc6f0">z</text>
          <text class="zzz" style="animation-delay:2.2s" x="${(36 * zf).toFixed(0)}" y="${(-34 * zf).toFixed(0)}" font-family="Helvetica, Arial, sans-serif" font-size="${(11 * zf).toFixed(1)}" font-weight="700" fill="#cfc6f0">z</text>
        </g>`;
        if (girlOn) {
          const gf = gs / 1.75;
          actors += `<g transform="translate(${(508 + 40 * gf).toFixed(0)} ${(300 - 88 * gf).toFixed(0)})">
            <text class="zzz" style="animation-delay:.6s" x="0" y="0" font-family="Helvetica, Arial, sans-serif" font-size="${(17 * gf).toFixed(1)}" font-weight="700" fill="#f0c6d6">Z</text>
            <text class="zzz" style="animation-delay:1.8s" x="${(18 * gf).toFixed(0)}" y="${(-16 * gf).toFixed(0)}" font-family="Helvetica, Arial, sans-serif" font-size="${(12 * gf).toFixed(1)}" font-weight="700" fill="#f0c6d6">z</text>
          </g>`;
        }
      }
      if (tub) actors += tub.front;
      const miniPos = [[150, 198], [670, 166], [126, 392]];
      for (let i = 0; i < minis; i++) {
        actors += `<g transform="translate(${miniPos[i][0]} ${miniPos[i][1]})"><g class="peki-float" style="animation-delay:-${(i * 1.1).toFixed(1)}s"><g class="pk-tap mini-tap" data-who="mini" data-i="${i}">${QuitArt.pekiHead(0.82, sleepy, MINI_HAIR[i])}</g></g></g>`;
      }
      /* VIP：小白狗在小黄狗左边，同一排；小黄狗没出现时小白狗也一直在 */
      if (vip) actors += `<g class="dog-actor dog-white" transform="translate(146 498) scale(1.2)"><g>${QuitArt.dog('#f8f5ec', '#c8bfae')}</g></g>`;
      if (dogOn) actors += `<g class="dog-actor" transform="translate(236 498) scale(1.5)"><g>${QuitArt.dog()}</g></g>`;
    }

    $('#main').innerHTML = `
      <div class="stage peki-stage${sleepy ? ' sleepy' : ''}">
        ${bgSvg.replace('</svg>', actors + '</svg>')}
        <div class="goal-banner" id="clockBanner">${clockText()}</div>
        <div class="charm-chip">✨ ${charm}</div>
        <div class="stat-bars">
          <div class="sbar">
            <div class="sbar-top"><span>❤️ 生命</span><b id="lifeTxt">${lifeP}%</b></div>
            <div class="sbar-track"><i id="lifeFill" class="life" style="width:${lifeP}%"></i></div>
          </div>
          <div class="sbar">
            <div class="sbar-top"><span>😄 快乐</span><b id="joyTxt">${joyV.toFixed(1)}/10 分</b></div>
            <div class="sbar-track"><i id="joyFill" class="joy" style="width:${(joyV * 10).toFixed(1)}%"></i></div>
          </div>
        </div>
      </div>
      ${dead
        ? `<div class="dock single"><button class="act primary" id="revivePk">🔄 重新开始</button></div>`
        : `<div class="dock">
            <button class="act" id="feedBtn">🍽️ 喂食</button>
            <button class="act" id="teaseBtn">💃 逗一逗</button>
            <button class="act" id="playBtn">${sleepy ? '🎈 叫醒佩奇' : '🎈 玩耍'}</button>
            <button class="act primary" id="cheerPeki">💖 鼓励佩奇</button>
          </div>`}
      <div class="dock dock-garden"><button class="act garden-act" id="gardenBtn">🌷 神秘花园</button></div>
      <div class="card">
        <h3>🤫 跟佩奇说悄悄话（${S.msgs.length}/5）</h3>
        <div class="form">
          <input id="msgInput" maxlength="60" placeholder="只说给佩奇一个人听…">
          <button class="btn btn-primary" id="msgSend">悄悄告诉佩奇</button>
        </div>
        <div id="msgList">${S.msgs.length ? '' : '<p class="muted tiny" style="text-align:center">还没有悄悄话</p>'}</div>
      </div>
      <div class="card">
        <h3>⭐ 我的积分 · 抽小纸条${vipOn() ? '<span class="vip-tag">VIP</span>' : ''}</h3>
        ${statsRow([['当前积分', `<span id="curPts">${S.points}</span>`], ['今日已得', `<span id="todayPts">${todayN}/5</span>`]])}
        <button class="btn btn-primary btn-lg" id="drawBox" ${(!vipFreeLeft() && S.points < 20) ? 'disabled' : ''} style="margin-top:14px">${vipFreeLeft() ? '🎫 会员免费抽一张' : '抽一张小纸条（⭐20）'}</button>
        <button class="btn btn-ghost btn-lg" id="noteAll" style="margin-top:10px">📝 已抽到的小纸条（${got} 张）</button>
      </div>
      <button class="btn btn-ghost btn-lg rules-btn" id="pekiRules">📖 佩奇规则说明</button>
    `;
    $('#gardenBtn').onclick = openGarden;
    if (dead) {
      $('#revivePk').onclick = revivePeki;
    } else {
      $('#feedBtn').onclick = openFeed;
      $('#teaseBtn').onclick = teasePeki;
      $('#playBtn').onclick = playPeki;
      $('#cheerPeki').onclick = () => {
        heartsBurst($('.peki-stage'));
        anim($('.peki-stage .kid-anim'), 'jump');
        st.cheerTotal = (st.cheerTotal || 0) + 1;
        if (st.cheerTotal === DOG_AT) {
          persist();
          setTimeout(() => { toast('🐶 汪！汪！', '🐶'); if (tab === 'peki') renderPeki(); }, 1300);
          return;
        }
        persist();
        toast(pick(['谢谢你呀，我今天超有干劲！', '收到爱心，满分回血！', '嘿嘿，被鼓励到了～', '有你在，我什么都不怕']), '💖');
      };
      updatePekiBtns();
    }
    const dg = $('.dog-actor');
    if (dg) {
      dg.style.cursor = 'pointer';
      dg.addEventListener('click', () => {
        toast(pick(['汪汪！', '汪！', '汪汪汪！']), '🐶');
        const inner = dg.querySelector('g');
        if (inner) { inner.classList.remove('dog-wiggle'); inner.getBBox(); inner.classList.add('dog-wiggle'); setTimeout(() => inner.classList.remove('dog-wiggle'), 600); }
      });
    }
    $('#clockBanner').onclick = openClock;
    $('#pekiRules').onclick = pekiRules;
    /* 点头像回应：佩奇 / 女孩 / 小佩奇都能点，睡着时安安静静不回应 */
    $$('.peki-stage .pk-tap').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (sleepy) return;
        const who = el.dataset.who;
        const [txt, ico] = pick(TAP_LINES[who] || TAP_LINES.peki);
        toast(txt, ico);
        if (who === 'peki') anim($('.peki-kid'), 'nod');
        if (who === 'mini') { el.classList.remove('mini-bop'); void el.getBBox().width; el.classList.add('mini-bop'); }
      });
    });
    /* 已抽到的小纸条：点按钮进单独一页查看 */
    const noteAllBtn = $('#noteAll');
    if (noteAllBtn) noteAllBtn.onclick = noteAllSheet;
    clearInterval(pkClockTimer);
    let pkSec = 0;
    pkClockTimer = setInterval(() => {
      const el = $('#clockBanner');
      if (!el) return clearInterval(pkClockTimer);
      pkSec++;
      if (pkSec % 15 === 0) el.textContent = clockText();
      if (tab !== 'peki') return;
      const nowSt = pkTick();
      if (nowSt.dead) return renderPeki();
      if (pkSec % 15 === 0) {
        const lp = lifePct(nowSt);
        const lf = $('#lifeFill'), lt = $('#lifeTxt');
        if (lf) lf.style.width = lp + '%';
        if (lt) lt.textContent = lp + '%';
      }
      /* 快乐值每秒都在减少：实时刷新数字和进度条 */
      const jl = joyLeft(nowSt), jv = jl / 60000;
      const jf = $('#joyFill'), jt = $('#joyTxt');
      if (jf) jf.style.width = (jv * 10).toFixed(1) + '%';
      if (jt) jt.textContent = jv.toFixed(1) + '/10 分';
      const stageEl = $('.peki-stage');
      if (stageEl && (jl <= 0) !== stageEl.classList.contains('sleepy')) {
        renderPeki();
        if (jl <= 0) toast('佩奇等你等到睡着了…', '😴');
      }
    }, 1000);
    $('#drawBox').onclick = () => {
      const free = vipFreeLeft();
      if (!free && S.points < 20) return toast('积分不够，先去打卡攒 20 分', '⭐');
      /* 全池随机抽，可能抽到重复的；重复的纸条只记一次 */
      const got2 = Math.floor(Math.random() * NOTES.length);
      const dup = (S.notes || []).includes(got2);
      if (free) S.vipFree = { d: todayStr(), used: true };
      else S.points -= 20;
      if (!dup) S.notes.push(got2);
      persist();
      sheet(`<h3>📝 佩奇写给你的</h3>
        <div class="note-big">${NOTES[got2]}</div>
        <p class="muted tiny" style="text-align:center">${dup ? '这张你之前抽到过啦，只记一次 · ' : ''}已抽 ${noteUniq().length} 张 · ${free ? '会员今日免费次数已用' : '剩余积分 ⭐' + S.points}</p>
        <button class="btn btn-primary btn-lg" onclick="document.querySelector('.sheet-mask').remove()">收好了</button>`);
      render();
    };
    $('#msgSend').onclick = () => {
      const v = $('#msgInput').value.trim();
      if (!v) return toast('想说点什么呀', '🤫');
      if (S.msgs.length >= 5) return toast('悄悄话最多记 5 句，先删掉一句才能再记', '🤫');
      S.msgs.unshift({ txt: v, ts: Date.now() });
      persist();
      toast('佩奇记在心里了', '🐷');
      renderPeki();
    };
    const d = new Date(), hr = d.getHours();
    const greet = hr < 6 ? '这么晚还不睡？' : hr < 11 ? '早上好，今天也要加油！' : hr < 14 ? '中午好，饭后走一走～' : hr < 19 ? '下午好，来抽张纸条吗？' : '晚上好，今天打卡了吗？';
    const list = $('#msgList');
    if (S.msgs.length) {
      list.innerHTML = S.msgs.map((m, i) => `<div class="msg-item"><div><p>${esc(m.txt)}</p>
        <small class="muted tiny">${new Date(m.ts).getMonth() + 1}月${new Date(m.ts).getDate()}日 · 佩奇：${greet}</small></div>
        <button class="msg-del" data-i="${i}">删</button></div>`).join('');
      $$('#msgList .msg-del').forEach((b) => b.addEventListener('click', () => {
        S.msgs.splice(parseInt(b.dataset.i, 10), 1);
        persist(); renderPeki();
      }));
    }
  }

  /* ---------------- 佩奇的神秘花园（公共动态 · 文字+最多两张图 · 点赞评论 · 7 天过期） ---------------- */
  const GARDEN_TTL = 7 * DAY;
  let gardenTimer = null;

  /* 原生相机（安卓 App 壳）的图片接收器：花园 / 私聊谁在最上层谁注册，
     原生层拍好 / 选好的图片 dataURL 会送到 window.__onNativePic，再转给当前层 */
  let picSink = null;
  window.__onNativePic = (d) => { if (picSink) picSink(d); };

  /* 调原生相机选择：把当前界面语言传过去，弹窗只显示一种文字 */
  function camPick() {
    if (!(window.NativeCam && window.NativeCam.pick)) return;
    let l = 'zh';
    try { if (window.KKI18N && window.KKI18N.lang) l = window.KKI18N.lang(); } catch (e) {}
    try { window.NativeCam.pick(l); } catch (e) { window.NativeCam.pick(); }
  }

  function uiIsEn() {
    try { return !!(window.KKI18N && window.KKI18N.lang && window.KKI18N.lang() === 'en'); } catch (e) { return false; }
  }

  /* 网页 / iOS：自建选择层，文案跟随界面语言（不再中英混排）；
     拍照用 capture 直达相机，相册走系统选择器 —— 三个版本观感一致 */
  function webPick(cb) {
    if (document.getElementById('pickMask')) return;
    const en = uiIsEn();
    const m = document.createElement('div');
    m.className = 'pick-mask';
    m.id = 'pickMask';
    m.innerHTML = `
      <div class="pick-sheet">
        <div class="pick-title">${en ? 'Add photo' : '添加图片'}</div>
        <button class="pick-item" data-mode="cam"><span>📷</span>${en ? 'Take photo' : '拍照'}</button>
        <button class="pick-item" data-mode="lib"><span>🖼</span>${en ? 'Photo library' : '从相册选择'}</button>
        <button class="pick-cancel">${en ? 'Cancel' : '取消'}</button>
      </div>`;
    document.body.appendChild(m);
    const close = () => m.remove();
    m.addEventListener('click', (e) => { if (e.target === m) close(); });
    m.querySelector('.pick-cancel').onclick = close;
    m.querySelectorAll('.pick-item').forEach((b) => {
      b.onclick = () => { const mode = b.dataset.mode; close(); openFileInput(mode, cb); };
    });
  }

  function openFileInput(mode, cb) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.className = 'file-off';
    if (mode === 'cam') inp.setAttribute('capture', 'environment');
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      setTimeout(() => inp.remove(), 800);
      if (f) cb(f);
    };
    document.body.appendChild(inp);
    inp.click();
  }

  /* 图片压缩成 jpeg dataURL（最长边 720，压到 200KB 以内） */
  function gardenCompress(file, cb) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const MAX = 720;
        const sc = Math.min(1, MAX / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * sc)), h = Math.max(1, Math.round(img.height * sc));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        let q = 0.72, out = cv.toDataURL('image/jpeg', q);
        while (out.length > 200000 && q > 0.4) { q -= 0.12; out = cv.toDataURL('image/jpeg', q); }
        URL.revokeObjectURL(url);
        cb(out.length <= 220000 ? out : null);
      } catch (err) { URL.revokeObjectURL(url); cb(null); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); cb(null); };
    img.src = url;
  }

  function gardenLeftDays(ts) {
    return Math.max(1, Math.round((ts + GARDEN_TTL - Date.now()) / DAY));
  }

  function openGarden() {
    if (window.__CN_STORE) return;  /* CN 区关闭社交 */
    if ($('#gardenOv')) return;
    const c = cloudId();
    const pending = [];                 /* 待发布的图片，最多 2 张 */
    const expanded = new Set();         /* 已展开的长文本（动态/评论通用） */
    const cmtOpen = new Set();          /* 正在输入评论的动态 */
    const cmtAll = new Set();           /* 已展开全部评论的动态 */
    const ov = document.createElement('div');
    ov.className = 'chat-ov';
    ov.id = 'gardenOv';
    /* App 内走原生相机接口，网页 / iOS 走系统文件选择 */
    const hasNativeCam = !!(window.NativeCam && window.NativeCam.pick);
    ov.innerHTML = `
      <div class="chat-top">
        <button class="chat-back" id="gardenBack">←</button>
        <div class="chat-title">🌷 佩奇的神秘花园</div>
      </div>
      <div class="garden-tip">发一条动态，7 天后自动消失，所有人进花园都看得到</div>
      <div class="chat-body garden-body" id="gardenBody"><p class="muted tiny" style="text-align:center;margin-top:30px">正在走进花园…</p></div>
      <div class="garden-pend hidden" id="gardenPend"></div>
      <div class="chat-input">
        <button class="garden-pic" id="gardenPic" title="添加照片">📷</button>
        <input id="gardenText" maxlength="200" placeholder="和大家分享你的坚持…" autocomplete="off">
        <button id="gardenSend">发布</button>
      </div>`;
    document.body.appendChild(ov);
    const body = $('#gardenBody');

    /* 长文本折叠（>90 字折叠，点击显示全文） */
    const foldHtml = (t, key) => {
      if (t.length <= 90) return esc(t);
      const open = expanded.has(key);
      return `<span class="gd-txt${open ? ' open' : ''}">${esc(t)}</span><button class="gd-fold" data-fk="${key}">${open ? '收起' : '显示全文'}</button>`;
    };

    const draw = (posts, cmts, keepTop) => {
      /* 花园是「最新的在最上面」：首次进入停在顶部看最新；
         15 秒自动刷新时保持当前位置，别把正在看的人拽走 */
      const prevTop = keepTop ? body.scrollTop : 0;
      if (!posts.length) { body.innerHTML = '<p class="muted tiny" style="text-align:center;margin-top:30px">还没有动态，第一条由你来发～</p>'; return; }
      const byPost = {};
      (cmts || []).forEach((cm) => { (byPost[cm.post_id] = byPost[cm.post_id] || []).push(cm); });
      body.innerHTML = posts.map((m) => {
        const mine = m.uid === c.uid;
        const who = mine ? { nickname: S.nickname || '我', avatar: S.avatar || '🐣', gender: S.gender, vip: vipOn() } : m;
        const ts = new Date(m.created_at).getTime();
        const imgs = [m.img, m.img2].filter(Boolean);
        const imgHtml = imgs.length
          ? `<div class="gd-imgs">${imgs.map((x) => `<img class="gd-img" src="${x}" alt="" loading="lazy">`).join('')}</div>` : '';
        const textHtml = m.body
          ? `<div class="gd-text">${foldHtml(m.body, 'p' + m.id)}</div>` : '';
        const liked = (m.likers || []).includes(c.uid);
        /* 评论按回复时间正序（先发的在上面），最多显示 3 条 */
        const list = (byPost[m.id] || []).slice().sort((x, y) => new Date(x.created_at) - new Date(y.created_at));
        const showAll = cmtAll.has(m.id);
        const shown = showAll ? list : list.slice(0, 3);
        const cmtHtml = shown.map((cm) => {
          const cmine = cm.uid === c.uid;
          const cwho = cmine ? { nickname: S.nickname || '我', avatar: S.avatar || '🐣', gender: S.gender, vip: vipOn() } : cm;
          return `<div class="gd-cmt${cmine ? ' mine' : ''}">
            ${tapAva('cmt-ava', cwho, cmine)}
            <div class="cmt-col">
              <div class="cmt-who">${nameHtml(cwho)}${genderMark(cwho.gender)}</div>
              <div class="cmt-bub">${foldHtml(cm.body, 'c' + cm.id)}</div>
            </div>
            ${cmine ? `<button class="gd-del" data-cdel="${cm.id}">删</button>` : ''}
          </div>`;
        }).join('');
        const more = !showAll && list.length > 3
          ? `<button class="gd-more" data-more="${m.id}">查看更多评论（${list.length - 3}）</button>` : '';
        const cmtRow = cmtOpen.has(m.id)
          ? `<div class="gd-cmtrow" data-crow="${m.id}">
              <input maxlength="100" placeholder="说点什么…" autocomplete="off">
              <button data-csend="${m.id}">发送</button>
            </div>` : '';
        return `<div class="gd-item${mine ? ' mine' : ''}">
          ${tapAva('chat-ava', who, mine)}
          <div class="msg-col">
            <div class="chat-who ${mine ? 'r' : ''}">${nameHtml(who)}${genderMark(who.gender)}<span class="gd-left">🌷 ${gardenLeftDays(ts)} 天后消失</span></div>
            <div class="gd-post">
              <div class="gd-core">${textHtml}${imgHtml}
                <div class="gd-actions">
                  <button class="gd-like${liked ? ' on' : ''}" data-like="${m.id}">👍${m.likes ? ' ' + m.likes : ''}</button>
                  <button class="gd-cmtbtn" data-cbtn="${m.id}">💬${list.length ? ' ' + list.length : ''}</button>
                  ${mine ? `<button class="gd-del" data-id="${m.id}">删</button>`
                         : `<button class="gd-rep" data-rep="${m.id}" data-uid="${esc(who.uid || '')}" data-nick="${esc(who.nickname || '玩家')}">举报</button>`}
                </div>
              </div>
              <div class="gd-cmts">${cmtHtml}${more}${cmtRow}</div>
            </div>
          </div>
        </div>`;
      }).join('');
      body.scrollTop = prevTop;   /* 顶部 = 最新；刷新时保持原位 */
      markFriendAvas();           /* 已是好友的头像：隐藏 ＋ 角标 */

      /* 折叠/展开长文本 */
      $$('.gd-fold').forEach((bt) => {
        bt.onclick = () => {
          const k = bt.dataset.fk;
          expanded.has(k) ? expanded.delete(k) : expanded.add(k);
          const sp = bt.previousElementSibling;
          if (sp) { sp.classList.toggle('open', expanded.has(k)); bt.textContent = expanded.has(k) ? '收起' : '显示全文'; }
        };
      });
      /* 图片点开变大图 */
      $$('.gd-img').forEach((im) => { im.onclick = () => im.classList.toggle('big'); });
      /* 点赞动态 */
      $$('.gd-like').forEach((bt) => {
        bt.onclick = async () => {
          bt.disabled = true;
          try {
            const r = await sbRpc('pk_garden_like', { p_uid: c.uid, p_token: c.token, p_kind: 'post', p_id: parseInt(bt.dataset.like, 10) });
            if (r && r.ok) load(); else toast('没点上，再试一次', '⚠️');
          } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
        };
      });
      /* 评论输入展开/收起 */
      $$('.gd-cmtbtn').forEach((bt) => {
        bt.onclick = () => {
          const id = parseInt(bt.dataset.cbtn, 10);
          cmtOpen.has(id) ? cmtOpen.delete(id) : cmtOpen.add(id);
          draw(posts, cmts);
          const row = document.querySelector(`.gd-cmtrow[data-crow="${id}"] input`);
          if (row) setTimeout(() => row.focus(), 50);
        };
      });
      /* 发送评论 */
      $$('.gd-cmtrow [data-csend]').forEach((bt) => {
        bt.onclick = async () => {
          const row = bt.closest('.gd-cmtrow');
          const inp = row.querySelector('input');
          const t = inp.value.trim();
          if (!t) return toast('评论不能为空', '💬');
          if (!passGuard(t)) return;
          bt.disabled = true;
          try {
            const r = await sbRpc('pk_garden_cmt_send', { p_uid: c.uid, p_token: c.token, p_post_id: parseInt(bt.dataset.csend, 10), p_text: t });
            if (r && r.ok) { toast('评论已发出', '💬'); cmtAll.add(parseInt(bt.dataset.csend, 10)); load(); }
            else if (r && r.err === 'too_fast') toast('发得太快啦，休息一下再发', '⏳');
            else toast('没发出去，再试一次', '⚠️');
          } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
        };
      });
      /* 查看更多评论 */
      $$('.gd-more').forEach((bt) => {
        bt.onclick = () => { cmtAll.add(parseInt(bt.dataset.more, 10)); draw(posts, cmts); };
      });
      /* 举报别人的动态 */
      $$('.gd-rep').forEach((bt) => {
        bt.onclick = () => {
          const item = bt.closest('.gd-item');
          const core = item ? item.querySelector('.gd-core') : null;
          reportSheet(
            { uid: bt.dataset.uid, nickname: bt.dataset.nick },
            'post', bt.dataset.rep,
            core ? core.textContent.trim() : ''
          );
        };
      });
      /* 删自己的动态 */
      $$('.gd-del[data-id]').forEach((bt) => {
        bt.onclick = async () => {
          bt.disabled = true;
          try {
            const r = await sbRpc('pk_garden_delete', { p_uid: c.uid, p_token: c.token, p_id: parseInt(bt.dataset.id, 10) });
            if (r && r.ok) { toast('已从花园删除', '🌷'); load(); }
            else toast('没删掉，再试一次', '⚠️');
          } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
        };
      });
      /* 删自己的评论 */
      $$('.gd-del[data-cdel]').forEach((bt) => {
        bt.onclick = async () => {
          bt.disabled = true;
          try {
            const r = await sbRpc('pk_garden_cmt_delete', { p_uid: c.uid, p_token: c.token, p_id: parseInt(bt.dataset.cdel, 10) });
            if (r && r.ok) { toast('评论已删除', '💬'); load(); }
            else toast('没删掉，再试一次', '⚠️');
          } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
        };
      });
    };

    const load = async (mode) => {
      try {
        const [arr, cm] = await Promise.all([sbRpc('pk_garden_fetch', {}), sbRpc('pk_garden_cmts_fetch', {})]);
        draw(arr || [], cm || [], mode === 'keep');
      } catch (err) {
        body.innerHTML = '<p class="muted tiny" style="text-align:center;margin-top:30px">花园加载失败，稍后再试</p>';
      }
    };
    load();                                      /* 首次进入：顶部看最新动态 */
    refreshFriends();                            /* 拉好友名单：已是好友的头像不显示 ＋ */
    if (gardenTimer) clearInterval(gardenTimer);
    gardenTimer = setInterval(() => load('keep'), 15000);   /* 自动刷新：保持当前位置 */

    const setPend = () => {
      const pd = $('#gardenPend');
      if (!pd) return;
      pd.classList.toggle('hidden', !pending.length);
      pd.innerHTML = pending.map((x, i) => `<img src="${x}" alt=""><button data-pd="${i}" title="移除图片">✕</button>`).join('');
      $$('#gardenPend [data-pd]').forEach((bt) => { bt.onclick = () => { pending.splice(parseInt(bt.dataset.pd, 10), 1); setPend(); }; });
      $('#gardenPic').classList.toggle('has', pending.length >= 2);
    };
    const addFile = (f) => {
      if (!f) return;
      if (!/^image\//.test(f.type)) return toast('只能发图片哦', '📷');
      if (pending.length >= 2) return toast('一次最多发两张图片', '📷');
      gardenCompress(f, (d) => {
        if (!d) return toast('图片太大，换一张小点的', '⚠️');
        pending.push(d);
        setPend();
        toast('图片已选好，点发布', '📷');
      });
    };
    /* 📷 直接调起系统相机 / 媒体选择工具，不再出现二级按钮 */
    if (hasNativeCam) {
      const gardenSink = (d) => {
        if (!d) return toast('没取到图片，再试一次', '📷');
        if (pending.length >= 2) return toast('一次最多发两张图片', '📷');
        pending.push(d);
        setPend();
        toast('图片已选好，点发布', '📷');
      };
      picSink = gardenSink;
      $('#gardenPic').onclick = () => camPick();
    } else {
      $('#gardenPic').onclick = () => webPick((f) => addFile(f));
    }

    const post = async () => {
      const el = $('#gardenText');
      const t = el.value.trim();
      if (!t && !pending.length) return toast('写点什么，或加张图片', '🌷');
      if (t && !passGuard(t)) return;
      const btn = $('#gardenSend');
      btn.disabled = true;
      try {
        const r = await sbRpc('pk_garden_post', { p_uid: c.uid, p_token: c.token, p_text: t, p_img: pending[0] || '', p_img2: pending[1] || '' });
        if (r && r.ok) {
          el.value = '';
          pending.length = 0;
          setPend();
          toast('动态已发到花园', '🌷');
          load();
        } else if (r && r.err === 'img_too_big') { toast('图片太大，换一张小点的', '⚠️'); }
        else if (r && r.err === 'too_fast') { toast('发得太快啦，休息一下再发', '⏳'); }
        else { toast('没发出去，再试一次', '⚠️'); }
      } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
      btn.disabled = false;
    };
    $('#gardenSend').onclick = post;
    $('#gardenText').addEventListener('keydown', (e) => { if (e.key === 'Enter') post(); });

    $('#gardenBack').onclick = () => {
      if (gardenTimer) { clearInterval(gardenTimer); gardenTimer = null; }
      picSink = null;
      ov.remove();
    };
  }

  /* ---------------- 分享 ---------------- */
  const gameUrl = () => location.href.split('#')[0];
  function copyText(t) {
    return new Promise((resolve) => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(t).then(() => resolve(true)).catch(() => resolve(fallbackCopy(t)));
      } else resolve(fallbackCopy(t));
    });
  }
  function fallbackCopy(t) {
    const ta = document.createElement('textarea');
    ta.value = t; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0, t.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  /* 分享链接：复制网页链接或安装包链接 */
  function shareSheet() {
    sheet(`<h3>🔗 分享链接</h3>
      <p class="sheet-sub">选一个复制，粘贴给朋友就行</p>
      <div class="sheet-actions col">
        <button class="btn btn-primary btn-lg" id="shWeb">📋 复制网页链接</button>
        <button class="btn btn-ghost btn-lg" id="shCancel">取消</button>
      </div>
      <p class="muted tiny" style="text-align:center;margin-top:10px">粘贴给好友，点开就能玩</p>`);
    $('#shWeb').onclick = async () => {
      const ok = await copyText(gameUrl());
      closeSheet();
      toast(ok ? '网页链接已复制' : '复制失败，请手动复制', ok ? '🔗' : '⚠️');
    };
    $('#shCancel').onclick = closeSheet;
  }

  /* ---------------- 联系我们（邮箱，替代微信客服） ---------------- */
  const CONTACT_MAIL = 'Zhangpeizhe333@gmail.com';
  function contactSheet() {
    sheet(`<h3>✉️ 联系我们</h3>
      <p class="sheet-sub">有建议、想合作、遇到问题，都可以发邮件给我</p>
      <div class="wx-card">
        <span class="wx-card-ico">✉️</span>
        <div><small>邮箱</small><b>${CONTACT_MAIL}</b></div>
      </div>
      <div class="sheet-actions col">
        <button class="btn btn-primary btn-lg" id="ctCopy">📋 复制邮箱</button>
        <button class="btn btn-ghost btn-lg" id="ctOk">知道啦</button>
      </div>`);
    $('#ctCopy').onclick = async () => {
      const ok = await copyText(CONTACT_MAIL);
      toast(ok ? '邮箱已复制' : '复制失败，请手动输入', ok ? '📋' : '⚠️');
    };
    $('#ctOk').onclick = closeSheet;
  }

  /* ---------------- iOS 内购（StoreKit 2） ---------------- */
  const IAP_SKUS = {
    vip_month: { days: 30, plan: '30 天' },
    vip_year: { days: 365, plan: '1 年' },
    vip_forever: { days: 36500, plan: '永久' },
  };
  function iapApply(sku, txId) {
    const p = IAP_SKUS[sku];
    if (!p) return;
    const base = Math.max(Date.now(), (S.vip && S.vip.until) || 0);
    S.vip = { until: base + p.days * DAY, code: 'iap_' + (txId || sku), plan: p.plan };
    S.vipFree = { d: '', used: false };
    persist();
    render();
    toast(`开通成功，${p.plan}会员已生效`, '🎉');
    setTimeout(vipSheet, 500);
  }
  function iapBuy(sku) {
    if (!window.KKIAP || !window.KKIAP.available()) return toast('请在 App Store 版本中购买', 'ℹ️');
    window.KKIAP.buy(sku);
  }
  function iapRestore() {
    if (!window.KKIAP || !window.KKIAP.available()) return toast('请在 App Store 版本中恢复购买', 'ℹ️');
    window.KKIAP.restore();
  }
  /* 原生层回调：{type:'bought'|'restored'|'cancel'|'empty'|'error', sku, tx, msg} */
  window.__iapResult = function (r) {
    if (!r) return;
    if (r.type === 'bought' || r.type === 'restored') iapApply(r.sku, r.tx);
    else if (r.type === 'cancel') toast('已取消购买', 'ℹ️');
    else if (r.type === 'empty') toast('没有可恢复的购买记录', 'ℹ️');
    else if (r.type === 'error') toast(r.msg || '购买没成功，稍后再试', '⚠️');
  };
  /* App Store 本地化价格回填（每个地区的 App Store 自动显示当地货币） */
  window.__iapPrices = function (map) {
    if (!map) return;
    $$('#vipBuy .vip-buy').forEach((b) => {
      const p = map[b.dataset.sku];
      if (!p) return;
      const en = uiIsEn();
      const unit = b.dataset.sku === 'vip_forever'
        ? (en ? 'forever' : '永久')
        : '/' + (b.dataset.sku === 'vip_month' ? (en ? 'mo' : '月') : (en ? 'yr' : '年'));
      b.innerHTML = '<b>' + esc(p) + '</b><small>' + unit + '</small>';
    });
  };
  if (window.KKIAP && window.KKIAP.available() && window.KKIAP.prices) window.KKIAP.prices();

  /* ---------------- 会员 · 仅 App Store 内购 ---------------- */
  function vipInputSheet() {
    sheet(`<h3>🎫 陪伴会员</h3>
      <p class="sheet-sub">${LZ('选择方案，通过 App Store 安全购买', 'Choose a plan and buy securely in the App Store')}</p>
      <div class="vip-price" id="vipBuy">
        <button class="vip-buy" data-sku="vip_month"><b>¥8</b><small>/ 月</small></button>
        <button class="vip-buy" data-sku="vip_year"><b>¥88</b><small>/ 年</small></button>
        <button class="vip-buy" data-sku="vip_forever"><b>¥188</b><small>/ 永久</small></button>
      </div>
      <div class="vip-perk">
        <div><span>📝</span><b>${LZ('每天免费抽 1 张小纸条', '1 free note every day')}</b></div>
        <div><span>📅</span><b>${LZ('可自行设置打卡开始时间', 'Set your own start date')}</b></div>
        <div><span>🖊️</span><b>${LZ('忘了打卡？随时补签', 'Missed a day? Make it up anytime')}</b></div>
        <div><span>🗣️</span><b>${LZ('社区里尊贵红名，字体更亮眼', 'VIP name color in the community')}</b></div>
      </div>
      <div class="sheet-actions col" style="margin-top:12px">
        <button class="btn btn-ghost btn-lg" id="vipRestore2">${LZ('恢复购买', 'Restore purchases')}</button>
        <button class="btn btn-ghost btn-lg" id="vipCancel">${LZ('先看看', 'Just looking')}</button>
      </div>
      <p class="muted tiny" style="text-align:center;margin-top:10px">${LZ('在 App Store 内购买，安全便捷', 'Purchase securely inside the App Store')}</p>`);
    $('#vipBuy .vip-buy').forEach((b) => { b.onclick = () => iapBuy(b.dataset.sku); });
    $('#vipRestore2').onclick = iapRestore;
    $('#vipCancel').onclick = closeSheet;
  }

  function vipOn() { return !!(S.vip && S.vip.until > Date.now()); }
  function vipLeftDays() { return vipOn() ? Math.ceil((S.vip.until - Date.now()) / DAY) : 0; }
  /* 会员每天第一次抽纸条免费 */
  function vipFreeLeft() {
    if (!vipOn()) return 0;
    return (S.vipFree && S.vipFree.d === todayStr() && S.vipFree.used) ? 0 : 1;
  }

  function vipSheet() {
    if (vipOn()) {
      const d = new Date(S.vip.until);
      const leftTxt = S.vip.plan === '长期' ? '长期有效' : '还剩 ' + vipLeftDays() + ' 天';
      sheet(`<h3>🎫 陪伴会员</h3>
        <div class="vip-card">
          <span class="vip-badge">VIP</span>
          <div><b>${esc(S.vip.plan || '会员')} · 生效中</b>
          <small>有效期至 ${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${leftTxt}</small></div>
        </div>
        <p class="muted tiny" style="text-align:center;margin:10px 0 0">在 App Store 内购买，安全便捷</p>
        <div class="vip-perk">
          <div><span>📝</span><b>每天免费抽 1 张小纸条</b></div>
          <div><span>📅</span><b>可自行设置打卡开始时间</b></div>
          <div><span>🖊️</span><b>忘了打卡？随时补签</b></div>
          <div><span>🗣️</span><b>社区里尊贵红名，字体更亮眼</b></div>
        </div>
        <div class="sheet-actions col" style="margin-top:14px">
          <button class="btn btn-ghost btn-lg" id="vipStart">📅 设置打卡开始时间</button>
          <button class="btn btn-ghost btn-lg" id="vipMakeup">🖊️ 补签打卡</button>
          <button class="btn btn-ghost btn-lg" id="vipRestore">恢复购买</button>
          <button class="btn btn-primary btn-lg" id="vipOk">知道啦</button>
        </div>`);
      $('#vipOk').onclick = closeSheet;
      $('#vipRestore').onclick = iapRestore;
      $('#vipStart').onclick = vipStartSheet;
      $('#vipMakeup').onclick = vipMakeupSheet;
      return;
    }
    vipInputSheet(false);
  }


  /* ---------------- 自绘日历 ---------------- */
  const CAL_W = ['日', '一', '二', '三', '四', '五', '六'];

  /* 会员：自行设置打卡开始时间（日历单选） */
  let startCal = null;
  function vipStartSheet() {
    if (!vipOn()) return toast('这是会员功能，先去开通会员吧', '🎫');
    /* 只要建过项目（cfg 存在）就能设开始时间，哪怕还没打过卡 */
    const rows = [['smoke', '🚬 戒烟', S.smoke], ['alcohol', '🍺 戒酒', S.alcohol], ['fit', '🏃 运动', S.fit]]
      .filter(([, , m]) => m && m.cfg);
    if (!rows.length) return toast('还没有开始的项目，先填一下资料再来设开始时间', '📅');
    const m0 = S[rows[0][0]];
    const d0 = m0.cfg.started ? new Date(m0.cfg.started) : new Date();
    startCal = { mod: rows[0][0], y: d0.getFullYear(), mo: d0.getMonth(), sel: new Set() };
    renderStartCal();
  }
  function renderStartCal() {
    const rows = [['smoke', '🚬 戒烟'], ['alcohol', '🍺 戒酒'], ['fit', '🏃 运动']].filter(([k]) => S[k] && S[k].cfg);
    const st = startCal;
    const m = S[st.mod];
    const d = m.cfg.started ? new Date(m.cfg.started) : null;
    const cur = d ? `${d.getFullYear()}-${tlPad(d.getMonth() + 1)}-${tlPad(d.getDate())}` : '';
    sheet(`<h3>📅 打卡开始时间</h3>
      <p class="sheet-sub">选哪天，就从哪天开始算天数（网页、手机版式一致）</p>
      <div class="cal-tabs">${rows.map(([k, nm]) => `<button class="cal-tab ${k === st.mod ? 'on' : ''}" data-ct="${k}">${nm}</button>`).join('')}</div>
      ${calHtml(st.mod, st, false, 'start')}
      <p class="cal-hint">${cur ? `当前开始：${cur} · 可以往前改` : '还没开始计时 · 选一天就从那天开始算'}</p>
      <div class="sheet-actions col" style="margin-top:10px">
        <button class="btn btn-primary btn-lg" id="stSave">保存</button>
        <button class="btn btn-ghost btn-lg" id="stCancel">取消</button>
      </div>`);
    $$('.cal-tab').forEach((b) => {
      b.onclick = () => {
        startCal.mod = b.dataset.ct;
        startCal.sel.clear();
        const mb = S[startCal.mod];
        const db = mb.cfg.started ? new Date(mb.cfg.started) : new Date();
        startCal.y = db.getFullYear();
        startCal.mo = db.getMonth();
        renderStartCal();
      };
    });
    bindCal(st, renderStartCal, false, 'start');
    $('#stCancel').onclick = closeSheet;
    $('#stSave').onclick = () => {
      if (!st.sel.size) return toast('先在日历上选一天', '📅');
      const ds = [...st.sel][0];
      const t = new Date(ds + 'T00:00:00').getTime();
      const m = S[st.mod];
      if (t > Date.now()) return toast('不能选以后的日子', '📅');
      m.cfg.started = t;
      /* 开始日期变了，之前补签里早于新开始日的记录退回去 */
      const mk = (S.makeup && S.makeup[st.mod]) || [];
      const back = mk.filter((x) => new Date(x + 'T00:00:00').getTime() < t);
      if (back.length) {
        S.makeup[st.mod] = mk.filter((x) => !back.includes(x));
        m.total = Math.max(0, (m.total || 0) - back.length);
      }
      persist(); closeSheet(); render();
      toast(`${st.mod === 'smoke' ? '戒烟' : st.mod === 'alcohol' ? '戒酒' : '运动'}开始时间已改为 ${ds.slice(5).replace('-', ' 月 ')} 日`, '📅');
    };
  }

  /* 会员：补签打卡（日历多选未打卡的日期） */
  let mkCal = null;
  function vipMakeupSheet() {
    if (!vipOn()) return toast('这是会员功能，先去开通会员吧', '🎫');
    if (!S.makeup || typeof S.makeup !== 'object') S.makeup = { smoke: [], alcohol: [], fit: [] };
    const rows = [['smoke', '🚬 戒烟', S.smoke], ['alcohol', '🍺 戒酒', S.alcohol], ['fit', '🏃 运动', S.fit]]
      .filter(([, , m]) => m && m.cfg && m.cfg.started);
    if (!rows.length) return toast('还没有开始的项目，先打卡一次再来补签', '🖊️');
    const now = new Date();
    mkCal = { mod: rows[0][0], y: now.getFullYear(), mo: now.getMonth(), sel: new Set() };
    renderMakeupCal();
  }
  function renderMakeupCal() {
    const rows = [['smoke', '🚬 戒烟'], ['alcohol', '🍺 戒酒'], ['fit', '🏃 运动']].filter(([k]) => S[k] && S[k].cfg && S[k].cfg.started);
    const st = mkCal;
    const made = (S.makeup[st.mod] || []).length;
    sheet(`<h3>🖊️ 补签打卡</h3>
      <p class="sheet-sub">白格 = 没打卡的日子，点它选中（可多选），保存后每天打卡次数 +1</p>
      <div class="cal-tabs">${rows.map(([k, nm]) => `<button class="cal-tab ${k === st.mod ? 'on' : ''}" data-ct="${k}">${nm}</button>`).join('')}</div>
      ${calHtml(st.mod, st, true)}
      <p class="cal-hint">✅ = 已打卡 · 已补 ${made} 天${st.sel.size ? ` · 本次已选 ${st.sel.size} 天` : ''}</p>
      <div class="sheet-actions col" style="margin-top:10px">
        <button class="btn btn-primary btn-lg" id="mkSave">${st.sel.size ? `补上这 ${st.sel.size} 天` : '保存'}</button>
        <button class="btn btn-ghost btn-lg" id="mkCancel">取消</button>
      </div>`);
    $$('.cal-tab').forEach((b) => { b.onclick = () => { mkCal.mod = b.dataset.ct; mkCal.sel.clear(); renderMakeupCal(); }; });
    bindCal(st, renderMakeupCal, true);
    $('#mkCancel').onclick = closeSheet;
    $('#mkSave').onclick = () => {
      if (!st.sel.size) return toast('先点选没打卡的日子', '🗓️');
      const m = S[st.mod];
      if (!S.makeup[st.mod]) S.makeup[st.mod] = [];
      let n = 0;
      const ds = [...st.sel].sort();
      for (const d of ds) {
        const t = new Date(d + 'T00:00:00').getTime();
        if (t < m.cfg.started || t > Date.now()) continue;
        if ((m.days || []).includes(d) || S.makeup[st.mod].includes(d) || m.lastDate === d) continue;
        S.makeup[st.mod].push(d);
        m.total = (m.total || 0) + 1;
        n++;
      }
      persist(); closeSheet(); render();
      toast(n ? `补签成功 ${n} 天，打卡次数 +${n}` : '选的日子都打过了', n ? '🖊️' : '✅');
    };
  }

  /* 日历渲染 + 交互绑定（startT/makeup/days 决定格子状态） */
  function calHtml(mod, st, multi, mode) {
    const m = S[mod];
    const startMode = mode === 'start';               // 设置开始时间：今天以前都能选
    const startT = m.cfg.started ? new Date(m.cfg.started).setHours(0, 0, 0, 0) : Infinity;
    const doneSet = new Set([...(m.days || []), ...((S.makeup && S.makeup[mod]) || []), m.lastDate].filter(Boolean));
    const y = st.y, mo = st.mo;
    const firstW = new Date(y, mo, 1).getDay();
    const dim = new Date(y, mo + 1, 0).getDate();
    const nowD = new Date(); const todayS = todayStr();
    const minT = startMode ? nowD.getTime() : Math.min(startT, nowD.getTime());
    const minY = new Date(minT).getFullYear(), minMo = new Date(minT).getMonth();
    let cells = CAL_W.map((w) => `<i class="cal-cell cal-w">${w}</i>`).join('');
    for (let i = 0; i < firstW; i++) cells += '<i class="cal-cell empty"></i>';
    for (let d = 1; d <= dim; d++) {
      const ds = `${y}-${tlPad(mo + 1)}-${tlPad(d)}`;
      const t = new Date(y, mo, d).getTime();
      let cls = 'cal-cell';
      if (doneSet.has(ds)) cls += ' done';
      else if (t > Date.now()) cls += ' dis';
      else if (!startMode && t < startT) cls += ' dis';
      else cls += ' miss';
      if (st.sel.has(ds)) cls += ' sel';
      cells += `<i class="${cls}" data-d="${ds}">${d}</i>`;
    }
    /* 设置开始时间可以一直往前翻 3 年；补签只能翻到开始日所在月 */
    const floorY = nowD.getFullYear() - 3;
    const canPrev = startMode ? (y > floorY || (y === floorY && mo > 0)) : (y > minY || (y === minY && mo > minMo));
    const canNext = y < nowD.getFullYear() || (y === nowD.getFullYear() && mo < nowD.getMonth());
    return `<div class="cal-box" data-multi="${multi ? 1 : 0}">
      <div class="cal-head">
        <button class="cal-nav" data-cnav="-1" ${canPrev ? '' : 'disabled'}>‹</button>
        <b>${y} 年 ${mo + 1} 月</b>
        <button class="cal-nav" data-cnav="1" ${canNext ? '' : 'disabled'}>›</button>
      </div>
      <div class="cal-grid">${cells}</div>
    </div>`;
  }
  function bindCal(st, rerender, multi, mode) {
    $$('.cal-nav').forEach((b) => {
      b.onclick = () => {
        st.mo += parseInt(b.dataset.cnav, 10);
        if (st.mo < 0) { st.mo = 11; st.y--; }
        if (st.mo > 11) { st.mo = 0; st.y++; }
        rerender();
      };
    });
    $$('.cal-cell[data-d]').forEach((el) => {
      el.onclick = () => {
        const ds = el.dataset.d;
        const done = el.classList.contains('done');
        const dis = el.classList.contains('dis');
        if (dis) return toast('这个日期选不了', '🗓️');
        if (done && mode !== 'start') return toast('这一天已经打过卡啦', '✅');
        if (multi) {
          if (st.sel.has(ds)) { st.sel.delete(ds); el.classList.remove('sel'); }
          else { st.sel.add(ds); el.classList.add('sel'); }
          const hint = st.sel.size ? `本次已选 ${st.sel.size} 天` : '';
          const btn = $('#mkSave');
          if (btn) btn.textContent = st.sel.size ? `补上这 ${st.sel.size} 天` : '保存';
          const hEl = $('.cal-hint');
          if (hEl) hEl.innerHTML = `✅ = 已打卡 · 已补 ${(S.makeup[st.mod] || []).length} 天${hint ? ` · ${hint}` : ''}`;
        } else {
          $$('.cal-cell.sel').forEach((x) => x.classList.remove('sel'));
          st.sel.clear();
          st.sel.add(ds);
          el.classList.add('sel');
        }
      };
    });
  }

  /* ---------------- 好友（Supabase 云端） ---------------- */
  const SB_URL = 'https://urvoelbmqdlkbdicthlc.supabase.co';
  const SB_KEY = 'sb_publishable_4FL01kCrZydQ3Zl0UbaLgg_vKJdvI3P';

  function cloudId() {
    if (!S.cloud || typeof S.cloud !== 'object' || !S.cloud.uid) {
      const r = () => Math.random().toString(36).slice(2, 10);
      S.cloud = { uid: 'u' + Date.now().toString(36) + r(), token: r() + r() + r() };
      persist();
    }
    return S.cloud;
  }
  async function sbRpc(fn, args, auth) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const res = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        /* auth 传 Supabase 用户会话令牌时，服务端能拿到 auth.uid()，用于校验 Google 登录身份 */
        headers: { apikey: SB_KEY, Authorization: 'Bearer ' + (auth || SB_KEY), 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {}),
        signal: ctl.signal,
      });
      if (!res.ok) {
        /* 云端函数抛出的中文提示（禁言等）透传给界面，别当成普通网络错误 */
        let m = '';
        try { m = (JSON.parse(await res.text()) || {}).message || ''; } catch (e) {}
        throw new Error(m || ('HTTP ' + res.status));
      }
      const txt = await res.text();
      return txt ? JSON.parse(txt) : null;
    } finally { clearTimeout(timer); }
  }
  function myDays() {
    const dd = (m) => (m && m.cfg && m.cfg.started) ? Math.max(0, Math.floor((Date.now() - m.cfg.started) / DAY)) : 0;
    return { smoke: dd(S.smoke), alcohol: dd(S.alcohol), fit: dd(S.fit) };
  }
  async function sbSync() {
    const c = cloudId(), d = myDays();
    const base = {
      p_uid: c.uid, p_token: c.token, p_nick: String(S.nickname || '匿名玩家').slice(0, 20),
      p_avatar: S.avatar || '🐣', p_smoke: d.smoke, p_alcohol: d.alcohol, p_fit: d.fit,
      p_gender: S.gender === 'girl' ? 'girl' : 'boy', p_vip: vipOn(),
    };
    /* 云端升级过 pk_upsert 才认 p_vip_until；没升级就自动回退，保证资料同步不中断 */
    try {
      const r = await sbRpc('pk_upsert', Object.assign({}, base, {
        p_vip_until: vipOn() ? new Date(S.vip.until).toISOString() : null,
      }));
      if (r) return r;
    } catch (err) { /* 老函数不接受新参数，走下面的兼容调用 */ }
    return sbRpc('pk_upsert', base);
  }
  /* VIP 专属红心：消息体沿用旧标记 [[FLOWER]]，历史消息同样显示成红心 */
  const FLOWER = '[[FLOWER]]';
  const genderMark = (g) => g === 'girl' ? '<i class="g-mark g-girl">♀</i>' : g === 'boy' ? '<i class="g-mark g-boy">♂</i>' : '';
  const nameHtml = (p, cls) => `<b class="${cls || ''}${p.vip ? ' vip-name' : ''}">${esc(p.nickname)}${p.vip ? ' <span class="vip-mini">VIP</span>' : ''}</b>`;

  /* ---------------- 点头像：玩家操作卡片 ----------------
     群聊消息 / 花园动态 / 花园评论里，点别人的头像都能弹。
     chat-ov 的 z-index 是 1600，普通 sheet(60) 会被盖住，
     所以这里用独立的 pc-mask(2000)。 */
  function tapAva(cls, who, mine) {
    const av = esc(who.avatar || '🐣');
    if (mine || !who.uid) return `<span class="${cls}">${av}</span>`;
    return `<span class="${cls} tap-ava" data-uid="${esc(who.uid)}" data-nick="${esc(who.nickname || '玩家')}" data-ava="${av}" data-gender="${esc(who.gender || 'boy')}" data-vip="${who.vip ? 1 : 0}" title="加好友 / 私信 / 拉黑">${av}</span>`;
  }

  /* 已是好友的头像不显示黄色 ＋ 角标（点开卡片仍是「移除」） */
  let friendSet = null;
  async function refreshFriends() {
    const c = cloudId();
    try {
      const fr = await sbRpc('pk_my_friends', { p_uid: c.uid, p_token: c.token });
      friendSet = new Set((fr || []).map((x) => x.uid));
      markFriendAvas();
    } catch (err) { /* 拉不到就保持现状，不影响显示 */ }
  }
  function markFriendAvas() {
    if (!friendSet) return;
    document.querySelectorAll('.tap-ava[data-uid]').forEach((el) => {
      el.classList.toggle('fr', friendSet.has(el.dataset.uid));
    });
  }

  function closePlayerCard() {
    const m = $('#pcMask');
    if (m) m.remove();
  }

  async function openPlayerCard(peer) {
    if (!peer || !peer.uid || peer.uid === cloudId().uid) return;
    const c = cloudId();
    let isFriend = false, isBlocked = false;
    try {
      const [fr, bl] = await Promise.all([
        sbRpc('pk_my_friends', { p_uid: c.uid, p_token: c.token }).catch(() => []),
        sbRpc('pk_block_list', { p_uid: c.uid, p_token: c.token }).catch(() => []),
      ]);
      isFriend = (fr || []).some((x) => x.uid === peer.uid);
      isBlocked = (bl || []).some((x) => x.blocked_uid === peer.uid);
      friendSet = new Set((fr || []).map((x) => x.uid));
    } catch (err) { /* 离线也能打开，状态按默认显示 */ }

    const mask = document.createElement('div');
    mask.id = 'pcMask';
    mask.className = 'pc-mask';
    mask.innerHTML = `<div class="pc-card">
      <div class="pc-head">
        <span class="pc-ava">${esc(peer.avatar || '🐣')}</span>
        <div class="pc-info">${nameHtml(peer)}${genderMark(peer.gender)}
          <small>${peer.vip ? '尊贵会员' : '小伙伴'}</small></div>
        <button class="pc-x" id="pcClose" aria-label="关闭">✕</button>
      </div>
      <div class="sheet-actions col">
        <button class="btn btn-lg btn-primary" id="pcAdd">＋ 添加好友</button>
      </div>
      <div class="pc-acts">
        <button class="fr-btn" id="pcDm">💬 私信</button>
        <button class="fr-btn ghost" id="pcBlock">${isBlocked ? '✅ 已拉黑' : '🚫 拉黑'}</button>
        <button class="fr-btn ghost" id="pcReport">🚩 举报</button>
      </div>
      <p class="muted tiny" style="text-align:center;margin:12px 0 0">点别人的头像，随时可以管理 TA</p>
    </div>`;
    closePlayerCard();
    document.body.appendChild(mask);
    requestAnimationFrame(() => mask.classList.add('in'));
    mask.onclick = (e) => { if (e.target === mask) closePlayerCard(); };
    $('#pcClose').onclick = closePlayerCard;
    if (isBlocked) $('#pcBlock').dataset.on = '1';

    /* 主按钮：没加好友 = 「＋ 添加好友」（亮黄），已是好友 = 「移除」（灰底，防误触） */
    const paintAdd = (friend) => {
      const b = $('#pcAdd');
      if (!b) return;
      b.dataset.on = friend ? '1' : '';
      b.className = 'btn btn-lg ' + (friend ? 'btn-ghost' : 'btn-primary');
      b.textContent = friend ? '移除' : '＋ 添加好友';
      if (friendSet) { friend ? friendSet.add(peer.uid) : friendSet.delete(peer.uid); }
      markFriendAvas();          /* 头像上的 ＋ 角标跟好友状态实时同步 */
    };
    paintAdd(isFriend);

    $('#pcAdd').onclick = async () => {
      const b = $('#pcAdd');
      const isFriend = b.dataset.on === '1';
      b.disabled = true;
      try {
        if (isFriend) {
          const r = await sbRpc('pk_del_friend', { p_uid: c.uid, p_token: c.token, p_friend: peer.uid });
          if (r && r.err && r.err !== 'nofriend') throw new Error(r.err);
          paintAdd(false);
          toast('已移除', '👋');
        } else {
          const r = await sbRpc('pk_add_friend', { p_uid: c.uid, p_token: c.token, p_friend: peer.uid });
          if (r && r.ok) { paintAdd(true); toast('加好啦', '🤝'); }
          else if (r && r.err === 'self') { paintAdd(true); toast('这是你自己呀', '🙃'); }
          else throw new Error((r && r.err) || 'fail');
        }
      } catch (err) {
        toast(isFriend ? '网络不太顺，再试一次' : '没加上，再试一次', '📡');
      } finally {
        const btn = $('#pcAdd');
        if (btn) btn.disabled = false;
      }
    };
    $('#pcDm').onclick = () => { closePlayerCard(); openDm(peer); };
    $('#pcReport').onclick = () => { closePlayerCard(); reportSheet(peer, 'profile', peer.uid, peer.nickname || '玩家'); };
    $('#pcBlock').onclick = async () => {
      const on = $('#pcBlock').dataset.on === '1';
      if (await toggleBlock(peer, !on)) {
        $('#pcBlock').dataset.on = on ? '' : '1';
        $('#pcBlock').textContent = on ? '🚫 拉黑' : '✅ 已拉黑';
      }
    };
  }

  /* 一次性全局委托：列表重绘后新头像也能点 */
  document.addEventListener('click', (e) => {
    const av = e.target && e.target.closest && e.target.closest('.tap-ava');
    if (!av || !av.dataset.uid) return;
    openPlayerCard({
      uid: av.dataset.uid,
      nickname: av.dataset.nick || '玩家',
      avatar: av.dataset.ava || '🐣',
      gender: av.dataset.gender || 'boy',
      vip: av.dataset.vip === '1',
    });
  });

  /* 打开和某人的私信聊天（全屏层） */
  let dmTimer = null, dmPeer = null;
  async function openDm(peer) {
    if (window.__CN_STORE) return;  /* CN 区关闭社交 */
    const c = cloudId();
    dmPeer = peer;
    let pendingImg = '';                /* 待发送的图片（1 张） */
    const hasNativeCam = !!(window.NativeCam && window.NativeCam.pick);
    const ov = document.createElement('div');
    ov.className = 'chat-ov';
    ov.id = 'dmView';
    ov.innerHTML = `
      <div class="chat-top">
        <button class="chat-back" id="dmBack">←</button>
        <div class="chat-title">${esc(peer.avatar || '🐣')} ${esc(peer.nickname)}</div>
      </div>
      <div class="chat-body" id="dmBody"><p class="muted tiny" style="text-align:center">加载中…</p></div>
      <div class="garden-pend hidden" id="dmPend"></div>
      <div class="chat-input">
        <button class="garden-pic" id="dmPic" title="发送图片">📷</button>
        ${vipOn() ? '<button class="heart-btn" id="dmFlower" title="送一颗专属红心">❤️</button>' : ''}
        <input id="dmText" maxlength="200" placeholder="说点什么…" autocomplete="off">
        <button id="dmSend">发送</button>
      </div>`;
    document.body.appendChild(ov);
    const body = $('#dmBody');
    let lastId = 0;
    const setDmPend = () => {
      const pd = $('#dmPend');
      if (!pd) return;
      pd.classList.toggle('hidden', !pendingImg);
      pd.innerHTML = pendingImg ? `<img src="${pendingImg}" alt=""><button title="移除图片">✕</button>` : '';
      const xb = pd.querySelector('button');
      if (xb) xb.onclick = () => { pendingImg = ''; setDmPend(); };
      const pc = $('#dmPic');
      if (pc) pc.classList.toggle('has', !!pendingImg);
    };
    const addDmImg = (d) => {
      if (!d) return toast('没取到图片，再试一次', '📷');
      pendingImg = d;
      setDmPend();
      toast('图片已选好，点发送', '📷');
    };
    /* 图片点击放大 / 缩回（气泡内看细节） */
    body.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.classList && t.classList.contains('dm-img')) t.classList.toggle('big');
    });
    const load = async () => {
      try {
        const arr = await sbRpc('pk_dm_fetch', { p_uid: c.uid, p_token: c.token, p_with: peer.uid });
        const msgs = (arr || []).slice().reverse();
        if (!msgs.length && lastId === 0) { body.innerHTML = '<p class="muted tiny" style="text-align:center;margin-top:30px">还没有聊过，打个招呼吧～</p>'; return; }
        if (msgs.length && msgs[msgs.length - 1].mid === lastId) return;
        const prevId = lastId;
        lastId = msgs.length ? msgs[msgs.length - 1].mid : 0;
        dmMarkRead(peer.uid, lastId);
        const myUid = c.uid;
        if (prevId > 0 && msgs.some((m) => m.sender !== myUid && m.body === FLOWER && m.mid > prevId)) {
          toast('收到一颗专属红心', '❤️');
        }
        body.innerHTML = msgs.map((m) => {
          const mine = m.sender === myUid;
          const isFlower = m.body === FLOWER;
          const isVip = mine ? vipOn() : !!peer.vip;
          const imgHtml = m.img ? `<img class="dm-img" src="${m.img}" alt="" loading="lazy">` : '';
          const txtHtml = m.body ? `<b>${esc(m.body)}</b>` : '';
          return `
          <div class="chat-msg ${mine ? 'mine' : ''}">
            ${mine ? '' : `<span class="chat-ava">${esc(peer.avatar || '🐣')}</span>`}
            <div class="chat-bub ${mine ? '' : 'them'}${isFlower ? ' heart-bub' : ''}${isVip && !isFlower && !imgHtml ? ' vip-text' : ''}">${isFlower ? '<span class="fx-heart">❤️</span>' : imgHtml + txtHtml}</div>
          </div>`;
        }).join('');
        body.scrollTop = body.scrollHeight;
      } catch (err) {
        body.innerHTML = '<p class="muted tiny" style="text-align:center;margin-top:30px">连不上云端，稍后再试</p>';
      }
    };
    await load();
    dmTimer = setInterval(load, 4000);
    $('#dmBack').onclick = () => { clearInterval(dmTimer); dmTimer = null; picSink = null; ov.remove(); };
    const send = async () => {
      const el = $('#dmText');
      const t = el.value.trim();
      if (!t && !pendingImg) return;
      if (t && !passGuard(t)) return;
      el.value = '';
      const img = pendingImg;
      pendingImg = '';
      setDmPend();
      const putBack = () => { el.value = t; pendingImg = img; setDmPend(); };
      try {
        /* 带图片走 5 参数版（云端升级后生效）；纯文本仍走 4 参数版，云端没升级也能聊 */
        const r = img
          ? await sbRpc('pk_dm_send', { p_uid: c.uid, p_token: c.token, p_to: peer.uid, p_body: t, p_img: img })
          : await sbRpc('pk_dm_send', { p_uid: c.uid, p_token: c.token, p_to: peer.uid, p_body: t });
        if (r && r.ok) { load(); }
        else if (r && r.err === 'blocked') { toast('你已被对方拉黑，发不出去', '🚫'); putBack(); }
        else if (r && r.err === 'self') { toast('这是你自己呀', '🙃'); }
        else if (r && r.err === 'img_too_big') { toast('图片太大，换一张小点的', '⚠️'); putBack(); }
        else { toast('没发出去，再试一次', '⚠️'); putBack(); }
      } catch (err) { toast('网络不太顺，再试一次', '📡'); putBack(); }
    };
    $('#dmSend').onclick = send;
    $('#dmText').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    /* 📷 发图片：App 内走原生（拍照 / 相册），网页 / iOS 走系统文件选择 */
    if (hasNativeCam) {
      picSink = addDmImg;
      $('#dmPic').onclick = () => camPick();
    } else {
      $('#dmPic').onclick = () => webPick((f) => {
        if (!/^image\//.test(f.type)) return toast('只能发图片哦', '📷');
        gardenCompress(f, (d) => { if (!d) return toast('图片太大，换一张小点的', '⚠️'); addDmImg(d); });
      });
    }
    const fb = $('#dmFlower');
    if (fb) fb.onclick = async () => {
      if (fb.disabled) return;
      fb.disabled = true;
      try {
        const r = await sbRpc('pk_dm_send', { p_uid: c.uid, p_token: c.token, p_to: peer.uid, p_body: FLOWER });
        if (r && r.ok) { toast('专属红心已送出', '❤️'); load(); }
        else if (r && r.err === 'blocked') toast('你已被对方拉黑，送不出去', '🚫');
        else toast('没送出去，再试一次', '⚠️');
      } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
      setTimeout(() => { fb.disabled = false; }, 1500);
    };
  }

  /* 举报（Google Play / App Store 对含用户内容的应用都要求有举报入口） */
  const REPORT_REASONS = [
    ['spam', '📢 垃圾广告'],
    ['abuse', '🤬 辱骂骚扰'],
    ['sexual', '🔞 色情低俗'],
    ['other', '⚠️ 其他违规'],
  ];
  function reportSheet(peer, kind, refId, snapshot) {
    sheet(`<h3>🚩 举报</h3>
      <p class="sheet-sub">举报会直接提交给开发者人工核查，恶意举报也会被记录</p>
      <div class="sheet-actions col">
        ${REPORT_REASONS.map(([k, label]) => `<button class="btn btn-ghost btn-lg" data-rp="${k}">${label}</button>`).join('')}
        <button class="btn btn-ghost btn-lg" id="rpCancel">取消</button>
      </div>`);
    $('#rpCancel').onclick = closeSheet;
    $$('[data-rp]').forEach((b) => {
      b.onclick = async () => {
        const c = cloudId();
        const btn = b;
        btn.disabled = true;
        try {
          const r = await sbRpc('pk_report', {
            p_uid: c.uid, p_token: c.token, p_target: peer.uid,
            p_kind: kind, p_ref: String(refId || ''), p_reason: btn.dataset.rp,
            p_snapshot: String(snapshot || '').slice(0, 500),
          });
          if (r && r.ok) { closeSheet(); toast('已收到举报，我们会尽快核实', '🙏'); }
          else { btn.disabled = false; toast('没提交成功，稍后再试', '⚠️'); }
        } catch (e) { btn.disabled = false; toast('连不上云端，检查一下网络', '📡'); }
      };
    });
  }

  /* 拉黑 / 取消拉黑 */
  async function toggleBlock(peer, block) {
    const c = cloudId();
    try {
      await sbRpc(block ? 'pk_block' : 'pk_unblock', { p_uid: c.uid, p_token: c.token, p_target: peer.uid });
      toast(block ? `已拉黑 ${peer.nickname}，不再收到TA的私信` : `已取消拉黑 ${peer.nickname}`, block ? '🚫' : '✅');
      return true;
    } catch (err) { toast('网络不太顺，再试一次', '📡'); return false; }
  }

  function frRow(p, act) {
    const t = [];
    if (p.smoke_days) t.push('🚬 ' + p.smoke_days + ' 天');
    if (p.alcohol_days) t.push('🍺 ' + p.alcohol_days + ' 天');
    if (p.fit_days) t.push('🏃 ' + p.fit_days + ' 天');
    const nm = `<b class="fn${p.vip ? ' vip-name' : ''}"><span class="fn-t">${esc(p.nickname)}</span>${p.vip ? '<span class="vip-mini">VIP</span>' : ''}</b>`;
    return `<div class="fr-row">
      <span class="fr-ava">${esc(p.avatar || '🐣')}</span>
      <div class="fr-main">
        <div class="fr-line1">${nm}</div>
        <div class="fr-line2"><div class="fr-days">${genderMark(p.gender)} ${t.length ? t.join('　') : '<span>还没开始打卡</span>'}</div>${act || ''}</div>
      </div>
    </div>`;
  }

  async function friendsSheet() {
    if (window.__CN_STORE) return;  /* CN 区关闭社交 */
    const c = cloudId(), d = myDays();
    sheet(`<h3>👥 游戏好友</h3>
      <p class="sheet-sub">搜昵称加好友，看对方坚持了多少天</p>
      <div class="fr-me">
        <span class="fr-ava">${esc(S.avatar || '🐣')}</span>
        <div class="fr-info">${nameHtml({ nickname: S.nickname || '匿名玩家', vip: vipOn() })}<small>${genderMark(S.gender)} 🚬 ${d.smoke} 天 · 🍺 ${d.alcohol} 天 · 🏃 ${d.fit} 天</small></div>
      </div>
      <div class="fr-search">
        <input id="frQ" placeholder="输入好友昵称" autocomplete="off">
        <button id="frGo">搜索</button>
      </div>
      <div id="frResult"></div>
      <p class="fr-tip">好友列表</p>
      <div id="frList"><p class="muted tiny">正在连接云端…</p></div>`);

    const listEl = $('#frList'), resEl = $('#frResult');
    const drawList = (arr) => {
      if (!arr || !arr.length) { listEl.innerHTML = '<p class="muted tiny">还没有好友，上面搜昵称加一个吧</p>'; return; }
      listEl.innerHTML = arr.map((p) => frRow(p, `<span class="fr-acts"><button class="fr-btn" data-dm="${esc(p.uid)}">💬 私信</button><button class="fr-btn ghost" data-block="${esc(p.uid)}">🚫 拉黑</button><button class="fr-btn ghost" data-del="${esc(p.uid)}">移除</button></span>`)).join('');
      listEl.querySelectorAll('[data-dm]').forEach((b) => {
        b.onclick = () => {
          const p = (arr || []).find((x) => x.uid === b.dataset.dm);
          if (p) { closeSheet(); openDm(p); }
        };
      });
      listEl.querySelectorAll('[data-block]').forEach((b) => {
        b.onclick = async () => {
          const p = (arr || []).find((x) => x.uid === b.dataset.block);
          if (!p) return;
          if (b.dataset.on === '1') {
            if (await toggleBlock(p, false)) { b.textContent = '🚫 拉黑'; b.dataset.on = ''; }
          } else {
            if (await toggleBlock(p, true)) { b.textContent = '✅ 已拉黑'; b.dataset.on = '1'; }
          }
        };
      });
      listEl.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
          try {
            await sbRpc('pk_del_friend', { p_uid: c.uid, p_token: c.token, p_friend: b.dataset.del });
            toast('已移除', '👋'); load();
          } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
        };
      });
    };
    const load = async () => {
      try {
        await sbSync();
        const arr = await sbRpc('pk_my_friends', { p_uid: c.uid, p_token: c.token });
        drawList(arr);
      } catch (err) {
        listEl.innerHTML = '<p class="muted tiny">连不上云端，检查一下网络再试</p>';
      }
    };
    const doSearch = async () => {
      const q = $('#frQ').value.trim();
      if (!q) return toast('先输个昵称', '⌨️');
      resEl.innerHTML = '<p class="muted tiny">搜索中…</p>';
      try {
        const arr = await sbRpc('pk_search', { p_q: q });
        if (!arr || !arr.length) {
          resEl.innerHTML = '<p class="muted tiny">没找到这个人，让对方先打开一次游戏吧</p>';
          return;
        }
        resEl.innerHTML = arr.map((p) => frRow(p, `<button class="fr-btn" data-add="${esc(p.uid)}">＋ 添加</button>`)).join('');
        resEl.querySelectorAll('[data-add]').forEach((b) => {
          b.onclick = async () => {
            try {
              const r = await sbRpc('pk_add_friend', { p_uid: c.uid, p_token: c.token, p_friend: b.dataset.add });
              if (r && r.ok) { toast('加好啦', '🤝'); b.textContent = '已添加'; b.disabled = true; load(); }
              else if (r && r.err === 'self') toast('这是你自己呀', '🙃');
              else toast('没加上，再试一次', '⚠️');
            } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
          };
        });
      } catch (err) {
        resEl.innerHTML = '<p class="muted tiny">连不上云端，检查一下网络再试</p>';
      }
    };
    $('#frGo').onclick = doSearch;
    $('#frQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
    load();
    /* 好友数据每 20 秒自动刷新（对方一更新这边就能看到） */
    const auto = setInterval(() => { if (!$('#frList')) clearInterval(auto); else load(); }, 20000);
  }

  /* ---------------- 顶栏私信提醒（铃铛） ---------------- */
  let dmLatest = [];
  async function dmCheck() {
    if (window.__CN_STORE) return;  /* CN 区关闭社交轮询 */
    const bell = $('#dmBell');
    if (!bell || !$('#app') || $('#app').classList.contains('hidden')) return;
    try {
      const c = cloudId();
      const arr = await sbRpc('pk_dm_latest', { p_uid: c.uid, p_token: c.token });
      dmLatest = arr || [];
      if (!S.dmRead || typeof S.dmRead !== 'object') S.dmRead = {};
      const unread = dmLatest.filter((m) => (S.dmRead[m.sender] || 0) < m.mid).length;
      /* 信封常驻显示，有新消息才闪烁 + 显示红点数字 */
      bell.classList.remove('hidden');
      bell.classList.toggle('dm-blink', unread > 0);
      bell.dataset.n = unread;
    } catch (err) { /* 静默 */ }
  }
  function dmMarkRead(uid, mid) {
    if (!S.dmRead || typeof S.dmRead !== 'object') S.dmRead = {};
    if ((S.dmRead[uid] || 0) < mid) { S.dmRead[uid] = mid; persist(); }
    dmCheck();
  }
  function dmBellSheet() {
    if (window.__CN_STORE) return;  /* CN 区关闭社交 */
    if (!dmLatest.length) return toast('还没有收到私信', '✉️');
    if (!S.dmRead || typeof S.dmRead !== 'object') S.dmRead = {};
    sheet(`<h3>✉️ 私信</h3>
      <div class="dm-latest">${dmLatest.map((m) => {
        const unread = (S.dmRead[m.sender] || 0) < m.mid;
        return `<div class="fr-row dm-row">
          <button class="dm-open" data-dml="${esc(m.sender)}">
            <span class="fr-ava">${esc(m.avatar || '🐣')}</span>
            <div class="fr-info"><b class="${m.vip ? 'vip-name' : ''}">${esc(m.nickname)}${m.vip ? ' <span class="vip-mini">VIP</span>' : ''}</b><small>${genderMark(m.gender)} ${esc(m.body).slice(0, 24)}</small></div>
            ${unread ? '<span class="dm-dot">新</span>' : ''}
          </button>
          <button class="dm-del" data-dmdel="${esc(m.sender)}" title="删除聊天记录">删</button>
        </div>`;
      }).join('')}</div>`);
    $$('[data-dml]').forEach((b) => {
      b.onclick = () => {
        const peer = dmLatest.find((m) => m.sender === b.dataset.dml);
        if (!peer) return;
        closeSheet();
        openDm({ uid: peer.sender, nickname: peer.nickname, avatar: peer.avatar, gender: peer.gender, vip: peer.vip });
      };
    });
    $$('[data-dmdel]').forEach((b) => {
      b.onclick = () => {
        const peer = dmLatest.find((m) => m.sender === b.dataset.dmdel);
        if (!peer) return;
        sheet(`<h3>删除聊天记录</h3>
          <p class="sheet-sub">只会删除你自己这边的记录，和「${esc(peer.nickname)}」的聊天会从私信列表消失。确定删除吗？</p>
          <div class="sheet-actions">
            <button class="btn btn-ghost" id="dmDelNo">再想想</button>
            <button class="btn btn-primary" id="dmDelYes">确认删除</button>
          </div>`);
        $('#dmDelNo').onclick = () => dmBellSheet();
        $('#dmDelYes').onclick = async () => {
          try {
            const c = cloudId();
            const r = await sbRpc('pk_dm_clear', { p_uid: c.uid, p_token: c.token, p_with: peer.sender });
            if (r && r.ok) {
              if (S.dmRead && S.dmRead[peer.sender] !== undefined) { delete S.dmRead[peer.sender]; persist(); }
              dmLatest = dmLatest.filter((x) => x.sender !== peer.sender);
              await dmCheck();
              if (dmLatest.length) dmBellSheet();
              else { closeSheet(); toast('聊天记录已删除', '✅'); }
            } else { dmBellSheet(); toast('没删掉，再试一次', '⚠️'); }
          } catch (err) { dmBellSheet(); toast('网络不太顺，再试一次', '📡'); }
        };
      };
    });
  }

  /* ---------------- 佩奇社区（三个独立群：戒烟 / 戒酒 / 运动） ---------------- */
  const COMM_META = {
    smoke: { ico: '🚭', name: '戒烟互助群', desc: '和一起戒烟的伙伴聊聊天，互相打打气' },
    alcohol: { ico: '🚫', name: '戒酒互助群', desc: '和一起戒酒的伙伴聊聊天，互相打打气' },
    fit: { ico: '🏃', name: '运动打卡群', desc: '和一起运动的伙伴聊聊天，互相打打气' },
  };
  function communityCard(mod) {
    const mt = COMM_META[mod] || COMM_META.smoke;
    return `<div class="card comm-card">
      <div class="comm-info"><b>${mt.name}</b><small>${mt.desc}</small></div>
      <button class="btn btn-primary sm" id="commEnter" data-mod="${mod}">进入</button>
    </div>`;
  }

  let commTimer = null;
  async function communityView(mod) {
    if (window.__CN_STORE) return;  /* CN 区关闭社交 */
    if ($('#communityOv')) return;
    const mt = COMM_META[mod] || COMM_META.smoke;
    const c = cloudId();
    const ov = document.createElement('div');
    ov.className = 'comm-ov';
    ov.id = 'communityOv';
    ov.innerHTML = `
      <div class="chat-top">
        <button class="chat-back" id="commBack">←</button>
        <div class="chat-title">${mt.name}</div>
        <button class="chat-menu" id="commMenu">☰</button>
      </div>
      <div class="chat-body" id="commBody"><p class="muted tiny" style="text-align:center;margin-top:30px">正在进入社区…</p></div>
      <div class="comm-menu-panel hidden" id="commPanel">
        <button id="cpMembers">👀 查看社区成员</button>
        <button id="cpLeave">🚪 退出社区</button>
      </div>
      <div class="comm-members hidden" id="commMembers"></div>
      <div class="chat-input">
        ${vipOn() ? '<button class="heart-btn" id="commFlower" title="送一颗专属红心">❤️</button>' : ''}
        <input id="commText" maxlength="200" placeholder="和大家聊聊今天的坚持…" autocomplete="off">
        <button id="commSend">发送</button>
      </div>`;
    document.body.appendChild(ov);
    const body = $('#commBody'), panel = $('#commPanel'), mpanel = $('#commMembers');
    let lastId = 0;

    /* 加入（先上报资料确保云端有记录，再进群；失败自动重试） */
    body.innerHTML = '<p class="muted tiny" style="text-align:center;margin-top:30px">正在进入社区…</p>';
    let joined = false;
    for (let i = 0; i < 3 && !joined; i++) {
      try {
        await sbSync().catch(() => {});
        const r = await sbRpc('pk_join_community', { p_uid: c.uid, p_token: c.token, p_module: mod });
        if (r && r.ok) joined = true;
        else await new Promise((res) => setTimeout(res, 1000));
      } catch (err) { await new Promise((res) => setTimeout(res, 1200)); }
    }
    if (!joined) { body.innerHTML = '<p class="muted tiny" style="text-align:center;margin-top:30px">进不去社区，稍后再试</p>'; }

    const esc2 = esc;
    let firstBatch = true;
    const drawMsgs = (arr) => {
      if (!arr || !arr.length) return;
      let html = '';
      for (const m of arr) {
        if (m.mid <= lastId) continue;
        lastId = m.mid;
        const mine = m.uid === c.uid;
        const who = mine ? { nickname: S.nickname || '我', avatar: S.avatar || '🐣', gender: S.gender, vip: vipOn() } : m;
        const isFlower = m.body === FLOWER;
        const isVip = mine ? vipOn() : !!m.vip;
        if (isFlower && !mine && !firstBatch) toast(`${m.nickname || '有人'} 送了一颗专属红心`, '❤️');
        html += `<div class="chat-msg ${mine ? 'mine' : ''}">
          ${tapAva('chat-ava', who, mine)}
          <div class="msg-col">
            <div class="chat-who ${mine ? 'r' : ''}">${nameHtml(who)}${genderMark(who.gender)}</div>
            <div class="chat-bub ${mine ? 'mine-bub' : 'them'}${isFlower ? ' heart-bub' : ''}${isVip && !isFlower ? ' vip-text' : ''}">${isFlower ? '<span class="fx-heart">❤️</span>' : esc2(m.body)}</div>
          </div>
        </div>`;
      }
      firstBatch = false;
      if (html) { body.insertAdjacentHTML('beforeend', html); body.scrollTop = body.scrollHeight; markFriendAvas(); }
    };
    const load = async () => {
      try {
        const arr = await sbRpc('pk_chat_fetch', { p_module: mod, p_since: lastId });
        if (lastId === 0) body.innerHTML = '';
        drawMsgs((arr || []).slice().reverse());
        if (lastId === 0) body.innerHTML = '<p class="muted tiny" style="text-align:center;margin-top:30px">还没有人说话，来打个招呼吧～</p>';
      } catch (err) { /* 静默重试 */ }
    };
    await load();
    refreshFriends();
    commTimer = setInterval(load, 4000);

    $('#commBack').onclick = () => {   /* 返回只是收起，不退出社区 */
      clearInterval(commTimer); commTimer = null;
      ov.remove();
    };
    $('#commMenu').onclick = () => panel.classList.toggle('hidden');
    panel.addEventListener('click', (e) => { if (e.target === panel) panel.classList.add('hidden'); });

    $('#cpLeave').onclick = async () => {
      try {
        await sbRpc('pk_leave_community', { p_uid: c.uid, p_token: c.token, p_module: mod });
        clearInterval(commTimer); commTimer = null;
        ov.remove();
        toast(`已退出${mt.name}，下次随时再进`, '👋');
      } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
    };

    $('#cpMembers').onclick = async () => {
      panel.classList.add('hidden');
      mpanel.classList.remove('hidden');
      mpanel.innerHTML = '<p class="muted tiny" style="text-align:center;padding:20px 0">加载中…</p>';
      try {
        const [members, blocks] = await Promise.all([
          sbRpc('pk_member_list', { p_module: mod }),
          sbRpc('pk_block_list', { p_uid: c.uid, p_token: c.token }).catch(() => []),
        ]);
        const blocked = new Set((blocks || []).map((b) => b.blocked_uid));
        if (!members || !members.length) { mpanel.innerHTML = '<p class="muted tiny" style="text-align:center;padding:20px 0">社区里还没有人</p>'; return; }
        mpanel.innerHTML = `<div class="cm-top"><b>社区成员（${members.length}）</b><button id="cmClose">收起</button></div>` +
          '<p class="muted tiny" style="text-align:center;margin:0 0 8px">3 天不进群会自动移出，再进一次就能回来</p>' +
          members.map((m) => {
            const me = m.uid === c.uid;
            const isBlocked = blocked.has(m.uid);
            return `<div class="fr-row">
              <span class="fr-ava">${esc(m.avatar || '🐣')}</span>
              <div class="fr-info">${nameHtml(m)}${me ? ' <small>(我)</small>' : ''}<small>${genderMark(m.gender)} ${m.vip ? '尊贵会员' : '小伙伴'}</small></div>
              ${me ? '' : `<span class="fr-acts">
                <button class="fr-btn" data-cm-dm="${esc(m.uid)}">💬 私信</button>
                <button class="fr-btn" data-cm-add="${esc(m.uid)}">＋ 好友</button>
                <button class="fr-btn ghost" data-cm-blk="${esc(m.uid)}">${isBlocked ? '✅ 已拉黑' : '🚫 拉黑'}</button>
              </span>`}
            </div>`;
          }).join('');
        $('#cmClose').onclick = () => mpanel.classList.add('hidden');
        const findM = (uid) => (members || []).find((x) => x.uid === uid);
        mpanel.querySelectorAll('[data-cm-dm]').forEach((b) => {
          b.onclick = () => { const p = findM(b.dataset.cmDm); if (p) { mpanel.classList.add('hidden'); openDm(p); } };
        });
        mpanel.querySelectorAll('[data-cm-add]').forEach((b) => {
          b.onclick = async () => {
            try {
              const r = await sbRpc('pk_add_friend', { p_uid: c.uid, p_token: c.token, p_friend: b.dataset.cmAdd });
              if (r && r.ok) { toast('加好啦', '🤝'); b.textContent = '已添加'; b.disabled = true; }
              else if (r && r.err === 'self') toast('这是你自己呀', '🙃');
              else toast('没加上，再试一次', '⚠️');
            } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
          };
        });
        mpanel.querySelectorAll('[data-cm-blk]').forEach((b) => {
          b.onclick = async () => {
            const p = findM(b.dataset.cmBlk);
            if (!p) return;
            if (b.dataset.on === '1') {
              if (await toggleBlock(p, false)) { b.textContent = '🚫 拉黑'; b.dataset.on = ''; }
            } else {
              if (await toggleBlock(p, true)) { b.textContent = '✅ 已拉黑'; b.dataset.on = '1'; }
            }
          };
        });
      } catch (err) {
        mpanel.innerHTML = '<p class="muted tiny" style="text-align:center;padding:20px 0">连不上云端，稍后再试</p>';
      }
    };

    const send = async () => {
      const el = $('#commText');
      const t = el.value.trim();
      if (!t) return;
      if (!passGuard(t)) return;
      el.value = '';
      try {
        const r = await sbRpc('pk_chat_send', { p_uid: c.uid, p_token: c.token, p_module: mod, p_body: t });
        if (r && r.ok) { load(); return; }
        if (r && r.err === 'not_member') {
          /* 3 天没进群已被移出：自动重新进群后重发一次 */
          await sbRpc('pk_join_community', { p_uid: c.uid, p_token: c.token, p_module: mod });
          const r2 = await sbRpc('pk_chat_send', { p_uid: c.uid, p_token: c.token, p_module: mod, p_body: t });
          if (r2 && r2.ok) { toast('你 3 天没进群被移出了，已自动重新进群', '🔁'); load(); return; }
        }
        toast('没发出去，再试一次', '⚠️'); el.value = t;
      } catch (err) { toast('网络不太顺，再试一次', '📡'); el.value = t; }
    };
    $('#commSend').onclick = send;
    $('#commText').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
    const cf = $('#commFlower');
    if (cf) cf.onclick = async () => {
      if (cf.disabled) return;
      cf.disabled = true;
      try {
        const r = await sbRpc('pk_chat_send', { p_uid: c.uid, p_token: c.token, p_module: mod, p_body: FLOWER });
        if (r && r.ok) { toast('专属红心已送出，群里都看得到', '❤️'); load(); }
        else if (r && r.err === 'not_member') {
          await sbRpc('pk_join_community', { p_uid: c.uid, p_token: c.token, p_module: mod });
          const r2 = await sbRpc('pk_chat_send', { p_uid: c.uid, p_token: c.token, p_module: mod, p_body: FLOWER });
          if (r2 && r2.ok) { toast('专属红心已送出，群里都看得到', '❤️'); load(); }
          else toast('没送出去，再试一次', '⚠️');
        }
        else toast('没送出去，再试一次', '⚠️');
      } catch (err) { toast((err && /禁言/.test(String(err.message))) ? String(err.message) : '网络不太顺，再试一次', '📡'); }
      setTimeout(() => { cf.disabled = false; }, 1500);
    };
  }


  async function copyLink() {
    const ok = await copyText(gameUrl());
    closeSheet();
    toast(ok ? '链接已复制，粘贴给好友就能打开' : '复制失败，长按地址栏手动复制', ok ? '🔗' : '⚠️');
  }
  /* ---------------- 动画 ---------------- */
  function heartsBurst(host) {
    if (!host) return;
    const icons = ['💖', '💗', '💕', '❤️', '💞', '💓', '💝'];
    for (let i = 0; i < 8; i++) {
      const s = document.createElement('span');
      s.className = 'heart-pop';
      s.textContent = icons[i % icons.length];
      s.style.left = (50 + (Math.random() * 34 - 17)).toFixed(1) + '%';
      s.style.fontSize = (14 + Math.random() * 12).toFixed(0) + 'px';
      s.style.setProperty('--dx', (Math.random() * 110 - 55).toFixed(0) + 'px');
      s.style.animationDelay = (i * 75) + 'ms';
      host.appendChild(s);
      setTimeout(() => s.remove(), 2100);
    }
  }
  function anim(el, cls) {
    if (!el) return;
    /* 躺在床上睡觉的小朋友：不做跳/扑等位移动作，只轻轻晃一晃回应 */
    if (el.classList.contains('bed-kid')) cls = 'shake';
    el.classList.remove('jump', 'shake', 'nod', 'eat');
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 900);
  }

  /* ---------------- 主渲染 ---------------- */
  function render() {
    /* 顶部积分徽章已移除（挡住昵称和 VIP 标识） */
    lastDay = todayStr();
    const nb = $('#nickBtn');
    if (nb) {
      nb.innerHTML = `<span class="nk-t">${esc(S.nickname || '未命名')}</span>` + (vipOn() ? ' <span class="vip-mini">VIP</span>' : '');
      nb.classList.toggle('vip-name', vipOn());
      nb.title = '点击修改昵称';
    }
    if (tab === 'smoke') renderSmoke();
    else if (tab === 'alcohol') renderAlcohol();
    else if (tab === 'fit') renderFit();
    else renderPeki();
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  }

  function openNickEdit() {
    if (!S) return;
    const vip = vipOn();
    let pickAva = S.avatar || '🐣';
    sheet(`<h3>✏️ 修改昵称</h3>
      <p class="sheet-sub">昵称会显示在顶栏标题旁边，随时可以再改</p>
      <div class="form"><label>昵称</label>
        <input id="nickInput" maxlength="12" value="${esc(S.nickname || '')}" placeholder="给自己起个名字"></div>
      <div class="ava-pick">
        <div class="ava-pick-head"><b>聊天头像</b></div>
        <div class="ava-grid" id="avaGrid">${AVATARS.map((a) => {
          const vipOnly = VIP_AVATARS.includes(a);
          return `<button class="ava-opt${a === pickAva ? ' on' : ''}${vipOnly ? ' vip-ava' : ''}" data-a="${a}" title="${vipOnly ? '会员专属' : ''}">${a}${vipOnly && !vip ? '<i class="ava-crown">👑</i>' : ''}</button>`;
        }).join('')}</div>
      </div>
      <button class="btn btn-primary btn-lg" id="nickSave" style="margin-top:14px">保存</button>`);
    const inp = $('#nickInput');
    setTimeout(() => { inp.focus(); inp.select(); }, 60);
    $$('#avaGrid .ava-opt').forEach((b) => {
      b.onclick = () => {
        if (!vip && VIP_AVATARS.includes(b.dataset.a)) {
          anim(b, 'shake');
          return toast('这是会员专属头像，开通会员才能用', '👑');
        }
        pickAva = b.dataset.a;
        $$('#avaGrid .ava-opt').forEach((x) => x.classList.toggle('on', x === b));
      };
    });
    $('#nickSave').onclick = () => {
      const v = inp.value.trim();
      if (!v) return toast('昵称不能为空', '✏️');
      if (!vip && VIP_AVATARS.includes(pickAva)) pickAva = S.avatar || '🐣';
      const avaChanged = pickAva !== (S.avatar || '🐣');
      S.nickname = v;
      S.avatar = pickAva;
      persist();
      closeSheet();
      const nb2 = $('#nickBtn');
      if (nb2) {
        nb2.innerHTML = `<span class="nk-t">${esc(S.nickname || '未命名')}</span>` + (vipOn() ? ' <span class="vip-mini">VIP</span>' : '');
        nb2.classList.toggle('vip-name', vipOn());
      }
      /* 头像/昵称同步到云端，好友和群里立刻看到新头像 */
      sbSync().catch(() => {});
      toast(avaChanged ? '昵称和头像已更新' : '昵称已更新', '✏️');
    };
  }

  function boot() {
    loadDB();
    /* 记住上次待的标签页：万一页面被微信/系统回收后重载，也回到原来那页，不会突然变回首页 */
    try {
      const lastTab = sessionStorage.getItem('kp_tab');
      if (lastTab === 'smoke' || lastTab === 'alcohol' || lastTab === 'fit' || lastTab === 'peki') tab = lastTab;
    } catch (e) {}
    /* 弹层刚打开/刚关闭的那一下，别让点击穿透到下面的按钮 */
    const sr = $('#sheetRoot');
    if (sr) sr.addEventListener('click', (e) => { if (uiBlocked()) { e.stopPropagation(); e.preventDefault(); } }, true);
    $('#pekiIco').innerHTML = QuitArt.pekiAvatar();
    const gl = $('#guestLogin'); if (gl) gl.onclick = guestEnter;
    renderLoginSocial();
    const acl = $('#acctLogin');
    if (acl) acl.addEventListener('click', () => openAcctLogin());
    $$('.tab').forEach((b) => b.addEventListener('click', () => {
      if (uiBlocked()) return;
      tab = b.dataset.tab;
      try { sessionStorage.setItem('kp_tab', tab); } catch (e) {}
      render(); window.scrollTo(0, 0);
    }));
    $('#nickBtn').addEventListener('click', openNickEdit);
    /* 佩奇社区进入按钮（三个群各自独立，事件委托） */
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest && e.target.closest('#commEnter');
      if (btn) { communityView(btn.dataset.mod || 'smoke'); }
    });
    $('#menuBtn').addEventListener('click', () => {
      const EN = (() => { try { return !!(window.KKI18N && window.KKI18N.lang && window.KKI18N.lang() === 'en'); } catch (e) { return false; } })();
      const isAndroid = /Android/i.test(navigator.userAgent);
      sheet(`<h3>${esc(S.nickname || '我')} 的菜单</h3>
        <p class="sheet-sub">分享给朋友，或管理当前账号</p>
        <div class="menu-list">
          <button class="menu-row" id="mFriends"><span>👥</span><div><b>游戏好友</b><small>搜昵称加好友，看对方坚持了多久</small></div></button>
          <button class="menu-row" id="mShare"><span>🔗</span><div><b>分享链接</b><small>复制网页链接或安装包链接</small></div></button>
          <button class="menu-row" id="mVip"><span>🎫</span><div><b>会员中心</b><small>${vipOn() ? '已开通 · 还剩 ' + vipLeftDays() + ' 天' : '购买会员开通'}</small></div></button>
          ${S.acct && !S.g ? `<button class="menu-row" id="mAccount"><span>🔑</span><div><b>我的账号</b><small>${LZ('管理账号 · 修改密码 · 注销', 'Manage account · Password · Delete')}</small></div></button>` : ''}
          ${!(S.acct && !S.g) ? `<button class="menu-row" id="mAccount"><span>🔑</span><div><b>我的账号</b><small>${LZ('管理账号 · 修改密码 · 注销', 'Manage account · Password · Delete')}</small></div></button>` : ''}
          ${new URLSearchParams(location.search).has('sync') ? `<button class="menu-row" id="mSync"><span>☁️</span><div><b>云同步</b><small>同步状态诊断（调试入口）</small></div></button>` : ''}
          ${S.acct ? '' : `<button class="menu-row" id="mRecCode"><span>🛟</span><div><b>存档找回码</b><small>${S.recCode ? esc(S.recCode) : '重装 / 换手机后凭码找回这份记录'}</small></div></button>`}
          <button class="menu-row" id="mContact"><span>✉️</span><div><b>联系我们</b><small>Zhangpeizhe333@gmail.com</small></div></button>
          <button class="menu-row" id="mLang"><span>🌐</span><div><b>${(() => { try { return window.KKI18N.names()[window.KKI18N.lang()] || '语言'; } catch (e) { return EN ? 'Language' : '语言'; } })()}</b><small>${(() => { try { return (window.KKI18N.lang() === 'zh' ? '15 种语言可选' : '15 languages'); } catch (e) { return EN ? 'English · Chinese' : '中文 · 英文'; } })()}</small></div></button>
          <button class="menu-row danger" id="mLogout"><span>🚪</span><div><b>退出登录</b><small>记录会保留，可重新登录</small></div></button>
        </div>`);
      $('#mShare').onclick = shareSheet;
      $('#mVip').onclick = vipSheet;
      const mac = $('#mAccount');
      if (mac) mac.onclick = () => { closeSheet(); setTimeout(accountSheet, 120); };
      const ms = $('#mSync');
      if (ms) ms.onclick = syncSheet;
      const mrc = $('#mRecCode');
      if (mrc) mrc.onclick = recCodeSheet;
      $('#mFriends').onclick = friendsSheet;
      $('#mContact').onclick = contactSheet;
      const ml = $('#mLang');
      if (ml && window.KKI18N) ml.onclick = () => KKI18N.sheet(sheet, closeSheet);
      $('#mLogout').onclick = logout;
    });
    $('#musicBtn').addEventListener('click', () => {
      if (!window.QuitMusic) return;
      const on = !QuitMusic.enabled();
      QuitMusic.setEnabled(on);
      if (on) QuitMusic.play(); else QuitMusic.stop();
      toast(on ? '音乐已开启' : '音乐已关闭', '🎵');
    });
    // 跨天刷新：只在这三种情况下动页面，平时不重建（重建会跳滚动位置、也容易误触）
    setInterval(() => {
      if (!S) return;
      if (tab === 'peki') { updatePekiBtns(); return; }
      if ($('.sheet-mask') || $('#woRoot') || $('#communityOv')) return;
      if (lastDay !== todayStr()) {
        lastDay = todayStr();
        const y = window.scrollY;
        render();
        window.scrollTo(0, y);
        return;
      }
      const cb = $('#clockBanner');
      if (cb) cb.textContent = clockText();
    }, 30000);
    // 佩奇按钮冷却倒计时
    setInterval(() => { if (S && tab === 'peki' && !$('.sheet-mask')) updatePekiBtns(); }, 1000);

    const cur = DB.current && DB.accounts[DB.current];
    if (cur) {
      S = fixSave(cur);
      enterApp();
      /* 启动时只落盘、不刷新时间戳：一旦在这里刷新，本机永远显得比云端「新」，
         云端有更新也永远拉不下来（多设备全都不同步的根因就在这） */
      localStorage.setItem(DB_KEY, JSON.stringify(DB));
    } else showLogin();
  }

  /* 首屏白屏兜底：脚本因网络/缓存未就绪时延迟重试，避免 boot 依赖缺失直接崩成空白页 */
  function safeBoot(tries) {
    try {
      if (typeof QuitArt === 'undefined' || typeof KKI18N === 'undefined') throw new Error('deps pending');
      boot();
    } catch (e) {
      if ((tries || 0) < 40) { setTimeout(function () { safeBoot((tries || 0) + 1); }, 100); }
      else { console.error('boot failed', e); }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { safeBoot(0); });
  else safeBoot(0);
})();
