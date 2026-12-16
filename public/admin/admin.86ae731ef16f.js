const $ = (s) => document.querySelector(s);
const notice = $('#notice');
const compactAdmin = matchMedia('(max-width: 860px)');
const compactDialogs = matchMedia('(max-width: 860px), (pointer: coarse) and (max-width: 1366px)');
// iOS can resize or pan only the visual viewport when its keyboard opens.
// Prevent a fixed panel from losing its composer or actions under the keyboard.
let viewportUpdate = 0;
function fitOpenAdminPanel() {
  if (viewportUpdate) return;
  viewportUpdate = requestAnimationFrame(() => {
    viewportUpdate = 0;
    const viewport = window.visualViewport;
    if (!viewport || !compactDialogs.matches ||
        !document.querySelector('.sponsor-record-dialog[open], .admin-ai-panel:not([hidden])')) return;
    const css = document.documentElement.style;
    css.setProperty('--admin-vv-height', `${viewport.height}px`);
    css.setProperty('--admin-vv-width', `${viewport.width}px`);
    css.setProperty('--admin-vv-top', `${viewport.offsetTop}px`);
    css.setProperty('--admin-vv-left', `${viewport.offsetLeft}px`);
    css.setProperty('--admin-vv-bottom', `${Math.max(0, innerHeight - viewport.height - viewport.offsetTop)}px`);
  });
}
window.visualViewport?.addEventListener('resize', fitOpenAdminPanel);
window.visualViewport?.addEventListener('scroll', fitOpenAdminPanel);
window.addEventListener('resize', fitOpenAdminPanel);
let noticeTimer, settingsDirty = false;
const panelMeta = {
  overview: ['工作台', '全站核心运行概览'],
  visits: ['流量访客', '访问趋势、地域设备分布与近期明细'],
  catalog: ['平台与品牌', '发卡平台架构分布与热门品牌商品规模'],
  sync: ['商品同步', '浏览器端手动同步与服务端采集批次记录'],
  ranking: ['店铺管理', '查看同步状态、管理店铺与排名'],
  sponsors: ['赞助推广', '生成一次性赞助授权码，查看有效期并管理投放'],
  settings: ['站点设置', '管理收藏、收录与开店入口'],
  security: ['安全设置', '管理密码与同步凭据'],
};
// 侧栏分组：同组页面在页头下方以页签切换，面板 key 与 URL hash 保持不变
const panelGroups = {
  overview: { label: '工作台', panels: ['overview'] },
  analytics: { label: '数据分析', panels: ['visits', 'catalog'] },
  shops: { label: '店铺与同步', panels: ['ranking', 'sync'] },
  sponsors: { label: '赞助推广', panels: ['sponsors'] },
  system: { label: '系统设置', panels: ['settings', 'security'] },
};
const panelTabLabels = { visits: '流量访客', catalog: '平台与品牌', ranking: '店铺管理', sync: '商品同步', settings: '站点设置', security: '安全设置' };
const groupOfPanel = key => Object.keys(panelGroups).find(group => panelGroups[group].panels.includes(key)) || 'overview';
function renderPanelTabs(group, key) {
  const tabs = $('#panelTabs'), { panels } = panelGroups[group];
  tabs.hidden = panels.length < 2;
  if (tabs.dataset.group === group) {
    for (const tab of tabs.children) {
      if (tab.dataset.panel === key) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    return;
  }
  tabs.dataset.group = group;
  tabs.replaceChildren(...(panels.length < 2 ? [] : panels.map(panel => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'panel-tab';
    tab.dataset.panel = panel;
    tab.textContent = panelTabLabels[panel];
    if (panel === key) tab.setAttribute('aria-current', 'page');
    return tab;
  })));
}
const panelLoaded = { overview: false, visits: false, catalog: false, sync: false, ranking: false, sponsors: false };
const pendingPanels = new Map();
let dashboardScope = 0;
let activePanel;
let visitRangeQuery = '';
let visitRequest;
let appliedVisitRange;

function message(text, error = false) { clearTimeout(noticeTimer); notice.textContent=text;notice.dataset.error=String(error);notice.hidden=false; if(!error) noticeTimer=setTimeout(()=>notice.hidden=true,4500); }
function ensurePanelData(key) {
  const loaders = { visits: loadVisits, catalog: loadCatalog, sync: loadSyncRuns, ranking: loadShops, sponsors: loadSponsors };
  if (loaders[key] && (key === 'sponsors' || !panelLoaded[key])) {
    loaders[key]().catch(err => message(err.message, true));
  }
}
function selectPanel(key, trigger) {
  const oldPanel = activePanel;
  if (!Object.hasOwn(panelMeta, key)) key = 'overview';
  if (key === oldPanel) {
    // Do not replace the focused tab, rewrite the hash or reload an already-shown panel.
    if (!$('#dashboard').hidden && !panelLoaded[key]) ensurePanelData(key);
    return;
  }
  activePanel = key;
  document.querySelectorAll('.admin-panel').forEach(panel => panel.hidden = panel.id !== `panel-${key}`);
  const group = groupOfPanel(key);
  document.querySelectorAll('.admin-nav-item').forEach(button => {
    if (button.dataset.group === group) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  renderPanelTabs(group, key);
  const groupLabel = panelGroups[group].label;
  $('#panelEyebrow').textContent = groupLabel === panelMeta[key][0] ? 'PRISM / 管理控制台' : groupLabel;
  $('#panelTitle').textContent = panelMeta[key][0];
  $('#panelDescription').textContent = panelMeta[key][1];
  history.replaceState(null, '', `#${key}`);
  if (!$('#dashboard').hidden) {
    if (compactAdmin.matches && oldPanel !== key) window.scrollTo({ top: 0, behavior: 'instant' });
    if (trigger?.matches('.panel-tab')) $('#panelTabs [aria-current="page"]')?.focus({ preventScroll: true });
    else if (compactAdmin.matches && trigger && !trigger.matches('.admin-nav-item')) $('#panelTitle').focus({ preventScroll: true });
    ensurePanelData(key);
  }
}
document.addEventListener('click', e => {
  const button = e.target.closest('[data-panel]');
  if (button) selectPanel(button.dataset.panel, button);
});
window.addEventListener('hashchange',()=>selectPanel(location.hash.slice(1)));
async function api(path,data,signal) {
  const options = { cache: 'no-store', signal };
  if (data !== undefined) {
    options.method = 'POST';
    if (data instanceof FormData) options.body = data;
    else {
      options.headers = { 'Content-Type': 'application/json' };
      options.body = JSON.stringify(data);
    }
  }
  const res = await fetch(path, options);
  const result = await res.json();
  if (!res.ok) throw Object.assign(new Error(result.error || '请求失败'), { code: result.code });
  return result;
}
// Share only a request that is still running; explicit refresh after settlement still goes to the server.
function onceWhilePending(key, action) {
  if (pendingPanels.has(key)) return pendingPanels.get(key);
  const scope = dashboardScope;
  const request = Promise.resolve().then(() => action(scope)).finally(() => {
    if (pendingPanels.get(key) === request) pendingPanels.delete(key);
  });
  pendingPanels.set(key, request);
  return request;
}
// Search/filter panels have one active read. Different filters or completed writes supersede it.
function latestPanelRead() {
  let current;
  const read = (path, apply, { fresh = false } = {}) => {
    if (!fresh && current?.path === path) return current.request;
    current?.controller.abort();
    const controller = new AbortController();
    const entry = { path, controller };
    current = entry;
    entry.request = api(path, undefined, controller.signal).then(data => {
      if (current === entry) return apply(data);
    }).catch(error => {
      if (current === entry && error.name !== 'AbortError') throw error;
    }).finally(() => {
      if (current === entry) current = undefined;
    });
    return entry.request;
  };
  read.cancel = () => {
    const removed = current;
    current = undefined;
    removed?.controller.abort();
  };
  return read;
}
const readShops = latestPanelRead();
const readSponsors = latestPanelRead();
const readOverview = latestPanelRead();
function resetDashboardReads() {
  dashboardScope += 1;
  activePanel = undefined;
  pendingPanels.clear();
  for (const key of Object.keys(panelLoaded)) panelLoaded[key] = false;
  for (const read of [readShops, readSponsors, readOverview]) read.cancel();
  resetVisits();
}
function submitForm(selector,action) {
  $(selector).addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,button=form.querySelector('button[type=submit]');if(button.disabled)return;const label=button.textContent;button.disabled=true;button.textContent='处理中…';form.setAttribute('aria-busy','true');try{await action(form);}catch(err){message(err.message,true);}finally{button.textContent=label;button.disabled=false;form.removeAttribute('aria-busy');}});
}
let page=1,pages=1,query='',listRequest=0;
function setDirty(value) {settingsDirty=value;$('#settingsSaveHint').textContent=value?'有未保存的修改':'设置已与服务器同步';}
async function loadSettings() {
  const data=await api('/api/control/settings'), f=$('#settingsForm');
  for(const k of ['favoritesEnabled','manualRankEnabled','submissionsEnabled'])f.elements[k].checked=data[k];
  f.elements.openStoreUrl.value=data.openStoreUrl; for(const key of ['catfk','16688','acg-faka','dujiaoka','other','unknown'])f.elements[`store_${key}`].value=data.openStoreUrls?.[key] || '';setDirty(false);updateMetrics(data);
  const af=$('#aiSettingsForm');
  if(af){af.elements.aiApiBase.value=data.aiApiBase || '';af.elements.aiModel.value=data.aiModel || '';af.elements.aiApiKey.value='';af.elements.clearAiApiKey.checked=false;syncAiKeyHint(!!data.aiApiKeyConfigured,!!data.aiReady);}
}
function syncAiKeyHint(configured,ready){const hint=$('#aiKeyHint');if(!hint)return;if(ready)hint.textContent='已启用：助手将优先调用该模型检索商品、店铺并回答问题。';else if(configured)hint.textContent='已保存 API Key，但接口地址或模型为空，模型尚未启用。';else hint.textContent='尚未配置 API Key，助手只使用内置规则回答。';}
function formatBjTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}
function fillRecentDays(days, todayStr) {
  const map = new Map((days || []).map(item => [
    item.day,
    {
      pageViews: Number(item.pageViews ?? item.page_views ?? 0),
      uniqueVisitors: Number(item.uniqueVisitors ?? item.unique_visitors ?? 0),
    },
  ]));
  const base = todayStr ? new Date(`${todayStr}T00:00:00Z`) : new Date(Date.now() + 8 * 3600000);
  const list = [];
  for (let i = 29; i >= 0; i--) {
    const day = new Date(base.getTime() - i * 86400000).toISOString().slice(0, 10);
    const entry = map.get(day);
    list.push({
      day,
      pageViews: entry?.pageViews || 0,
      uniqueVisitors: entry?.uniqueVisitors || 0,
      isToday: day === todayStr,
    });
  }
  return list;
}
function jumpToRanking({ filter = 'all', sync = 'all', stock = 'all', system = 'all' } = {}) {
  if ($('#searchInput')) $('#searchInput').value = '';
  query = '';
  if ($('#rankFilter')) $('#rankFilter').value = filter;
  if ($('#rankSyncFilter')) $('#rankSyncFilter').value = sync;
  if ($('#rankStockFilter')) $('#rankStockFilter').value = stock;
  if ($('#rankSystemFilter')) $('#rankSystemFilter').value = system;
  page = 1;
  // Only the chosen filter should load, including when ranking opens for the first time.
  selectPanel('ranking');
  loadShops().catch(err => message(err.message, true));
}
function renderMiniStats(container, items, extraClass = '') {
  if (!container) return;
  container.replaceChildren();
  for (const [label, value, sub] of items) {
    const chip = document.createElement('div');
    chip.className = extraClass ? `mini-stat ${extraClass}` : 'mini-stat';
    const k = document.createElement('small');
    k.textContent = label;
    const v = document.createElement('strong');
    v.textContent = value;
    chip.append(k, v);
    if (sub) {
      const subEl = document.createElement('span');
      subEl.className = 'mini-stat-sub';
      subEl.textContent = sub;
      chip.append(subEl);
    }
    container.append(chip);
  }
}
function renderTrendBars(container, days, todayStr) {
  if (!container) return;
  container.replaceChildren();
  const series = fillRecentDays(days || [], todayStr);
  const maxViews = Math.max(1, ...series.map(item => item.pageViews));
  for (const item of series) {
    const barWrap = document.createElement('div');
    barWrap.className = `trend-bar${item.isToday ? ' is-today' : ''}${item.pageViews === 0 ? ' is-zero' : ''}`;
    const tip = `${item.day}：实际 ${item.uniqueVisitors.toLocaleString()} 人（IP 去重） · ${item.pageViews.toLocaleString()} 次访问`;
    barWrap.title = tip;
    barWrap.setAttribute('aria-label', tip);
    const bar = document.createElement('span');
    bar.className = 'trend-bar-fill';
    const pct = item.pageViews > 0 ? Math.max(8, Math.round((item.pageViews / maxViews) * 100)) : 4;
    bar.style.height = `${pct}%`;
    const dayLabel = document.createElement('small');
    dayLabel.textContent = item.isToday ? '今' : item.day.slice(8);
    barWrap.append(bar, dayLabel);
    container.append(barWrap);
  }
}
function renderVisitLogs(logs) {
  const wrap = $('#visitRecentLogs');
  if (!wrap) return;
  wrap.replaceChildren();
  if (!logs || !logs.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = '所选日期内暂无访问明细';
    wrap.append(empty);
    return;
  }
  const table = document.createElement('table');
  table.className = 'visit-logs-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const title of ['访问时间（北京时间）', 'IP 地址', '地区', '设备终端']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = title;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const log of logs) {
    const tr = document.createElement('tr');
    const tdTime = document.createElement('td');
    tdTime.textContent = formatBjTime(log.visitedAt);
    const tdIp = document.createElement('td');
    const code = document.createElement('code');
    code.textContent = log.ip || 'unknown';
    tdIp.append(code);
    const tdLoc = document.createElement('td');
    tdLoc.textContent = log.location || '未知地区';
    const tdDev = document.createElement('td');
    tdDev.textContent = [log.device, log.os, log.browser].filter(Boolean).join(' · ') || '未知设备';
    tr.append(tdTime, tdIp, tdLoc, tdDev);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  wrap.append(table);
}

