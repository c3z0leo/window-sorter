const KEYS = ["video", "ai", "edit", "preview"];
const DEFAULTS = {
  video: ["youtube.com", "twitch.tv", "nicovideo.jp", "tver.jp"],
  ai: ["gemini.google.com", "claude.ai", "chatgpt.com", "chat.openai.com", "perplexity.ai", "copilot.microsoft.com", "muse.ai"],
  edit: [],
  preview: []
};
const DEFAULT_PREVIEW_RULE = { enabled: true, keywords: ["preview"] };

function lines(id) {
  return document.getElementById(id).value.split("\n").map(x => x.trim().toLowerCase()).filter(Boolean);
}
function fill(domains, rule) {
  for (const k of KEYS) document.getElementById(k).value = (domains[k] || []).join("\n");
  document.getElementById("previewEnabled").checked = !!rule.enabled;
  document.getElementById("previewKeywords").value = (rule.keywords || []).join("\n");
}

async function init() {
  const s = await chrome.storage.local.get(["domains", "previewRule"]);
  const d = Object.assign({}, DEFAULTS, s.domains || {});
  const rule = Object.assign({}, DEFAULT_PREVIEW_RULE, s.previewRule || {});
  fill(d, rule);
}

document.getElementById("save").addEventListener("click", async () => {
  const domains = {};
  for (const k of KEYS) domains[k] = lines(k);
  domains.other = [];
  const previewRule = {
    enabled: document.getElementById("previewEnabled").checked,
    keywords: lines("previewKeywords")
  };
  await chrome.storage.local.set({ domains, previewRule });
  document.getElementById("status").textContent = "保存しました";
});

document.getElementById("reset").addEventListener("click", async () => {
  const domains = Object.assign({}, DEFAULTS, { other: [] });
  await chrome.storage.local.set({ domains, previewRule: DEFAULT_PREVIEW_RULE });
  fill(DEFAULTS, DEFAULT_PREVIEW_RULE);
  document.getElementById("status").textContent = "初期値に戻しました";
});

init();
