// Window Sorter v2 - background service worker
// Roles: video / ai / edit / preview / other
const ROLES = ["video", "ai", "edit", "preview", "other"];

// Public defaults (v2): edit / preview start empty; each user adds their own.
const DEFAULT_DOMAINS = {
  video: ["youtube.com", "twitch.tv", "nicovideo.jp", "tver.jp"],
  ai: ["gemini.google.com", "claude.ai", "chatgpt.com", "chat.openai.com", "perplexity.ai", "copilot.microsoft.com", "muse.ai"],
  edit: [],
  preview: [],
  other: []
};
// v1 defaults, kept only for the one-time upgrade migration (see onInstalled).
const LEGACY_DOMAINS_V1 = {
  video: ["youtube.com", "twitch.tv", "nicovideo.jp", "tver.jp"],
  ai: ["gemini.google.com", "claude.ai", "chatgpt.com", "chat.openai.com", "perplexity.ai", "copilot.microsoft.com", "muse.ai"],
  edit: ["admin.blog.fc2.com"],
  preview: ["yamatabode.com", "blog.fc2.com"],
  other: []
};
const DEFAULT_PREVIEW_RULE = { enabled: true, keywords: ["preview"] };

// One-time migration: users upgrading from v1 who never saved custom domains
// were relying on the v1 defaults (which included personal FC2 domains).
// Save those as their custom domains once, so the v2 public defaults
// do not silently change their setup. Fresh installs get v2 defaults.
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason !== "update") return;
  const s = await chrome.storage.local.get(["domains"]);
  if (!s.domains) {
    await chrome.storage.local.set({ domains: LEGACY_DOMAINS_V1 });
  }
});

function hostOf(url) {
  try { return new URL(url).hostname; } catch (e) { return ""; }
}
function hostMatches(host, domain) {
  return host === domain || host.endsWith("." + domain);
}
function isInternal(url) {
  return !url || url.startsWith("chrome://") || url.startsWith("chrome-extension://") ||
         url.startsWith("about:") || url.startsWith("edge:") || url === "chrome://newtab/";
}

async function getConfig() {
  const s = await chrome.storage.local.get(["domains", "geometry", "autoMode", "includePinned", "previewRule"]);
  const domains = Object.assign({}, DEFAULT_DOMAINS, s.domains || {});
  return {
    domains,
    geometry: s.geometry || {},
    autoMode: !!s.autoMode,
    includePinned: !!s.includePinned,
    previewRule: Object.assign({}, DEFAULT_PREVIEW_RULE, s.previewRule || {})
  };
}

function classify(url, cfg) {
  if (isInternal(url)) return null;
  const host = hostOf(url);
  if (!host) return null;
  const lower = url.toLowerCase();
  const domains = cfg.domains;
  // 1) preview keyword rule (user-editable, can be turned off)
  if (cfg.previewRule && cfg.previewRule.enabled) {
    for (const kw of (cfg.previewRule.keywords || [])) {
      if (kw && lower.includes(kw.toLowerCase())) return "preview";
    }
  }
  // 2) edit, 3) video, 4) ai, 5) preview domains
  for (const d of domains.edit) if (hostMatches(host, d)) return "edit";
  for (const d of domains.video) if (hostMatches(host, d)) return "video";
  for (const d of domains.ai) if (hostMatches(host, d)) return "ai";
  for (const d of domains.preview) if (hostMatches(host, d)) return "preview";
  // 6) fallback
  return "other";
}

// Score how close a window is to learned geometry; null when clearly different.
function placeScore(win, geo) {
  if (!geo) return null;
  const dl = Math.abs((win.left || 0) - geo.left);
  const dt = Math.abs((win.top || 0) - geo.top);
  const dw = Math.abs((win.width || 0) - geo.width);
  const dh = Math.abs((win.height || 0) - geo.height);
  if (dl > 60 || dt > 60 || dw > 180 || dh > 180) return null;
  return dl + dt + dw + dh;
}

async function getRoleMap() {
  const sess = await chrome.storage.session.get(["roleWindows"]);
  return sess.roleWindows || {};
}
async function assignRole(role, windowId) {
  const map = await getRoleMap();
  map[role] = windowId;
  await chrome.storage.session.set({ roleWindows: map });
}