function renderCrawlerAccess(access) {
  const logs = $('#crawlerAccessLogs');
  const blocklist = $('#crawlerBlocklist');
  logs.replaceChildren();
  blocklist.replaceChildren();
  const showEmpty = (container, text) => {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = text;
    container.append(empty);
  };
  const blockButton = (ip, blocked) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary';
    button.textContent = blocked ? '解除拉黑' : '拉黑 IP';
    button.setAttribute('aria-label', `${button.textContent} ${ip}`);
    button.addEventListener('click', async () => {
      if (!blocked && !confirm(`拉黑 ${ip}？该 IP 上的所有客户端将无法访问公开页面和公开 API。`)) return;
      const scope = dashboardScope;
      button.disabled = true;
      try {
        await api('/api/control/crawler-block', { ip, blocked: !blocked });
        if (scope !== dashboardScope) return;
        await loadVisits(visitRequest?.query ?? visitRangeQuery, true);
        if (scope === dashboardScope) message(blocked ? `已解除 ${ip} 的手动拉黑，自动拦截仍生效` : `已手动拉黑 ${ip}`);
      } catch (err) {
        if (scope === dashboardScope) message(err.message, true);
      } finally {
        button.disabled = false;
      }
    });
    return button;
  };
  $('#crawlerBlocklistTitle').textContent = `手动 IP 黑名单（${access?.blocklist.length || 0}）`;
  if (!access?.available) {
    showEmpty(logs, '爬虫记录暂不可用，请先应用数据库迁移。');
    return;
  }
  if (!access.logs.length) {
    showEmpty(logs, '所选日期内暂无爬虫访问或拦截记录');
  } else {
    const table = document.createElement('table');
    table.className = 'visit-logs-table';
    const head = table.createTHead().insertRow();
    for (const title of ['访问时间（北京时间）', 'IP 地址', '请求', '客户端标识', '处理结果', '操作']) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = title;
      head.append(cell);
    }
    const body = table.createTBody();
    for (const log of access.logs) {
      const row = body.insertRow();
      row.insertCell().textContent = formatBjTime(log.visitedAt);
      const ipCell = row.insertCell();
      if (log.ip) {
        const ipCode = document.createElement('code');
        ipCode.textContent = log.ip;
        ipCell.append(ipCode);
      } else {
        ipCell.textContent = '未知 IP';
      }
      row.insertCell().textContent = `${log.method} ${log.path}`;
      const agent = row.insertCell();
      agent.className = 'crawler-agent';
      agent.textContent = log.userAgent || '未提供';
      row.insertCell().textContent = log.blocked ? '已拦截（500）' : '未拦截';
      const action = row.insertCell();
      if (log.ip) action.append(blockButton(log.ip, log.isBlocked));
    }
    logs.append(table);
  }
  if (!access.blocklist.length) showEmpty(blocklist, '暂无手动拉黑的 IP');
  for (const entry of access.blocklist) {
    const row = document.createElement('div');
    row.className = 'visit-row';
    const label = document.createElement('span');
    label.textContent = `${entry.ip} · ${formatBjTime(entry.blockedAt)}`;
    row.append(label, blockButton(entry.ip, true));
    blocklist.append(row);
  }
}
function renderBreakdownRow({ label, countText, ratio, tone = 'indigo', subText = '', onClick }) {
  const row = document.createElement(onClick ? 'button' : 'div');
  if (onClick) row.type = 'button';
  row.className = `breakdown-row tone-${tone}${onClick ? ' is-clickable' : ''}`;
  const head = document.createElement('div');
  head.className = 'breakdown-head';
  const nameEl = document.createElement('span');
  nameEl.className = 'breakdown-label';
  nameEl.textContent = label;
  const valEl = document.createElement('strong');
  valEl.className = 'breakdown-value';
  valEl.textContent = countText;
  head.append(nameEl, valEl);
  const track = document.createElement('div');
  track.className = 'breakdown-track';
  const fill = document.createElement('span');
  fill.className = 'breakdown-fill';
  fill.style.width = `${Math.max(ratio > 0 ? 3 : 0, Math.min(100, ratio))}%`;
  track.append(fill);
  row.append(head, track);
  if (subText) {
    const sub = document.createElement('small');
    sub.className = 'breakdown-sub';
    sub.textContent = subText;
    row.append(sub);
  }
  if (onClick) row.addEventListener('click', onClick);
  return row;
}
function renderShareBreakdown(container, items, total, tone, emptyText) {
  if (!container) return;
  container.replaceChildren();
  if (!items || !items.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = emptyText;
    container.append(empty);
    return;
  }
  const denom = Math.max(1, total || items.reduce((s, i) => s + Number(i.count || 0), 0));
  for (const item of items) {
    const count = Number(item.count || 0);
    const pct = Math.round((count / denom) * 1000) / 10;
    const hasUv = item.uniqueVisitors !== undefined && item.uniqueVisitors !== null;
    const uvText = hasUv ? `${Number(item.uniqueVisitors || 0).toLocaleString()} 人 · ` : '';
    container.append(renderBreakdownRow({
      label: item.label,
      countText: `${uvText}${count.toLocaleString()} 次 (${pct}%)`,
      ratio: pct,
      tone,
    }));
  }
}
function renderVisitsPanel(visits) {
  const todayViews = Number(visits?.todayViews || 0);
  const yesterdayViews = Number(visits?.yesterdayViews || 0);
  const last7 = Number(visits?.last7DaysViews || 0);
  const last30 = Number(visits?.last30DaysViews || 0);
  const avg = Number(visits?.avgDailyViews || 0);
  const peakText = visits?.peakDay ? `${visits.peakDay.day.slice(5)} (${Number(visits.peakDay.pageViews).toLocaleString()})` : '—';

  const todayVisitors = Number(visits?.todayVisitors || 0);
  const yesterdayVisitors = Number(visits?.yesterdayVisitors || 0);
  const last7Visitors = Number(visits?.last7DaysVisitors || 0);
  const last30Visitors = Number(visits?.last30DaysVisitors || 0);
  const avgVisitors = Number(visits?.avgDailyVisitors || 0);
  const peakVisitorsText = visits?.peakVisitorsDay
    ? `${visits.peakVisitorsDay.day.slice(5)} (${Number(visits.peakVisitorsDay.uniqueVisitors).toLocaleString()} 人)`
    : '—';

  renderMiniStats($('#visitUniqueStats'), [
    ['今日实际访客', `${todayVisitors.toLocaleString()} 人`, `访问 ${todayViews.toLocaleString()} 次`],
    ['昨日实际访客', `${yesterdayVisitors.toLocaleString()} 人`, `访问 ${yesterdayViews.toLocaleString()} 次`],
    ['近 7 天实际访客', `${last7Visitors.toLocaleString()} 人`, `累计访问 ${last7.toLocaleString()} 次`],
    ['近 30 天实际访客', `${last30Visitors.toLocaleString()} 人`, `累计访问 ${last30.toLocaleString()} 次`],
  ], 'is-uv');

  const summaryStrip = $('#visitSummaryStats');
  if (summaryStrip) {
    summaryStrip.replaceChildren();
    for (const [label, value] of [
      ['日均实访', `${avgVisitors.toLocaleString()} 人`],
      ['日均访问', `${avg.toLocaleString()} 次`],
      ['实访峰值', peakVisitorsText],
      ['访问峰值', peakText],
    ]) {
      const item = document.createElement('span');
      const k = document.createElement('span');
      k.textContent = `${label}：`;
      const v = document.createElement('strong');
      v.textContent = value;
      item.append(k, v);
      summaryStrip.append(item);
    }
  }

  renderTrendBars($('#visitTrendChart'), visits?.days || [], visits?.today);

  const sampleTotal = Number(visits?.sampleTotal || 0);
  const uniqueIpCount = Number(visits?.uniqueIpCount || 0);
  const { from, to } = visits.insightRange;
  $('#visitRangeStatus').textContent = `当前范围：${from === to ? from : `${from} 至 ${to}`}`;
  $('#visitSampleHint').textContent = `${sampleTotal.toLocaleString()} 条访问日志 · ${uniqueIpCount.toLocaleString()} 个独立 IP · 占比按访问次数计算`;
  renderShareBreakdown($('#visitGeoBreakdown'), visits?.geoBreakdown || [], sampleTotal, 'indigo', '暂无来访地区数据');
  renderShareBreakdown($('#visitDeviceBreakdown'), visits?.deviceBreakdown || [], sampleTotal, 'emerald', '暂无设备终端数据');

  const browserEl = $('#visitBrowserBreakdown');
  if (browserEl) {
    browserEl.replaceChildren();
    for (const item of visits?.browserBreakdown || []) {
      const chip = document.createElement('span');
      chip.className = 'sub-chip';
      const uv = Number(item.uniqueVisitors || 0);
      chip.textContent = `${item.label} · ${uv.toLocaleString()} 人 / ${Number(item.count || 0).toLocaleString()} 次`;
      browserEl.append(chip);
    }
  }

  renderVisitLogs(visits?.recentLogs || []);
  $('#visitLogsHint').textContent = `显示 ${(visits.recentLogs?.length || 0).toLocaleString()} / ${sampleTotal.toLocaleString()} 条 · 按时间倒序，最多 50 条`;
  renderCrawlerAccess(visits.crawlerAccess);

  const list = $('#visitHistory');
  if (list) {
    list.replaceChildren();
    const rawDays = visits?.days || [];
    if (!rawDays.length) {
      list.textContent = '暂无按日访问计数';
    } else {
      for (const item of rawDays) {
        const row = document.createElement('div');
        row.className = 'visit-row';
        const day = document.createElement('span');
        day.textContent = item.day;
        const count = document.createElement('strong');
        const uv = Number(item.uniqueVisitors ?? item.unique_visitors ?? 0);
        const pv = Number(item.pageViews ?? item.page_views ?? 0);
        count.textContent = `实际 ${uv.toLocaleString()} 人 · ${pv.toLocaleString()} 次`;
        row.append(day, count);
        list.append(row);
      }
    }
  }
}
function renderCatalogPanel(data) {
  const totalShops = Number(data?.totalShops || 0);
  const catalog = data?.catalog || {};
  const minPrice = catalog.minPrice != null ? `¥${catalog.minPrice}` : '—';
  const avgPrice = catalog.avgMinPrice != null ? `¥${catalog.avgMinPrice}` : '—';

  renderMiniStats($('#catalogSummaryStats'), [
    ['聚合规格组', `${Number(catalog.groupCount || 0).toLocaleString()} 组`],
    ['在售商品报价', `${Number(catalog.offerCount || 0).toLocaleString()} 条`],
    ['低库存规格', `${Number(catalog.lowStockGroups || 0).toLocaleString()} 组`],
    ['最低参考价 / 均价', `${minPrice} / ${avgPrice}`],
  ]);

  const systemEl = $('#systemBreakdown');
  if (systemEl) {
    systemEl.replaceChildren();
    const systems = data?.systems || [];
    if (!systems.length) {
      systemEl.textContent = '暂无平台分布数据';
    } else {
      const denom = Math.max(1, totalShops);
      for (const sys of systems) {
        const pct = totalShops > 0 ? Math.round((sys.shopCount / denom) * 1000) / 10 : 0;
        systemEl.append(renderBreakdownRow({
          label: sys.label || sys.systemType,
          countText: `${Number(sys.shopCount || 0).toLocaleString()} 家 (${pct}%)`,
          ratio: pct,
          tone: 'indigo',
          subText: `有货 ${Number(sys.inStockCount || 0)} 家 · 商品 ${Number(sys.productCount || 0).toLocaleString()} 件`,
          onClick: () => jumpToRanking({ system: sys.systemType }),
        }));
      }
    }
  }

  const brandEl = $('#brandBreakdown');
  if (brandEl) {
    brandEl.replaceChildren();
    const brands = catalog.brands || [];
    if (!brands.length) {
      brandEl.textContent = '暂无已聚合商品品牌数据';
    } else {
      const maxOffers = Math.max(1, ...brands.map(b => Number(b.offerCount || 0)));
      for (const b of brands) {
        const ratio = Math.round((Number(b.offerCount || 0) / maxOffers) * 100);
        const priceTip = b.minPrice != null ? ` · 最低 ¥${b.minPrice}` : '';
        brandEl.append(renderBreakdownRow({
          label: b.brand,
          countText: `${Number(b.offerCount || 0).toLocaleString()} 条报价`,
          ratio,
          tone: 'emerald',
          subText: `${Number(b.groupCount || 0).toLocaleString()} 个规格组${priceTip}`,
        }));
      }
    }
  }
}
function renderSyncRunsPanel(data) {
  const runsEl = $('#recentSyncRuns');
  if (!runsEl) return;
  runsEl.replaceChildren();
  const runs = data?.recentSyncs || [];
  if (!runs.length) {
    runsEl.textContent = '暂无服务端采集批次记录（可使用上方浏览器端同步工具更新商品）';
    return;
  }
  for (const run of runs) {
    const item = document.createElement('div');
    item.className = 'sync-run-item';
    const left = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${run.triggerSource === 'cron' ? '定时调度' : '手动触发'} · ${formatBjTime(run.createdAt)}`;
    const detail = document.createElement('small');
    detail.textContent = `处理 ${run.processedCount} 家 · 未变更跳过 ${run.skippedUnchanged} · 更新 ${run.updatedCount} · 失败 ${run.failedCount}`;
    left.append(title, detail);
    const badge = document.createElement('span');
    badge.className = `run-badge ${run.failedCount > 0 ? 'has-error' : 'is-ok'}`;
    badge.textContent = `写入 ~${Number(run.estimatedD1Writes || 0).toLocaleString()} 行`;
    item.append(left, badge);
    runsEl.append(item);
  }
}
function renderOverview(data) {
  const visits = data.visits || {};
  const todayViews = Number(visits.todayViews || 0);
  const yesterdayViews = Number(visits.yesterdayViews || 0);
  const last7 = Number(visits.last7DaysViews || 0);
  const last30 = Number(visits.last30DaysViews || 0);
  const avg = Number(visits.avgDailyViews || 0);
  const todayVisitors = Number(visits.todayVisitors || 0);
  const yesterdayVisitors = Number(visits.yesterdayVisitors || 0);
  const last7Visitors = Number(visits.last7DaysVisitors || 0);
  const last30Visitors = Number(visits.last30DaysVisitors || 0);
  const avgVisitors = Number(visits.avgDailyVisitors || 0);
  const diff = todayViews - yesterdayViews;
  const diffText = diff === 0 ? '与昨日持平' : (diff > 0 ? `较昨日 +${diff.toLocaleString()}` : `较昨日 ${diff.toLocaleString()}`);

  $('#metricVisits').textContent = todayViews.toLocaleString();
  if ($('#metricVisitsSub')) $('#metricVisitsSub').textContent = `实访 ${todayVisitors.toLocaleString()} 人 · 昨日 ${yesterdayViews.toLocaleString()} 次（${diffText}）`;
  if ($('#metricVisits30d')) $('#metricVisits30d').textContent = last30.toLocaleString();
  if ($('#metricVisits30dSub')) {
    const peakText = visits.peakDay ? ` · 峰值 ${visits.peakDay.day.slice(5)}` : '';
    $('#metricVisits30dSub').textContent = `实访 ${last30Visitors.toLocaleString()} 人 · 7 日 ${last7.toLocaleString()} 次${peakText}`;
  }

  renderMiniStats($('#overviewVisitStats'), [
    ['今日', `${todayViews.toLocaleString()} 次`, `实访 ${todayVisitors.toLocaleString()} 人`],
    ['近 7 天', `${last7.toLocaleString()} 次`, `实访 ${last7Visitors.toLocaleString()} 人`],
    ['近 30 天', `${last30.toLocaleString()} 次`, `实访 ${last30Visitors.toLocaleString()} 人`],
    ['有记录日均', `${avg.toLocaleString()} 次`, `日均 ${avgVisitors.toLocaleString()} 人`],
  ]);
  renderTrendBars($('#overviewVisitChart'), visits.days || [], visits.today);

  const shops = data.shops || {};
  const totalShops = Number(shops.total || 0);
  const catalog = data.catalog || {};

  $('#metricShops').textContent = totalShops.toLocaleString();
  if ($('#metricShopsSub')) {
    $('#metricShopsSub').textContent = `有货 ${Number(shops.inStock || 0).toLocaleString()} 家 · 近7日 +${Number(shops.added7d || 0)} ↗`;
  }
  if ($('#metricGroups')) {
    $('#metricGroups').textContent = `${Number(catalog.groupCount || 0).toLocaleString()} 组`;
  }
  if ($('#metricGroupsSub')) {
    const minP = catalog.minPrice != null ? `最低 ¥${catalog.minPrice}` : '暂无价格';
    $('#metricGroupsSub').textContent = `${Number(catalog.offerCount || 0).toLocaleString()} 报价 · ${minP}`;
  }
  if ($('#metricSyncHealth')) {
    $('#metricSyncHealth').textContent = `${Number(shops.healthRate || 0)}%`;
  }
  if ($('#metricSyncHealthSub')) {
    $('#metricSyncHealthSub').textContent = `异常 ${Number(shops.error || 0)} · 24h同步 ${Number(shops.synced24h || 0)} ↗`;
  }
  if ($('#metricIntegrationCodes')) {
    const withCode = Number(shops.withCode || 0);
    const pct = totalShops > 0 ? Math.round((withCode / totalShops) * 1000) / 10 : 0;
    $('#metricIntegrationCodes').textContent = `${withCode.toLocaleString()} 家`;
    if ($('#metricIntegrationCodesSub')) $('#metricIntegrationCodesSub').textContent = `占比 ${pct}% · 点此筛选 ↗`;
  }

  const syncEl = $('#syncBreakdown');
  if (syncEl) {
    syncEl.replaceChildren();
    const denom = Math.max(1, totalShops);
    const states = [
      { key: 'ready', label: '同步正常', count: Number(shops.ready || 0), tone: 'emerald' },
      { key: 'pending', label: '待同步', count: Number(shops.pending || 0), tone: 'amber' },
      { key: 'error', label: '同步异常', count: Number(shops.error || 0), tone: 'rose' },
      { key: 'manual', label: '待适配 / 人工', count: Number(shops.manual || 0), tone: 'slate' },
      { key: 'never', label: '从未同步过', count: Number(shops.neverSynced || 0), tone: 'amber' },
    ];
    for (const item of states) {
      const pct = totalShops > 0 ? Math.round((item.count / denom) * 1000) / 10 : 0;
      syncEl.append(renderBreakdownRow({
        label: item.label,
        countText: `${item.count.toLocaleString()} 家 (${pct}%)`,
        ratio: pct,
        tone: item.tone,
        onClick: () => jumpToRanking({ sync: item.key }),
      }));
    }
  }

  const stockEl = $('#stockBreakdown');
  if (stockEl) {
    stockEl.replaceChildren();
    const chips = [
      { label: `有在售商品 ${Number(shops.inStock || 0)} 家`, onClick: () => jumpToRanking({ stock: 'in-stock' }), tone: 'emerald' },
      { label: `空店（0 商品）${Number(shops.empty || 0)} 家`, onClick: () => jumpToRanking({ stock: 'empty' }), tone: 'rose' },
      { label: `自动采集支持 ${Number(shops.syncSupported || 0)} 家`, tone: 'indigo' },
      { label: `累计店铺商品 ${Number(shops.totalShopProducts || 0)} 件`, tone: 'slate' },
    ];
    for (const chip of chips) {
      const btn = document.createElement(chip.onClick ? 'button' : 'span');
      if (chip.onClick) {
        btn.type = 'button';
        btn.addEventListener('click', chip.onClick);
      }
      btn.className = `sub-chip tone-${chip.tone}${chip.onClick ? ' is-clickable' : ''}`;
      btn.textContent = chip.label;
      stockEl.append(btn);
    }
  }
}
function loadOverview(options) {
  return readOverview('/api/control/overview?lite=1', data => {
    renderOverview(data);
    panelLoaded.overview = true;
  }, options).catch(error => {
    $('#metricVisits').textContent = '暂不可用';
    throw error;
  });
}
function setVisitsBusy(busy) {
  const form = $('#visitRangeForm');
  form.querySelector('button[type=submit]').disabled = $('#refreshVisits').disabled = busy;
  if (busy) form.setAttribute('aria-busy', 'true');
  else form.removeAttribute('aria-busy');
}
function resetVisits() {
  const previous = visitRequest;
  visitRequest = undefined;
  previous?.controller.abort();
  visitRangeQuery = '';
  appliedVisitRange = undefined;
  setVisitsBusy(false);
  const form = $('#visitRangeForm');
  form.reset();
  const custom = $('#visitCustomRange');
  custom.hidden = custom.disabled = true;
  form.elements.from.removeAttribute('max');
  form.elements.to.removeAttribute('max');
  // Password changes show the dashboard again without reloading the page.
  // Clear the previous session's report, including IP logs, rather than just hiding it.
  for (const id of ['visitUniqueStats', 'visitSummaryStats', 'visitTrendChart', 'visitBrowserBreakdown', 'crawlerBlocklist']) {
    $('#' + id).replaceChildren();
  }
  for (const id of ['visitHistory', 'visitGeoBreakdown', 'visitDeviceBreakdown', 'visitRecentLogs', 'crawlerAccessLogs']) {
    $('#' + id).textContent = '正在加载…';
  }
  $('#visitRangeStatus').textContent = '正在加载日期范围…';
  $('#visitSampleHint').textContent = '按筛选范围内的访问日志聚合';
  $('#visitLogsHint').textContent = '按访问时间倒序展示筛选范围内的最新 50 条';
  $('#crawlerBlocklistTitle').textContent = '手动 IP 黑名单';
}
function loadVisits(query = visitRangeQuery,
                    fresh = false) {
  // A repeated tab click must not replace a pending custom range with the default range.
  if (!fresh && visitRequest) return visitRequest.promise;
  const previous = visitRequest;
  const entry = { query, controller: new AbortController() };
  visitRequest = entry;
  previous?.controller.abort();
  setVisitsBusy(true);
  entry.promise = api(`/api/control/visits${query ? `?${query}` : ''}`, undefined, entry.controller.signal).then(data => {
    // A completed response can race cancellation; only the current request may render or release the controls.
    if (visitRequest !== entry) return false;
    renderVisitsPanel(data);
    visitRangeQuery = query;
    appliedVisitRange = data.insightRange;
    const form = $('#visitRangeForm');
    form.elements.from.max = form.elements.to.max = data.today;
    panelLoaded.visits = true;
    return true;
  }).catch(error => {
    if (visitRequest === entry && error.name !== 'AbortError') throw error;
    return false;
  }).finally(() => {
    if (visitRequest !== entry) return;
    visitRequest = undefined;
    setVisitsBusy(false);
  });
  return entry.promise;
}
function loadCatalog() {
  return onceWhilePending('catalog', async scope => {
    const data = await api('/api/control/catalog');
    if (scope !== dashboardScope) return;
    renderCatalogPanel(data);
    panelLoaded.catalog = true;
  });
}
function loadSyncRuns() {
  return onceWhilePending('sync', async scope => {
    const data = await api('/api/control/sync-runs');
    if (scope !== dashboardScope) return;
    renderSyncRunsPanel(data);
    panelLoaded.sync = true;
  });
}
function updateMetrics(data) {
  if ($('#metricFavorites')) $('#metricFavorites').textContent = data.favoritesEnabled ? '已开启' : '已关闭';
  if ($('#metricSubmissions')) $('#metricSubmissions').textContent = data.submissionsEnabled ? '接受提交' : '暂停收录';
}
$('#settingsForm').addEventListener('input',()=>setDirty(true));
window.addEventListener('beforeunload',e=>{if(settingsDirty){e.preventDefault();e.returnValue='';}});
function formatPriceNum(value) {
 const num = Number(value);
 return Number.isFinite(num) ? num.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1') : '0';
}
function formatMoneyText(value) {
 const text = String(value ?? '').trim();
 if (!text) return '—';
 return /^\d+(\.\d+)?$/.test(text) ? `¥${Number(text).toLocaleString()}` : text.replace(/^￥/, '¥');
}
// The compact listing reuses the real crawler filters and the same ranking select.
const shopRanking = $('#panel-ranking .ranking-card');
const shopFilters = shopRanking.querySelector('.rank-filters');
const shopStats = $('#rankSummaryStats');
const shopSearch = $('#searchInput');
const desktopShopSearchHint = shopSearch.placeholder;
const shopSortLabel = $('#rankSort').closest('label');
const shopSortSlot = document.createComment('desktop ranking sort');
shopSortLabel.before(shopSortSlot);
shopFilters.id = 'rankFilterPanel';
const compactShopButton = (label, controls, className) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.setAttribute('aria-controls', controls);
  button.setAttribute('aria-expanded', 'false');
  return button;
};
const compactFilter = compactShopButton('筛选', shopFilters.id, 'rank-filter-trigger');
const shopResultCount = compactShopButton('匹配店铺', shopStats.id, 'rank-mobile-count');
const compactRankMeta = document.createElement('div');
compactRankMeta.className = 'rank-mobile-meta';
compactRankMeta.append(shopResultCount);
shopRanking.querySelector('.rank-search').append(compactFilter);
shopStats.before(compactRankMeta);
const mobileSortLabels = ['人工排名优先', '前台当前排名', '最近同步优先', '最久未同步优先', '收藏数优先', '销量优先', '商品数从多到少', '商品数从少到多', '最新收录优先', '同步失败优先'];
const desktopSortLabels = [...$('#rankSort').options].map(option => option.text);
let compactFiltersOpen = false;
let compactStatsOpen = false;
function syncCompactShops() {
  const compact = compactAdmin.matches;
  compactFilter.hidden = !compact;
  shopSearch.placeholder = compact ? '店名 / 网址 / 对接码' : desktopShopSearchHint;
  compactRankMeta.hidden = !compact;
  shopFilters.hidden = compact && !compactFiltersOpen;
  shopStats.hidden = compact && !compactStatsOpen;
  compactFilter.setAttribute('aria-expanded', String(compactFiltersOpen));
  shopResultCount.setAttribute('aria-expanded', String(compactStatsOpen));
  if (compact && shopSortLabel.parentNode !== compactRankMeta) compactRankMeta.append(shopSortLabel);
  else if (!compact && shopSortLabel.parentNode !== shopFilters) shopSortSlot.after(shopSortLabel);
  [...$('#rankSort').options].forEach((option, i) => { option.text = (compact ? mobileSortLabels : desktopSortLabels)[i] || option.text; });
  for (const element of shopRanking.querySelectorAll('[data-compact-shop]')) element.hidden = !compact;
}
compactFilter.addEventListener('click', () => { compactFiltersOpen = !compactFiltersOpen; syncCompactShops(); });
shopResultCount.addEventListener('click', () => { compactStatsOpen = !compactStatsOpen; syncCompactShops(); });
compactAdmin.addEventListener('change', syncCompactShops);
syncCompactShops();

function compactShopOnly(node) {
  node.dataset.compactShop = '';
  node.hidden = !compactAdmin.matches;
  return node;
}
const shortSyncDate = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', month:'numeric', day:'numeric' });
const shortSyncTime = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', hour:'2-digit', minute:'2-digit', hour12:false });
function formatShopCompactSync(date) {
  if (!date || !Number.isFinite(date.getTime())) return '尚未同步';
  const day = shortSyncDate.format(date);
  return '最近同步 ' + (day === shortSyncDate.format(new Date()) ? '' : day + ' ') + shortSyncTime.format(date);
}

let shopEditorSequence = 0;
function shopRow(shop) {
 const row=document.createElement('article'); row.className='rank-row';
 const main=document.createElement('div'); main.className='shop-manage-main';
 const identity=document.createElement('div'); identity.className='shop-manage-identity';
 const avatar=document.createElement('span'); avatar.className='shop-manage-avatar'; avatar.textContent=(shop.shopName || '店').trim().slice(0,1);
 const info=document.createElement('div'); info.className='rank-row-info';
 const titleLine=document.createElement('div'); titleLine.className='shop-title-line';
 const name=document.createElement('strong'); name.textContent=shop.shopName;
 const badges=document.createElement('div'); badges.className='shop-badge-list';
 const sysLabel=({ldxp:'联动小铺',catfk:'云猫寄售','16688':'16688','acg-faka':'二次元发卡',dujiaoka:'独角数卡',other:'其它平台',unknown:'自建站'})[shop.systemType];
 const offerStats=shop.offerStats || {};
 const syncLabel=({ready:'同步正常',pending:'待同步',error:'同步异常',manual:'待适配',never:'尚未同步'})[shop.syncState]||'状态未知';
 row.dataset.syncTone=({ready:'good',error:'danger',pending:'warn',manual:'warn'})[shop.syncState]||'neutral';
 const compactStatus=compactShopOnly(document.createElement('span'));compactStatus.className='shop-compact-status';compactStatus.textContent=syncLabel;
 const chips=[
  {text:`前台 #${shop.rank||'—'}`},
  ...(shop.manualRank?[{text:`人工 #${shop.manualRank}`,tone:'accent'}]:[]),
  ...(shop.integrationCode?[{text:`对接码 ${shop.integrationCode}`,tone:'price'}]:[]),
  ...(Number(shop.consecutiveFailures||0)>0?[{text:`连续失败 ${shop.consecutiveFailures} 次`,tone:'danger'}]:[]),
  ...(Number(shop.staleDays||0)>0?[{text:`连续无货 ${shop.staleDays} 天`,tone:'warn'}]:[]),
 ];
 for(const chip of chips){const item=document.createElement('span');item.textContent=chip.text;if(chip.tone)item.className=`stat-chip-${chip.tone}`;badges.append(item);}
 titleLine.append(name,compactStatus,badges);
 const metaParts=[
  ...(sysLabel?[sysLabel]:[]),
  `${Number(shop.productCount||0).toLocaleString()} 件商品`,
  `★ ${Number(shop.favoriteCount||0).toLocaleString()} 收藏`,
  ...(shop.salesCount!=null&&Number(shop.salesCount)>0?[`销量 ${Number(shop.salesCount).toLocaleString()}`]:[]),
  ...(shop.depositMoney!=null&&String(shop.depositMoney).trim()&&String(shop.depositMoney).trim()!=='0'?[`保证金 ${formatMoneyText(shop.depositMoney)}`]:[]),
  ...(offerStats.minPrice!=null?[`最低 ¥${formatPriceNum(offerStats.minPrice)}`]:[]),
  ...(Number(offerStats.brandCount||0)>0?[`${offerStats.brandCount} 个品牌`]:[]),
 ];
 const metaLine=document.createElement('div'); metaLine.className='shop-meta-line'; metaLine.textContent=metaParts.join(' · ');
 const date=shop.lastSyncedAt?new Date(shop.lastSyncedAt):null;const sync=document.createElement('small');sync.textContent=`最近同步 ${date&&!Number.isNaN(date.getTime())?date.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'尚未同步'} · ${({ready:'正常',pending:'待同步',error:'同步异常',manual:'待适配'})[shop.syncState]||'未知'}`;
 sync.className='shop-desktop-sync';
 const compactMeta=compactShopOnly(document.createElement('div'));compactMeta.className='shop-compact-meta';
 compactMeta.textContent=[sysLabel==='自建站'?'第三方自建站':sysLabel, `${Number(shop.productCount||0).toLocaleString()} 件商品`, formatShopCompactSync(date)].filter(Boolean).join(' · ');
 info.append(titleLine,metaLine,sync,compactMeta);identity.append(avatar,info);
 const actions=document.createElement('div');actions.className='shop-manage-actions';
 const open=document.createElement('a');try{const u=new URL(shop.shopUrl);if(['http:','https:'].includes(u.protocol)){open.href=u.href;open.target='_blank';open.rel='noopener noreferrer';open.textContent='访问店铺 ↗';actions.append(open);}}catch{}
 const edit=document.createElement('button');edit.type='button';edit.className='shop-edit-trigger';edit.textContent='管理';edit.setAttribute('aria-label',`管理${shop.shopName}`);actions.append(edit);
 const panel=document.createElement('div');panel.className='shop-editor';panel.hidden=true;
 panel.id = `shop-editor-${++shopEditorSequence}`;
 edit.setAttribute('aria-controls', panel.id);
 let editor;
 function buildEditor() {
  const title=document.createElement('div');title.className='shop-editor-title';title.textContent='店铺运行档案与设置';title.tabIndex=-1;
  const detailGrid=document.createElement('div');detailGrid.className='shop-detail-grid';
  const offerText=Number(offerStats.offerCount||0)>0?`${Number(offerStats.offerCount).toLocaleString()} 条报价 · ${Number(offerStats.brandCount||0)} 品牌 · 低库存 ${Number(offerStats.lowStockCount||0)}`:'暂无在售报价';
  const priceText=offerStats.minPrice!=null?`¥${formatPriceNum(offerStats.minPrice)} ~ ¥${formatPriceNum(offerStats.maxPrice)}（均价 ¥${formatPriceNum(offerStats.avgPrice)}）`:'暂无报价区间';
  const visibilityText=`销量 ${shop.salesVisible===false?'隐藏':(shop.salesCount!=null?Number(shop.salesCount).toLocaleString():'未披露')} · 保证金 ${shop.depositVisible===false?'隐藏':(shop.depositMoney!=null&&String(shop.depositMoney).trim()?formatMoneyText(shop.depositMoney):'未披露')}`;
  const detailItems=[
   ['前台 / 人工排名', `前台 #${shop.rank || '—'} · 人工 #${shop.manualRank || '—'}`, true],
   ['最近同步', `${syncLabel} · ${date && Number.isFinite(date.getTime()) ? formatBjTime(shop.lastSyncedAt) : '尚未同步'}`, true],
   ['收录时间',formatBjTime(shop.createdAt)],
   ['下次计划同步',shop.nextSyncAt?formatBjTime(shop.nextSyncAt):'随定时批次调度'],
   ['销量与保证金',visibilityText],
   ['在售报价概览',offerText],
   ['价格区间与均价',priceText],
   ['健康状态与 ID',`失败 ${Number(shop.consecutiveFailures||0)} 次 · 无货 ${Number(shop.staleDays||0)} 天 · ID ${shop.id}`],
  ];
  for(const [k,v,mobileOnly] of detailItems){const cell=document.createElement('div');cell.className='shop-detail-item';if(mobileOnly)compactShopOnly(cell);const label=document.createElement('small');label.textContent=k;const val=document.createElement('span');val.textContent=v;cell.append(label,val);detailGrid.append(cell);}
  let errorBanner=null;
  if(shop.lastError){errorBanner=document.createElement('div');errorBanner.className='shop-error-banner';errorBanner.textContent=`最近同步报错：${shop.lastError}`;}
  const form=document.createElement('form');form.className='shop-editor-form';
  function field(label,type,value,placeholder){const wrap=document.createElement('label');wrap.textContent=label;const input=document.createElement('input');input.type=type;input.value=value;input.placeholder=placeholder||'';wrap.append(input);return [wrap,input];}
  const [rankLabel,rank]=field('人工排名','number',shop.manualRank??'','自然排名');rank.min='1';rank.max='1000000';
  const [codeLabel,code]=field('分销码 / 对接码','text',shop.integrationCode||'','未填写');code.maxLength=128;
  const [countLabel,count]=field('收藏数量','number',shop.favoriteCount??0,'');count.min='0';count.max='1000000000';count.required=true;
  const help=document.createElement('p');help.className='shop-editor-help';help.textContent='排名数字越小越靠前；店名或简介公开标注的对接码优先。';
  const buttons=document.createElement('div');buttons.className='shop-editor-footer';const cancel=document.createElement('button');cancel.type='button';cancel.className='btn btn-secondary';cancel.textContent='取消';const save=document.createElement('button');save.type='submit';save.className='btn btn-primary';save.textContent='保存修改';buttons.append(cancel,save);
  form.append(rankLabel,codeLabel,countLabel,help,buttons);
  if(errorBanner)panel.append(title,detailGrid,errorBanner,form);else panel.append(title,detailGrid,form);
  cancel.addEventListener('click',()=>{rank.value=shop.manualRank??'';code.value=shop.integrationCode||'';count.value=shop.favoriteCount??0;panel.hidden=true;edit.setAttribute('aria-expanded','false');edit.focus();});
  form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;save.textContent='保存中…';try{await api('/api/control/shop-details',{shopId:shop.id,integrationCode:code.value.trim(),favoriteCount:Number(count.value),manualRank:rank.value?Number(rank.value):null});message('店铺设置已保存');await loadShops({ fresh: true });}catch(err){message(`保存未完成：${err.message}，请重试`,true);save.disabled=false;save.textContent='重试保存';}});
  const more=document.createElement('div');more.className='shop-manage-more';
  const copy=document.createElement('button');copy.type='button';copy.textContent='复制网址';copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(shop.shopUrl);message('店铺网址已复制');}catch{message('复制失败，请手动复制网址',true);}});more.append(copy);
  if(browserSupported(shop.shopUrl)){const syncButton=document.createElement('button');syncButton.type='button';syncButton.textContent='同步此店';syncButton.addEventListener('click',async()=>{syncButton.disabled=true;syncButton.textContent='同步中…';try{const {syncShopFromBrowser}=await import('/browser-shop-preview.mjs');const result=await syncShopFromBrowser(shop.id,shop.shopUrl);message(`同步完成：${result.result.itemCount} 件商品`);await loadShops({ fresh: true });}catch(err){message(`同步失败：${err.message}`,true);syncButton.disabled=false;syncButton.textContent='重试同步';}});more.append(syncButton);}
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'danger-link';
  remove.textContent = '删除店铺';
  remove.addEventListener('click', async () => {
    if (!confirm(`确定删除“${shop.shopName}”？该操作会删除店铺、商品和历史记录。`)) return;
    remove.disabled = true;
    try {
      await api('/api/control/delete-shop', { shopId: shop.id });
      message('店铺已删除');
      await loadShops({ fresh: true });
    } catch (error) {
      message(error.message, true);
      remove.disabled = false;
      if (error.code === 'SHOP_CHANGED_RETRY') {
        remove.textContent = '重试删除';
        remove.focus();
      }
    }
  });
  more.append(remove);
  panel.append(more);
  return { title, rank };
 }
 edit.setAttribute('aria-expanded','false');
 edit.addEventListener('click', () => {
   if (panel.hidden && !editor) editor = buildEditor();
   panel.hidden = !panel.hidden;
   edit.setAttribute('aria-expanded', String(!panel.hidden));
   if (panel.hidden) return;
   if (compactAdmin.matches) {
     editor.title.focus({ preventScroll: true });
     editor.title.scrollIntoView({ block: 'nearest', behavior: 'instant' });
   } else editor.rank.focus();
 });
 main.append(identity,actions);row.append(main,panel);return row;
}
function loadShops({ fresh = false } = {}) {
 const list = $('#shopResults');
 const filter=$('#rankFilter')?.value||'all',sync=$('#rankSyncFilter')?.value||'all',stock=$('#rankStockFilter')?.value||'all',system=$('#rankSystemFilter')?.value||'all';
 const filtered=Boolean(query||filter!=='all'||sync!=='all'||stock!=='all'||system!=='all');
 const filterCount=[filter,sync,stock,system].filter(value=>value!=='all').length;
 compactFilter.textContent=filterCount ? `筛选 ${filterCount}` : '筛选';
 if($('#rankResetFilters'))$('#rankResetFilters').hidden=!filtered;
 const path = `/api/control/rank-shops?${new URLSearchParams({q:query,page:String(page),sort:$('#rankSort').value,filter,sync,stock,system})}`;
 const ticket = ++listRequest;
 list.setAttribute('aria-busy','true');list.style.opacity='.5';
 return readShops(path, data => {
   const s=data.summary||{};
   shopResultCount.textContent=`匹配店铺 ${Number(s.total??data.total??0).toLocaleString()} 家`;
   renderMiniStats($('#rankSummaryStats'),[['匹配店铺',`${Number(s.total??data.total??0).toLocaleString()} 家`],['有货 / 空店',`${Number(s.inStockCount||0).toLocaleString()} / ${Number(s.emptyCount||0).toLocaleString()} 家`],['累计商品 / 销量',`${Number(s.totalProducts||0).toLocaleString()} 件 · ${Number(s.totalSales||0).toLocaleString()} 销`],['对接码 / 人工置顶',`${Number(s.withCodeCount||0).toLocaleString()} / ${Number(s.manualRankedCount||0).toLocaleString()} 家`],['同步异常 / 收藏',`${Number(s.errorCount||0).toLocaleString()} / ${Number(s.totalFavorites||0).toLocaleString()} 星`]]);
   pages=data.totalPages||1;
   if (data.shops.length) {
     const rows = document.createDocumentFragment();
     for (const shop of data.shops) rows.append(shopRow(shop));
     list.replaceChildren(rows);
   } else list.textContent='没有找到符合条件的店铺，试试调整筛选项或关键词';
   $('#pageInfo').textContent=`第 ${page} / ${pages} 页 · ${data.total} 家店铺`;
   $('#previousPage').disabled=page<=1;$('#nextPage').disabled=page>=pages;
   if(!filtered)$('#metricShops').textContent=data.total.toLocaleString();
   panelLoaded.ranking = true;
 }, { fresh }).finally(() => {
   if(ticket===listRequest){list.removeAttribute('aria-busy');list.style.opacity='1';}
 });
}
async function showDashboard() {$('#loginPanel').hidden=true;$('#dashboard').hidden=false;$('#logout').hidden=false;selectPanel(location.hash.slice(1));try{await Promise.all([loadSettings(),loadOverview()]);}catch(err){message(err.message,true);}}

