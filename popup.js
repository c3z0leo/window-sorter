const ROLE_LABELS = {
  video: "動画",
  ai: "AI",
  edit: "編集",
  preview: "プレビュー",
  other: "その他・検索",
  none: "対象外 (覚えない)"
};

const statusEl = document.getElementById("status");
function setStatus(t) { statusEl.textContent = t; }

async function init() {
  const s = await chrome.storage.local.get(["autoMode", "geometry", "includePinned"]);
  document.getElementById("autoMode").checked = !!s.autoMode;
  document.getElementById("includePinned").checked = !!s.includePinned;
  renderGeoList(s.geometry || {});
  await renderWinList();
}

function renderGeoList(geo) {
  const el = document.getElementById("geoList");
  el.textContent = "";
  Object.keys(ROLE_LABELS).filter(r => r !== "none").forEach(r => {
    const g = geo[r];
    const line = document.createElement("div");
    line.textContent = g ? (ROLE_LABELS[r] + ": " + g.width + "x" + g.height + " @ " + g.left + "," + g.top)
                         : (ROLE_LABELS[r] + ": 未登録");
    el.appendChild(line);
  });
}

async function renderWinList() {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
  const list = document.getElementById("winList");
  list.innerHTML = "";
  let skippedMinimized = 0;
  for (const w of wins) {
    if (w.state === "minimized") { skippedMinimized++; continue; }
    const active = (w.tabs || []).find(t => t.active) || (w.tabs || [])[0] || {};
    const div = document.createElement("div");
    div.className = "win";
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = active.title || "(タイトルなし)";
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = (active.url || "") + " / " + w.width + "x" + w.height + " @ " + w.left + "," + w.top + " / タブ " + (w.tabs || []).length + "件";
    const sel = document.createElement("select");
    sel.dataset.windowId = w.id;
    sel.dataset.geo = JSON.stringify({ left: w.left, top: w.top, width: w.width, height: w.height });
    for (const key of Object.keys(ROLE_LABELS)) {
      const opt = document.createElement("option");
      opt.value = key; opt.textContent = ROLE_LABELS[key];
      if (key === "none") opt.selected = true;
      sel.appendChild(opt);
    }
    // Suggest a role from the active tab URL
    chrome.runtime.sendMessage({ type: "classify", url: active.url || "" }, (res) => {
      if (res && res.role) sel.value = res.role;
    });
    div.appendChild(title); div.appendChild(meta); div.appendChild(sel);
    list.appendChild(div);
  }
  if (skippedMinimized > 0) {
    const note = document.createElement("div");
    note.className = "hint";
    note.textContent = "最小化中のウィンドウ " + skippedMinimized + "件は、座標が正しく取れないため学習対象から外しています。";
    list.appendChild(note);
  }
}

document.getElementById("autoMode").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ autoMode: e.target.checked });
  setStatus(e.target.checked ? "自動モード ON" : "自動モード OFF (自由に使えます)");
});

document.getElementById("includePinned").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ includePinned: e.target.checked });
  setStatus(e.target.checked ? "固定タブも振り分けます" : "固定タブは無視します");
});

document.getElementById("sortBtn").addEventListener("click", () => {
  setStatus("振り分け中...");
  chrome.runtime.sendMessage({ type: "sortAll" }, (res) => {
    if (!res || !res.ok) { setStatus("失敗しました: " + (res && res.error ? res.error : "応答なし")); return; }
    const r = res.result;
    let msg = "完了: 移動 " + r.moved + "件 / 新規窓 " + r.created + "件 / そのまま " + r.skipped + "件";
    if (r.failed) msg += " / 失敗 " + r.failed + "件 (閉じられたタブなど)";
    if (r.noGeometry && r.noGeometry.length) {
      msg += " / 配置未登録で飛ばした役割: " + r.noGeometry.map(x => ROLE_LABELS[x]).join(", ");
    }
    setStatus(msg);
  });
});

document.getElementById("saveGeoBtn").addEventListener("click", async () => {
  const s = await chrome.storage.local.get(["geometry"]);
  const geo = s.geometry || {};
  const roleWindows = {};
  document.querySelectorAll("#winList select").forEach(sel => {
    if (sel.value === "none") return;
    geo[sel.value] = JSON.parse(sel.dataset.geo);
    roleWindows[sel.value] = Number(sel.dataset.windowId);
  });
  await chrome.storage.local.set({ geometry: geo });
  await chrome.storage.session.set({ roleWindows });
  renderGeoList(geo);
  setStatus("配置を保存しました");
});

document.getElementById("openOptions").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

init();