// Find the window acting as `role`: session assignment first, then the
// closest geometry match among windows not already assigned to another role.
async function findRoleWindow(role, allWindows, geometry) {
  const map = await getRoleMap();
  if (map[role]) {
    const w = allWindows.find(w => w.id === map[role]);
    if (w) return w;
  }
  const taken = new Set(Object.keys(map).filter(r => r !== role).map(r => map[r]));
  const geo = geometry[role];
  if (!geo) return null;
  let best = null, bestScore = Infinity;
  for (const w of allWindows) {
    if (taken.has(w.id)) continue;
    const score = placeScore(w, geo);
    if (score !== null && score < bestScore) { best = w; bestScore = score; }
  }
  if (best) await assignRole(role, best.id);
  return best;
}

async function moveTabToRole(tab, role, cfg, allWindows) {
  const target = await findRoleWindow(role, allWindows, cfg.geometry);
  if (target) {
    if (tab.windowId === target.id) return "already";
    await chrome.tabs.move(tab.id, { windowId: target.id, index: -1 });
    return "moved";
  }
  const geo = cfg.geometry[role];
  if (!geo) return "no-geometry";
  const created = await chrome.windows.create({
    tabId: tab.id, focused: false,
    left: geo.left, top: geo.top, width: geo.width, height: geo.height
  });
  if (created) await assignRole(role, created.id);
  return "created";
}

async function normalWindows() {
  const wins = await chrome.windows.getAll({ windowTypes: ["normal"] });
  return wins.filter(w => !w.incognito);
}

async function sortAllInternal() {
  const cfg = await getConfig();
  const tabs = await chrome.tabs.query({});
  const result = { moved: 0, created: 0, skipped: 0, failed: 0, noGeometry: [] };
  for (const role of ROLES) {
    const group = tabs.filter(t =>
      !t.incognito && (cfg.includePinned || !t.pinned) &&
      classify(t.url || t.pendingUrl || "", cfg) === role);
    for (const tab of group) {
      try {
        const allWindows = await normalWindows();
        const r = await moveTabToRole(tab, role, cfg, allWindows);
        if (r === "moved") result.moved++;
        else if (r === "created") result.created++;
        else if (r === "no-geometry") { if (!result.noGeometry.includes(role)) result.noGeometry.push(role); }
        else result.skipped++;
      } catch (e) {
        result.failed++; // tab/window closed mid-run etc: skip and continue
      }
    }
  }
  return result;
}

async function maybeAutoSortInternal(tabId) {
  const cfg = await getConfig();
  if (!cfg.autoMode) return;
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch (e) { return; }
  if (!tab || tab.incognito || (tab.pinned && !cfg.includePinned)) return;
  const role = classify(tab.url || "", cfg);
  if (!role) return;
  try {
    const allWindows = await normalWindows();
    await moveTabToRole(tab, role, cfg, allWindows);
  } catch (e) { /* tab closed etc: ignore */ }
}

// Serialize all sorting work so parallel events cannot create duplicate
// role windows (the race condition found in review).
let chain = Promise.resolve();
function enqueue(task) {
  const run = chain.then(task, task);
  chain = run.then(() => {}, () => {});
  return run;
}

const debounce = {};
function scheduleAutoSort(tabId, delay) {
  clearTimeout(debounce[tabId]);
  debounce[tabId] = setTimeout(() => {
    delete debounce[tabId];
    enqueue(() => maybeAutoSortInternal(tabId));
  }, delay);
}
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url) scheduleAutoSort(tabId, 800);
});
chrome.tabs.onCreated.addListener((tab) => {
  scheduleAutoSort(tab.id, 1200);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  clearTimeout(debounce[tabId]);
  delete debounce[tabId];
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "sortAll") {
    enqueue(sortAllInternal)
      .then(r => sendResponse({ ok: true, result: r }))
      .catch(e => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg && msg.type === "classify") {
    getConfig().then(cfg => sendResponse({ role: classify(msg.url || "", cfg) }));
    return true;
  }
});