let sponsorPage = 1;
const sponsorEndpoint = '/api/control/sponsors';
const sponsorSwitches = [
  { id: 'sponsorEnabled', field: 'enabled', action: 'set-enabled', label: '赞助推广', value: false, saving: false },
  { id: 'sponsorAutoApprove', field: 'autoApprove', action: 'set-auto-approve', label: '自动审批', value: false, saving: false },
];
const sponsorStatuses = { unused: '未使用', pending: '待审批', rejected: '已驳回', active: '已使用 · 投放中', expired: '已到期', revoked: '已作废' };
const sponsorPlacements = { carousel: '顶部轮播', 'fixed-1': '固定位 1', 'fixed-2': '固定位 2', 'fixed-3': '固定位 3', 'fixed-4': '固定位 4' };
function sponsorPreviewLink(label, href) {
  const link = document.createElement('a');
  link.textContent = label;
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
const sponsorDialog = $('#sponsorRecordDialog');
const sponsorEditForm = $('#sponsorEditForm');
const sponsorRecordImage = $('#sponsorRecordImage');
const sponsorRecordImageLink = $('#sponsorRecordImageLink');
const sponsorRecordImageError = $('#sponsorRecordImageError');
const sponsorEditError = $('#sponsorEditError');
const sponsorBuildPreview = $('#sponsorBuildPreview');
const sponsorPreviewStatus = $('#sponsorPreviewStatus');
let sponsorPreviewController;
let selectedSponsor;
let sponsorOpener;
let sponsorImageObjectUrl;
const sponsorTime = value => value == null ? '—' : formatBjTime(new Date(value).toISOString());
const sponsorImagePath = id => sponsorEndpoint + '/image/' + encodeURIComponent(id);
const sponsorPlacement = code => code.placementChoice && code.redeemedAt == null
  ? '投稿人选择' : sponsorPlacements[code.placement];
const sponsorStatus = (code, enabled) => code.status === 'active' && !enabled
  ? '已使用 · 暂停展示' : sponsorStatuses[code.status];
const sponsorDuration = code => code.duration + (code.unit === 'days' ? ' 天' : ' 个月');
const sponsorCtr = code => Number(code.impressions) > 0
  ? `${(Number(code.clicks) / Number(code.impressions) * 100).toFixed(1)}%` : '—';

function showSponsorImage(url) {
  if (sponsorImageObjectUrl) URL.revokeObjectURL(sponsorImageObjectUrl);
  sponsorImageObjectUrl = url.startsWith('blob:') ? url : undefined;
  sponsorRecordImageError.hidden = true;
  sponsorRecordImageLink.hidden = !url;
  if (url) sponsorRecordImage.src = url;
  else sponsorRecordImage.removeAttribute('src');
  if (url && !sponsorImageObjectUrl) sponsorRecordImageLink.href = url;
  else sponsorRecordImageLink.removeAttribute('href');
}

/** Explicitly prepare a center-filled 4:3 display variant. The original remains unchanged. */
async function buildSponsorPreview(blob, signal) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height || width * height > 24_000_000) throw new Error('原图尺寸过大或无法读取。');
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器无法生成缩略图。');
    const scale = Math.max(480 / width, 360 / height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (480 - width * scale) / 2, (360 - height * scale) / 2, width * scale, height * scale);
    for (const quality of [.84, .72, .58, .42]) {
      const preview = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
      signal.throwIfAborted();
      if (preview?.type !== 'image/webp') throw new Error('当前浏览器不支持输出 WebP，请使用 Chrome 或 Edge。');
      if (preview.size <= 96 * 1024) return preview.size < blob.size ? preview : null;
    }
    throw new Error('无法生成 96 KB 以内的缩略图，原图未更改。');
  } finally { URL.revokeObjectURL(url); }
}

sponsorBuildPreview.addEventListener('click', async () => {
  if (!selectedSponsor || sponsorPreviewController) return;
  const { id } = selectedSponsor;
  const controller = new AbortController();
  const { signal } = controller;
  sponsorPreviewController = controller;
  sponsorBuildPreview.disabled = true;
  sponsorPreviewStatus.hidden = false;
  sponsorPreviewStatus.textContent = '正在本机生成缩略图，原图不变…';
  try {
    const original = await fetch(sponsorImagePath(id), { cache: 'no-store', signal });
    const version = original.headers.get('X-Sponsor-Image-Version');
    if (!original.ok || !version) throw new Error('原图不可用，请刷新后重试。');
    const source = await original.blob();
    const preview = await buildSponsorPreview(source, signal);
    if (!preview) {
      sponsorPreviewStatus.textContent = '当前原图已经足够小，没有覆盖原图或保存缩略图。';
      return;
    }
    const response = await fetch(sponsorEndpoint + '/preview/' + encodeURIComponent(id), {
      method: 'POST', cache: 'no-store', signal, body: preview,
      headers: { 'Content-Type': 'image/webp', 'X-Sponsor-Image-Version': version },
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || '缩略图保存失败，原图未更改。');
    }
    sponsorPreviewStatus.textContent = `展示缩略图已保存：${(source.size / 1024).toFixed(1)} KB → ${(preview.size / 1024).toFixed(1)} KB，原图不变。`;
  } catch (error) {
    if (!signal.aborted) sponsorPreviewStatus.textContent = error.message || '缩略图生成失败，原图未更改。';
  } finally {
    if (sponsorPreviewController === controller) {
      sponsorPreviewController = undefined;
      sponsorBuildPreview.disabled = false;
    }
  }
});

function showSponsorEditor() {
  $('#sponsorRecordHeading').textContent = '编辑赞助内容';
  $('#sponsorRecordDetails').hidden = true;
  sponsorEditForm.hidden = false;
  if (compactDialogs.matches) {
    $('#sponsorRecordHeading').focus({ preventScroll: true });
    sponsorDialog.scrollTop = 0;
    fitOpenAdminPanel();
  } else sponsorEditForm.elements.title.focus();
}

function openSponsorRecord(code, enabled, previewAvailable, edit, opener) {
  selectedSponsor = code;
  sponsorOpener = opener;
  $('#sponsorRecordHeading').textContent = '赞助详情';
  const details = $('#sponsorRecordFields');
  const link = /^https?:\/\//i.test(code.linkUrl || '') ? sponsorPreviewLink(code.linkUrl, code.linkUrl) : '—';
  details.replaceChildren();
  for (const [label, value] of [
    ['标题', code.title || '—'], ['跳转链接', link],
    ['授权码尾号', '…' + code.codeHint], ['状态', sponsorStatus(code, enabled)],
    ['投放位置', sponsorPlacement(code)], ['时长', sponsorDuration(code)],
    ...(code.redeemedAt != null ? [
      ['曝光量', `${Number(code.impressions || 0).toLocaleString()} 次`],
      ['点击量', `${Number(code.clicks || 0).toLocaleString()} 次`],
      ['点击转化率', sponsorCtr(code)],
    ] : []),
    ['生成时间', sponsorTime(code.createdAt)], ['提交时间', sponsorTime(code.redeemedAt)],
    ['审批时间', sponsorTime(code.reviewedAt)], ['到期时间', sponsorTime(code.expiresAt)],
    ['作废时间', sponsorTime(code.revokedAt)],
  ]) {
    const field = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.append(value);
    field.append(term, description);
    details.append(field);
  }
  sponsorEditForm.reset();
  sponsorEditForm.elements.title.value = code.title || '';
  sponsorEditForm.elements.linkUrl.value = code.linkUrl || '';
  // 顶部轮播只展示标题和链接，编辑时不再提供图片上传。
  const carousel = code.placement === 'carousel';
  $('#sponsorEditImageField').hidden = carousel;
  $('#sponsorEditImageNote').hidden = !carousel;
  sponsorEditError.hidden = true;
  sponsorEditForm.hidden = true;
  $('#sponsorRecordDetails').hidden = false;
  $('#sponsorRecordEdit').hidden = code.redeemedAt == null;
  const canBuildPreview = !carousel && Boolean(code.hasImage) && ['pending', 'active'].includes(code.status);
  sponsorPreviewStatus.hidden = !canBuildPreview || previewAvailable;
  if (canBuildPreview && !previewAvailable) sponsorPreviewStatus.textContent = '服务器尚未启用展示缩略图，原图仍可查看。';
  sponsorBuildPreview.disabled = false;
  sponsorBuildPreview.hidden = !canBuildPreview || !previewAvailable;
  showSponsorImage(code.redeemedAt == null || !code.hasImage ? '' : sponsorImagePath(code.id));
  sponsorDialog.showModal();
  if (compactDialogs.matches) {
    $('#sponsorRecordHeading').focus({ preventScroll: true });
    sponsorDialog.scrollTop = 0;
    fitOpenAdminPanel();
  }
  if (edit) showSponsorEditor();
}

sponsorRecordImage.addEventListener('error', () => { sponsorRecordImageError.hidden = false; });
$('#sponsorRecordEdit').addEventListener('click', showSponsorEditor);
for (const button of sponsorDialog.querySelectorAll('[data-sponsor-close]')) {
  button.addEventListener('click', () => sponsorDialog.close());
}
sponsorDialog.addEventListener('close', () => {
  sponsorPreviewController?.abort();
  sponsorPreviewController = undefined;
  showSponsorImage('');
  if (compactDialogs.matches && sponsorOpener?.isConnected) sponsorOpener.focus({ preventScroll: true });
  sponsorOpener = null;
});
sponsorDialog.addEventListener('cancel', event => {
  if (sponsorEditForm.hasAttribute('aria-busy')) event.preventDefault();
});
sponsorEditForm.elements.image.addEventListener('change', event => {
  const file = event.target.files[0];
  sponsorEditError.hidden = true;
  if (file?.size > 5 * 1024 * 1024) {
    event.target.value = '';
    sponsorEditError.textContent = '图片最大支持 5 MB，请重新选择。';
    sponsorEditError.hidden = false;
    showSponsorImage(selectedSponsor.hasImage ? sponsorImagePath(selectedSponsor.id) : '');
    return;
  }
  showSponsorImage(file ? URL.createObjectURL(file) : selectedSponsor.hasImage ? sponsorImagePath(selectedSponsor.id) : '');
});
sponsorEditForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (sponsorEditForm.hasAttribute('aria-busy')) return;
  const { title, linkUrl, image } = sponsorEditForm.elements;
  const payload = new FormData();
  payload.set('title', title.value);
  payload.set('linkUrl', linkUrl.value);
  if (image.files[0] && selectedSponsor.placement !== 'carousel') payload.set('image', image.files[0]);
  const controls = sponsorEditForm.querySelectorAll('fieldset, button');
  const save = sponsorEditForm.querySelector('[type=submit]');
  sponsorEditForm.setAttribute('aria-busy', 'true');
  controls.forEach(control => { control.disabled = true; });
  save.textContent = '保存中…';
  sponsorEditError.hidden = true;
  try {
    await api(sponsorEndpoint + '/content/' + encodeURIComponent(selectedSponsor.id), payload);
  } catch (error) {
    sponsorEditError.textContent = error.message;
    sponsorEditError.hidden = false;
    return;
  } finally {
    sponsorEditForm.removeAttribute('aria-busy');
    controls.forEach(control => { control.disabled = false; });
    save.textContent = '保存修改';
  }
  sponsorDialog.close();
  message('赞助内容已保存');
  refreshSponsors({ fresh: true });
});

function renderSponsorSwitch(setting) {
  const input = $('#' + setting.id);
  if (!setting.saving) input.checked = setting.value;
  input.disabled = setting.saving;
  const status = $('#' + setting.id + 'Status');
  status.dataset.enabled = String(setting.value && !setting.saving);
  status.textContent = setting.saving ? '正在保存…' : setting.value ? '已开启' : '已关闭';
}
function loadSponsors(options) {
  const status = $('#sponsorStatusFilter').value;
  const path = sponsorEndpoint + '?' + new URLSearchParams({ status, page: String(sponsorPage) });
  return readSponsors(path, applySponsors, options);
}
function applySponsors(data) {
  for (const setting of sponsorSwitches) {
    if (setting.saving) continue;
    setting.value = data[setting.field] === true;
    renderSponsorSwitch(setting);
  }
  if (!data.codes.length && sponsorPage > 1) {
    sponsorPage -= 1;
    return loadSponsors();
  }
  panelLoaded.sponsors = true;
  const list = $('#sponsorAdminRows');
  list.replaceChildren();
  $('#sponsorAdminPage').textContent = `第 ${data.page} 页`;
  $('#sponsorPreviousBtn').disabled = data.page <= 1;
  $('#sponsorNextBtn').disabled = !data.hasMore;
  $('#sponsorCapacity').replaceChildren(...data.placements.map(slot => {
    const badge = document.createElement('span');
    const count = document.createElement('b');
    count.textContent = slot.capacity == null ? `${slot.occupied} 条` : `${slot.occupied}/${slot.capacity}`;
    badge.append(sponsorPlacements[slot.placement], count);
    return badge;
  }));
  const stats = data.stats || {};
  const impressions = Number(stats.impressions || 0);
  const clicks = Number(stats.clicks || 0);
  renderMiniStats($('#sponsorStats'), [
    ['总曝光', `${impressions.toLocaleString()} 次`],
    ['总点击', `${clicks.toLocaleString()} 次`],
    ['点击转化率', impressions > 0 ? `${(clicks / impressions * 100).toFixed(1)}%` : '—'],
    ['有曝光广告', `${Number(stats.ads || 0).toLocaleString()} 条`],
  ]);
  if (!data.codes.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = '没有符合条件的授权码';
    list.append(empty);
    return;
  }
  const statusTone = code => {
    if (code.status === 'pending') return 'is-pending';
    if (code.status === 'active' && data.enabled) return 'is-active';
    if (code.status === 'rejected' || code.status === 'revoked' || code.status === 'expired') return 'is-danger';
    return '';
  };
  for (const code of data.codes) {
    const row = document.createElement('article');
    row.className = 'sponsor-record-row';

    const metaCol = document.createElement('div');
    metaCol.className = 'sponsor-col-meta';
    const codeChip = document.createElement('span');
    codeChip.className = 'sponsor-code-chip';
    codeChip.textContent = '…' + code.codeHint;
    const statusPill = document.createElement('span');
    const tone = statusTone(code);
    statusPill.className = `sponsor-status-pill${tone ? ` ${tone}` : ''}`;
    statusPill.textContent = sponsorStatus(code, data.enabled);
    const slotMeta = document.createElement('span');
    slotMeta.className = 'sponsor-slot-meta';
    slotMeta.textContent = `${sponsorPlacement(code)} · ${sponsorDuration(code)}`;
    metaCol.append(codeChip, statusPill, slotMeta);

    const contentCol = document.createElement('div');
    contentCol.className = 'sponsor-col-content';
    if (code.hasImage) {
      const preview = sponsorPreviewLink('大图', sponsorImagePath(code.id));
      preview.className = 'sponsor-thumb-link';
      preview.title = '点击查看原图';
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', () => { preview.textContent = '重试'; }, { once: true });
      image.src = preview.href;
      preview.replaceChildren(image);
      contentCol.append(preview);
    }
    const contentText = document.createElement('div');
    contentText.className = 'sponsor-content-text';
    const titleEl = document.createElement('strong');
    titleEl.textContent = code.title || (code.redeemedAt == null ? '待投稿使用' : '未填写标题');
    contentText.append(titleEl);
    if (/^https?:\/\//i.test(code.linkUrl || '')) {
      const link = sponsorPreviewLink(code.linkUrl, code.linkUrl);
      link.className = 'sponsor-content-link';
      link.title = code.linkUrl;
      contentText.append(link);
    }
    const contentBtns = document.createElement('div');
    contentBtns.className = 'sponsor-content-btns';
    for (const label of code.redeemedAt == null ? ['查看详情'] : ['查看详情', '编辑']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary';
      button.textContent = label;
      button.addEventListener('click', () => openSponsorRecord(code, data.enabled, data.previewAvailable === true, label === '编辑', button));
      contentBtns.append(button);
    }
    contentText.append(contentBtns);
    contentCol.append(contentText);

    const timesCol = document.createElement('div');
    timesCol.className = 'sponsor-col-times';
    const timePairs = [
      ['生成', sponsorTime(code.createdAt)],
      ...(code.redeemedAt != null ? [['提交', sponsorTime(code.redeemedAt)]] : []),
      ...(code.reviewedAt != null ? [['审批', sponsorTime(code.reviewedAt)]] : []),
      ...(code.expiresAt != null ? [['到期', sponsorTime(code.expiresAt)]] : []),
      ...(code.redeemedAt != null ? [
        ['曝光', `${Number(code.impressions || 0).toLocaleString()} 次`],
        ['点击', `${Number(code.clicks || 0).toLocaleString()} 次`],
        ['转化', sponsorCtr(code)],
      ] : []),
    ];
    for (const [label, value] of timePairs) {
      const line = document.createElement('div');
      const k = document.createElement('span');
      k.textContent = label;
      const v = document.createElement('span');
      v.textContent = value;
      line.append(k, v);
      timesCol.append(line);
    }

    const actions = document.createElement('div');
    actions.className = 'sponsor-admin-actions';
    const commands = [['delete', '删除', '授权码将被永久删除。']];
    if (['active', 'unused'].includes(code.status)) commands.unshift(['revoke', '作废', '授权码将失效，正在展示的内容会下架。']);
    if (code.status === 'pending') {
      commands.unshift(['approve', '通过', data.enabled ? '推广将开始展示并计算有效期。' : '有效期将立即开始，开启赞助推广后才会展示。'],
        ['reject', '驳回', '此投稿将结束审批，此授权码已使用。']);
    }
    for (const [action, label, confirmation] of commands) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = action === 'approve' ? 'btn btn-primary' : (action === 'delete' ? 'btn btn-secondary btn-danger-ghost' : 'btn btn-secondary');
      button.textContent = label;
      button.addEventListener('click', async () => {
        if (!confirm(`确定${label}尾号 ${code.codeHint} 的记录？${confirmation}`)) return;
        const buttons = actions.querySelectorAll('button');
        buttons.forEach(entry => { entry.disabled = true; });
        try {
          await api(sponsorEndpoint, { action, id: code.id });
          await loadSponsors({ fresh: true });
          message(`已${label}`);
        } catch (error) { message(error.message, true); }
        finally { buttons.forEach(entry => { entry.disabled = false; }); }
      });
      actions.append(button);
    }

    row.append(metaCol, contentCol, timesCol, actions);
    list.append(row);
  }
}

const sponsorForm = $('#sponsorGenerateForm');
sponsorForm?.elements.unit.addEventListener('change', () => {
  const months = sponsorForm.elements.unit.value === 'months';
  sponsorForm.elements.duration.max = months ? '12' : '365';
  sponsorForm.elements.duration.value = months ? '1' : '30';
});
if (sponsorForm) submitForm('#sponsorGenerateForm', async form => {
  const { codes } = await api(sponsorEndpoint, {
    action: 'create', quantity: Number(form.elements.quantity.value),
    duration: Number(form.elements.duration.value), unit: form.elements.unit.value, placement: form.elements.placement.value,
  });
  $('#sponsorGenerated textarea').value = codes.join('\n');
  $('#sponsorGenerated').hidden = false;
  sponsorPage = 1;
  $('#sponsorStatusFilter').value = 'all';
  message(`已生成 ${codes.length} 个授权码，请复制保存`);
  await loadSponsors({ fresh: true });
});
$('#sponsorCopyBtn')?.addEventListener('click', async () => {
  const output = $('#sponsorGenerated textarea');
  try { await navigator.clipboard.writeText(output.value); message('已复制全部授权码'); }
  catch { output.select(); message('请手动复制已选中的授权码', true); }
});
const refreshSponsors = options => loadSponsors(options).catch(err => message(err.message, true));
for (const setting of sponsorSwitches) {
  $('#' + setting.id).addEventListener('change', async event => {
    const checked = event.currentTarget.checked;
    setting.saving = true;
    renderSponsorSwitch(setting);
    try {
      const data = await api(sponsorEndpoint, { action: setting.action, [setting.field]: checked });
      setting.value = data[setting.field] === true;
      message(setting.label + (setting.value ? '已开启' : '已关闭'));
    } catch (error) {
      message(error.message, true);
    } finally {
      setting.saving = false;
      renderSponsorSwitch(setting);
      refreshSponsors({ fresh: true });
    }
  });
}
$('#sponsorStatusFilter')?.addEventListener('change', () => { sponsorPage = 1; refreshSponsors(); });
$('#sponsorRefreshBtn')?.addEventListener('click', () => refreshSponsors());
$('#sponsorPreviousBtn')?.addEventListener('click', () => { if (sponsorPage > 1) sponsorPage -= 1; refreshSponsors(); });
$('#sponsorNextBtn')?.addEventListener('click', () => { sponsorPage += 1; refreshSponsors(); });

submitForm('#loginForm',async f=>{await api('/api/control/login',{password:f.elements.password.value});f.reset();notice.hidden=true;await showDashboard();});
submitForm('#settingsForm',async f=>{const data={favoritesEnabled:f.elements.favoritesEnabled.checked,manualRankEnabled:f.elements.manualRankEnabled.checked,submissionsEnabled:f.elements.submissionsEnabled.checked,openStoreUrl:f.elements.openStoreUrl.value,openStoreUrls:Object.fromEntries(['catfk','16688','acg-faka','dujiaoka','other','unknown'].map(key=>[key,f.elements[`store_${key}`].value.trim()]))};await api('/api/control/settings',data);setDirty(false);updateMetrics(data);message('站点设置已保存');panelLoaded.ranking=false;readShops.cancel();await (activePanel==='ranking'?Promise.all([loadShops({ fresh: true }),loadOverview({ fresh: true })]):loadOverview({ fresh: true }));});
submitForm('#aiSettingsForm',async f=>{const data={aiApiBase:f.elements.aiApiBase.value.trim(),aiModel:f.elements.aiModel.value.trim()};const key=f.elements.aiApiKey.value.trim();if(key)data.aiApiKey=key;if(f.elements.clearAiApiKey.checked)data.aiApiKey='';const saved=await api('/api/control/ai-settings',data);f.elements.aiApiKey.value='';f.elements.clearAiApiKey.checked=false;syncAiKeyHint(!!saved.aiApiKeyConfigured,!!saved.aiReady);$('#aiSettingsHint').textContent=saved.aiReady?'模型已启用':'模型未启用';message(saved.aiReady?'模型配置已保存并启用':'模型配置已保存，但接口地址、模型或 API Key 不完整，模型未启用',!saved.aiReady);});
submitForm('#secretForm',async f=>{await api('/api/control/ingest-secret',{secret:f.elements.secret.value});f.reset();message('同步密钥已更新，请更新同步工具配置');await loadOverview({ fresh: true });});
submitForm('#passwordForm',async f=>{await api('/api/control/password',{oldPassword:f.elements.oldPassword.value,newPassword:f.elements.newPassword.value});f.reset();resetDashboardReads();$('#dashboard').hidden=true;$('#loginPanel').hidden=false;$('#logout').hidden=true;message('密码已修改，请重新登录');});
$('#logout').addEventListener('click',async()=>{try{await api('/api/control/logout',{});settingsDirty=false;resetDashboardReads();location.reload();}catch(err){message(err.message,true);}});
submitForm('#searchForm',async()=>{query=$('#searchInput').value.trim();page=1;await loadShops();});
for(const sel of ['#rankSort','#rankFilter','#rankSyncFilter','#rankStockFilter','#rankSystemFilter'])$(sel)?.addEventListener('change',()=>{page=1;loadShops().catch(err=>message(err.message,true));});
$('#rankResetFilters')?.addEventListener('click',()=>{$('#searchInput').value='';query='';for(const sel of ['#rankFilter','#rankSyncFilter','#rankStockFilter','#rankSystemFilter'])if($(sel))$(sel).value='all';page=1;loadShops().catch(err=>message(err.message,true));});
function bindRefresh(selector, loader, idleLabel, successMessage) {
  $(selector)?.addEventListener('click', async () => {
    const btn = $(selector);
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    btn.textContent = '刷新中…';
    try {
      await loader();
      message(successMessage);
    } catch (err) {
      message(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = idleLabel;
    }
  });
}
bindRefresh('#refreshOverview', loadOverview, '↻ 刷新概览', '工作台概览已刷新');
$('#refreshVisits').addEventListener('click', () => {
  const scope = dashboardScope;
  loadVisits().then(applied => {
    if (applied && scope === dashboardScope) message('当前范围访客数据已刷新');
  }).catch(err => {
    if (scope === dashboardScope) message(err.message, true);
  });
});
$('#visitRange').addEventListener('change', ({ currentTarget }) => {
  const custom = currentTarget.value === 'custom';
  const fields = $('#visitCustomRange');
  fields.hidden = fields.disabled = !custom;
  if (custom && appliedVisitRange) {
    const { from, to } = currentTarget.form.elements;
    if (!from.value) from.value = appliedVisitRange.from;
    if (!to.value) to.value = appliedVisitRange.to;
  }
});
$('#visitRangeForm').addEventListener('submit', event => {
  event.preventDefault();
  const query = new URLSearchParams(new FormData(event.currentTarget));
  loadVisits(query.toString()).catch(err => message(err.message, true));
});
bindRefresh('#refreshCatalog', loadCatalog, '↻ 刷新分布数据', '平台与品牌分布已刷新');
bindRefresh('#refreshSyncRuns', loadSyncRuns, '↻ 刷新批次', '采集批次已刷新');
document.addEventListener('click',e=>{const el=e.target.closest('[data-jump-sync],[data-jump-stock],[data-jump-filter]');if(!el)return;jumpToRanking({sync:el.dataset.jumpSync||'all',stock:el.dataset.jumpStock||'all',filter:el.dataset.jumpFilter||'all'});});
$('#previousPage').addEventListener('click',()=>{if(page>1){page--;loadShops().catch(err=>message(err.message,true));}});
$('#nextPage').addEventListener('click',()=>{if(page<pages){page++;loadShops().catch(err=>message(err.message,true));}});
api('/api/control/session').then(showDashboard).catch(()=>{});

// Browser-local checkpoint: no credentials or product snapshots are retained.
const syncKey = 'prism_admin_browser_sync_v1';
let syncRunning = false, syncPaused = false;
const syncRead = () => { try { return JSON.parse(localStorage.getItem(syncKey) || 'null'); } catch { return null; } };
const syncSave = (state) => localStorage.setItem(syncKey, JSON.stringify(state));
const elapsed = ms => { const s=Math.floor(ms/1000); return `${Math.floor(s/3600)}时${Math.floor(s%3600/60)}分${s%60}秒`; };
function renderSync() {
  const state=syncRead(); const done=state?.index || 0, total=state?.shops?.length || 0;
  $('#syncProgress').max=Math.max(total,1); $('#syncProgress').value=done;
  $('#syncStatus').textContent=state ? `${syncRunning?'正在同步':done<total?'已暂停':'已完成'} · ${done} / ${total} 家 · 成功 ${state.success} · 失败 ${state.failed} · 不支持 ${state.unsupported} · 耗时 ${elapsed(state.elapsed || 0)}` : '尚未开始';
  if ($('#overviewSync')) $('#overviewSync').textContent=state ? `${syncRunning?'同步中':done<total?'上次暂停':'上轮完成'} · ${done} / ${total} 家，点击查看进度` : '从当前网络更新商品，支持断点续跑';
  $('#syncMin').disabled=syncRunning; $('#syncMax').disabled=syncRunning;
  $('#syncStart').disabled=syncRunning || !!(state && done<total); $('#syncResume').hidden=syncRunning || !state || done>=total; $('#syncStop').hidden=!syncRunning; $('#syncRetryFailed').hidden=syncRunning || !state || done<total || !state.failures?.length;
  const list=$('#syncLog'); list.replaceChildren(); for (const line of [...(state?.logs || [])].reverse()) { const li=document.createElement('li'); li.textContent=line; list.append(li); }
  if(state && !syncRunning) { $('#syncMin').value=state.min; $('#syncMax').value=state.max; }
}
function intervals() {
  const min=Number($('#syncMin').value), max=Number($('#syncMax').value);
  if (!Number.isFinite(min)||!Number.isFinite(max)||min<0.1||max>60||min>max) throw new Error('间隔须为 0.1～60 秒，且最小值不能大于最大值');
  return {min,max};
}
async function listSyncShops() {
  const data=await api('/api/control/sync-shops');
  return data.shops;
}
function browserSupported(url) { try { const u=new URL(url); return ['wzyp.cn','pay.ldxp.cn','catfk.com','www.catfk.com'].includes(u.hostname.toLowerCase()) && /^\/shop\/[a-zA-Z0-9_-]+\/?$/.test(u.pathname); } catch { return false; } }
function failureKind(error) {
  const msg=String(error?.message || error);
  if (/403|429|风控|频繁|限流|验证页面|浏览器验证|非.?json/i.test(msg)) return '源站限制或验证';
  if (/超时|timeout|aborted/i.test(msg)) return '网络超时';
  if (/跨域|无法连接|fetch failed|network/i.test(msg)) return '网络或跨域';
  if (/不完整|缺少标识|字段|分页/i.test(msg)) return '数据不完整';
  if (/没有可回传|列表为空/i.test(msg)) return '空商品列表';
  return '其他错误';
}
async function runSync(mode) {
  if(syncRunning) return;
  const start=async () => {
    syncRunning=true; syncPaused=false; renderSync();
    let state=mode === 'resume' ? syncRead() : null;
    const previous=mode === 'retry' ? syncRead() : null;
    try {
      const range=intervals();
      if(!state) { const shops=previous ? (previous.failures || []).map(f=>f.shop) : await listSyncShops(); if(!shops.length) throw new Error('没有可重试的失败店铺'); state={shops,index:0,success:0,failed:0,unsupported:0,elapsed:0,logs:previous ? [...previous.logs,`${new Date().toLocaleString()} · 手动重试失败店铺`] : [],failures:[],...range}; syncSave(state); }
      else { Object.assign(state,range); state.failures ||= []; syncSave(state); }
      const {syncShopFromBrowser}=await import('/browser-shop-preview.mjs');
      let lastRequest=0, lastDelay=0;
      const pacedFetch=async (...args) => { const remaining=lastRequest+lastDelay-Date.now(); if(remaining>0) await new Promise(r=>setTimeout(r,remaining)); if(syncPaused) throw new Error('已暂停'); lastRequest=Date.now(); lastDelay=(state.min+Math.random()*(state.max-state.min))*1000; return fetch(...args); };
      while(state.index<state.shops.length && !syncPaused) {
        const shop=state.shops[state.index], started=Date.now(); let outcome;
        if(!browserSupported(shop.url)) { state.unsupported++; outcome='不支持浏览器同步'; }
        else try { const result=await syncShopFromBrowser(shop.id,shop.url,{fetcher:pacedFetch,wait:async()=>{}}); state.success++; outcome=`成功 · ${result.result.itemCount} 件`; }
        catch(err) { if(syncPaused) break; state.failed++; const kind=failureKind(err); const reason=String(err.message || err).slice(0,200); state.failures.push({shop,kind,reason}); outcome=`失败 · ${kind} · ${reason}`; }
        state.elapsed+=Date.now()-started; state.index++; state.logs.push(`${new Date().toLocaleString()} · ${shop.name} · ${outcome}`); syncSave(state); renderSync();
      }
      if(state.index>=state.shops.length) message('本轮同步完成，请查看记录');
    } catch(err) { message(`同步暂停：${err.message}`,true); }
    finally { syncRunning=false; renderSync(); }
  };
  if (!navigator.locks) { message('当前浏览器不支持同步锁，请使用新版 Chrome 或 Edge',true); return; }
  await navigator.locks.request('prism-browser-sync',{ifAvailable:true},async lock=>{ if(!lock) { message('另一个页面正在同步',true); return; } await start(); });
}
$('#syncStart').addEventListener('click',()=>runSync('new'));
$('#syncResume').addEventListener('click',()=>runSync('resume'));
$('#syncRetryFailed').addEventListener('click',()=>runSync('retry'));
$('#syncStop').addEventListener('click',()=>{syncPaused=true; message('正在暂停当前店铺');});
renderSync();

// —— 管理后台 AI 助手：直连 /api/control/ai，不限速、放开模型能力 ——
(() => {
  const root = $('#adminAi');
  if (!root) return;
  const toggle = $('#adminAiToggle');
  const mobileToggle = $('#mobileAdminAiToggle');
  const toggles = [toggle, mobileToggle].filter(Boolean);
  let opener = toggle;
  const panel = $('#adminAiPanel');
  const closeBtn = $('#adminAiClose');
  const form = $('#adminAiForm');
  const input = $('#adminAiInput');
  const messages = $('#adminAiMessages');
  const clear = $('#adminAiNewChat');
  const sendButton = form.querySelector('[type="submit"]');
  let pending = null;
  let retryButton = null;

  const heading = $('#adminAiTitle');
  const title = heading.closest('.admin-ai-title');
  const subtitle = title.querySelector('small');
  const desktopSubtitle = subtitle.textContent;
  const desktopAiHint = input.placeholder;
  const headActions = closeBtn.parentNode;
  const statusLabel = '棱镜后台助手';
  function syncAiChrome() {
    const compact = compactAdmin.matches;
    subtitle.textContent = compact ? '管理后台 · 当前对话' : desktopSubtitle;
    input.placeholder = compact ? '还有其他运营问题？继续问…' : desktopAiHint;
    closeBtn.setAttribute('aria-label', compact ? '返回管理后台' : '关闭');
    if (compact && closeBtn.parentNode === headActions) title.before(closeBtn);
    else if (!compact && closeBtn.parentNode !== headActions) headActions.append(closeBtn);
    for (const badge of messages.querySelectorAll('.admin-ai-identity')) badge.hidden = !compact;
  }
  compactAdmin.addEventListener('change', syncAiChrome);
  syncAiChrome();
  const setExpanded = (open) => { for (const button of toggles) button.setAttribute('aria-expanded', String(open)); };
  const backgroundRegions = [$('#dashboard'), $('.login-shell')].filter(Boolean);
  function syncAiModal() {
    if (compactDialogs.matches && $('#dashboard').hidden && !panel.hidden) {
      panel.hidden = true;
      setExpanded(false);
    }
    const isModal = compactDialogs.matches && !panel.hidden;
    if (isModal) panel.setAttribute('aria-modal', 'true');
    else panel.removeAttribute('aria-modal');
    for (const region of backgroundRegions) region.inert = isModal;
    if (isModal) fitOpenAdminPanel();
  }
  function openPanel(trigger) {
    opener = trigger || toggle;
    panel.hidden = false;
    setExpanded(true);
    syncAiModal();
    if (compactDialogs.matches) heading.focus({ preventScroll: true });
    else input.focus();
    scrollDown();
  }
  function closePanel(restore = false) {
    panel.hidden = true;
    setExpanded(false);
    syncAiModal();
    if (restore) {
      const target = [opener, ...toggles].find(button => button?.getClientRects().length);
      target?.focus({ preventScroll: true });
    }
  }
  compactDialogs.addEventListener('change', syncAiModal);
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || !compactDialogs.matches) return;
    const stops = [...panel.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),[tabindex="0"]')]
      .filter(element => !element.closest('[hidden],[inert]') && element.getClientRects().length);
    if (!stops.length) return;
    const current = stops.indexOf(document.activeElement);
    if (current === -1 || (event.shiftKey ? current === 0 : current === stops.length - 1)) {
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0]).focus();
    }
  });
  const scrollDown = () => { messages.scrollTop = messages.scrollHeight; };
  const atBottom = () => messages.scrollHeight - messages.clientHeight - messages.scrollTop < 36;
  const bubble = (role) => {
    const el = document.createElement('div');
    el.className = 'admin-ai-bubble admin-ai-' + role;
    if (role === 'bot') {
      const badge = document.createElement('span');
      badge.className = 'admin-ai-identity';
      badge.textContent = statusLabel;
      badge.hidden = !compactAdmin.matches;
      el.append(badge);
    }
    messages.appendChild(el);
    return el;
  };
  const drawAnswer = (el, text) => {
    if (window.PrismMarkdown) window.PrismMarkdown.render(el, text);
    else el.textContent = text;
  };
  function safeInternalUrl(raw) {
    if (typeof raw !== "string" || !/^\/(?!\/)/.test(raw) || /[\s\\\u0000-\u001f\u007f]/.test(raw)) return null;
    try {
      const url = new URL(raw, location.origin);
      if (url.origin !== location.origin || url.pathname.startsWith("//")) return null;
      return url.pathname + url.search + url.hash;
    } catch {
      return null;
    }
  }

  function renderPayload(data, box, answer) {
    const followLatest = atBottom();
    answer.inert = false;
    drawAnswer(answer, data.message);

    const items = Array.isArray(data.items) ? data.items.slice(0, 6) : [];
    if (items.length) {
      const list = document.createElement('div');
      list.className = 'admin-ai-items';
      for (const item of items) {
        const row = document.createElement('div');
        row.className = 'admin-ai-item';
        const name = document.createElement('span');
        name.textContent = String(item.name || '');
        const price = document.createElement('strong');
        const value = Number(item.minPrice);
        price.textContent = Number.isFinite(value) ? `¥${Number.isInteger(value) ? value : value.toFixed(2)}` : '';
        row.append(name, price);
        if (item.shopName) {
          const meta = document.createElement('small');
          meta.textContent = `最低：${item.shopName} · ${Number(item.shopCount || 0)} 家同款`;
          row.appendChild(meta);
        }
        list.appendChild(row);
      }
      box.appendChild(list);
    }

    const sources = Array.isArray(data.sources) ? data.sources : [];
    if (sources.length) {
      const wrap = document.createElement('div');
      wrap.className = 'admin-ai-sources';
      sources.forEach((source, index) => {
        const url = safeInternalUrl(source?.url);
        if (!url) return;
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = String(source.title || url);
        wrap.appendChild(link);
        if (index < sources.length - 1) wrap.appendChild(document.createTextNode(' · '));
      });
      if (wrap.childElementCount) box.appendChild(wrap);
    }

    const apiUrl = safeInternalUrl(data.apiUrl);
    if (apiUrl) {
      const link = document.createElement('a');
      link.className = 'admin-ai-action';
      link.href = apiUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '查看完整数据结果 ↗';
      box.appendChild(link);
    }
    if (followLatest) scrollDown();
  }

  async function send(raw, retry = false) {
    const question = String(raw || '').trim();
    if (!question || pending) return;
    retryButton?.remove();
    retryButton = null;
    const controller = new AbortController();
    pending = controller;
    clear.disabled = false;
    sendButton.disabled = true;
    if (!retry) bubble('user').textContent = question;
    const box = bubble('bot');
    const answer = document.createElement('div');
    answer.className = 'admin-ai-text';
    answer.inert = true;
    const status = document.createElement('p');
    status.className = 'admin-ai-loading';
    status.setAttribute('role', 'status');
    status.textContent = '等待响应…';
    box.append(answer, status);
    scrollDown();

    const transport = window.PrismAiStream;
    const current = () => pending === controller;
    const draft = transport?.createDraft((text) => {
      if (!current()) return;
      const followLatest = atBottom();
      status.remove();
      drawAnswer(answer, text);
      if (followLatest) scrollDown();
    });
    const fail = (message) => {
      if (!current()) return;
      const followLatest = atBottom();
      status.remove();
      const partial = draft?.hasText();
      if (partial) draft.flush();
      answer.inert = false;
      const error = document.createElement('p');
      error.className = 'ai-stream-notice';
      error.textContent = partial ? '回复中断，以上内容未完成。' : message;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ai-action ai-retry';
      button.textContent = '重试';
      button.addEventListener('click', () => {
        if (pending || retryButton !== button) return;
        box.remove();
        send(question, true);
        input.focus({ preventScroll: true });
      });
      box.append(error, button);
      retryButton = button;
      if (followLatest) scrollDown();
    };
    const timer = setTimeout(() => controller.abort(), 120000);
    try {
      const response = await fetch('/api/control/ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(transport ? { Accept: 'text/event-stream, application/json' } : {}),
        },
        body: JSON.stringify({ question }),
        cache: 'no-store',
        signal: controller.signal,
      });
      const payload = transport
        ? await transport.readResponse(response, {
            signal: controller.signal,
            onPhase: (phase) => {
              if (!current()) return;
              const followLatest = atBottom();
              if (!status.isConnected) box.append(status);
              status.textContent = { catalog: '正在查找收录报价…', model: '正在生成回复…', verify: '正在核对结果…' }[phase];
              if (followLatest) scrollDown();
            },
            onDelta: text => { if (current()) draft.append(text); },
          })
        : await response.json().catch(() => null);
      if (!current()) return;
      if (!response.ok || typeof payload?.message !== 'string') {
        fail(payload?.error || '请求失败，请稍后再试。');
        return;
      }
      status.remove();
      draft?.cancel();
      renderPayload(payload, box, answer);
    } catch (error) {
      fail(error?.publicMessage || '请求超时或网络异常，请稍后再试。');
    } finally {
      clearTimeout(timer);
      draft?.cancel();
      if (current()) {
        pending = null;
        sendButton.disabled = false;
      }
    }
  }

  clear.addEventListener('click', () => {
    const active = pending;
    pending = null;
    active?.abort();
    retryButton = null;
    messages.replaceChildren();
    input.value = '';
    sendButton.disabled = false;
    clear.disabled = true;
    input.focus({ preventScroll: true });
  });
  for (const button of toggles) button.addEventListener('click', () => {
    if (panel.hidden) openPanel(button);
    else closePanel(true);
  });
  closeBtn.addEventListener('click', () => closePanel(true));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (pending || !input.value.trim()) return;
    const question = input.value;
    input.value = '';
    send(question);
    input.focus({ preventScroll: true });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      closePanel(true);
    }
  });
})();

/* Mobile shell integrations keep the same endpoints and DOM actions. */
(() => {
  const navMedia = matchMedia('(max-width: 860px)');
  const grid = document.querySelector('#panel-overview .metric-grid');
  const heading = grid?.querySelector('.admin-mobile-kpi-heading');
  const health = grid?.querySelector('.metric-lead-sync');
  const shops = grid?.querySelector('.metric-lead-shops');
  if (grid && heading && health && shops) {
    const original = [...grid.children];
    const leading = [health, shops, heading];
    const mobile = [...leading, ...original.filter(node => !leading.includes(node))];
    const place = () => {
      const focused = document.activeElement;
      const restoreFocus = grid.contains(focused);
      grid.append(...(navMedia.matches ? mobile : original));
      if (restoreFocus && focused?.isConnected) focused.focus({ preventScroll: true });
    };
    navMedia.addEventListener('change', place);
    place();
  }
  const menu = document.querySelector('#adminMobileAccount');
  if (!menu) return;
  const summary = menu.querySelector('summary');
  menu.querySelector('#adminMobileLogout')?.addEventListener('click', () => {
    menu.open = false;
    document.querySelector('#logout')?.click();
  });
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    summary?.focus({ preventScroll: true });
  });
  document.addEventListener('pointerdown', event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }, { capture: true, passive: true });
  menu.addEventListener('focusout', event => {
    if (menu.open && !menu.contains(event.relatedTarget)) menu.open = false;
  });
  navMedia.addEventListener('change', () => { menu.open = false; });
})();
