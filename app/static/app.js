/* GitDuo – Oberfläche: links lokales Repository, rechts GitHub */
"use strict";

// =====================================================================  Helfer
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;            // nur für eigene, statische Inhalte
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  const add = (c) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) return c.forEach(add);
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}
const fill = (el, ...kids) => { el.replaceChildren(); kids.flat().forEach((k) => k && el.appendChild(k instanceof Node ? k : document.createTextNode(k))); return el; };

function toast(msg, kind = "ok", ms) {
  const el = h("div", { class: "toast " + kind }, msg);
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), ms || (kind === "err" ? 9000 : 3500));
}

let busyCount = 0;
function busy(on, label) {
  busyCount += on ? 1 : -1;
  let el = $("#busy");
  if (busyCount > 0) {
    if (!el) { el = h("div", { class: "busy", id: "busy" }, h("span", { class: "spin" }), h("span", { id: "busyTxt" })); document.body.appendChild(el); }
    $("#busyTxt").textContent = label || t("Bitte warten …");
  } else if (el) el.remove();
}

async function api(name, params = {}, opts = {}) {
  if (opts.busy) busy(true, opts.busy === true ? null : opts.busy);
  try {
    const r = await fetch("/api/" + name, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Session": window.SESSION },
      body: JSON.stringify(params),
    });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || "Fehler");
    return j.data;
  } finally {
    if (opts.busy) busy(false);
  }
}

/** Aktion ausführen, Ergebnis melden, Ansicht aktualisieren */
async function act(name, params = {}, okMsg, opts = {}) {
  try {
    const r = await api(name, params, { busy: opts.busyText || true });
    if (okMsg) toast(typeof okMsg === "function" ? okMsg(r) : okMsg);
    if (opts.refresh !== false) await refreshAll();
    else refreshLog();
    return r ?? true;
  } catch (e) {
    toast(e.message, "err");
    refreshLog();
    return null;
  }
}

function relTime(ts) {
  if (!ts) return "";
  if (typeof ts === "string") ts = Date.parse(ts) / 1000;
  const d = Date.now() / 1000 - ts;
  const en = LANG === "en";
  if (d < 60) return en ? "just now" : "gerade eben";
  if (d < 3600) return en ? `${Math.floor(d / 60)} min ago` : `vor ${Math.floor(d / 60)} Min.`;
  if (d < 86400) return en ? `${Math.floor(d / 3600)} h ago` : `vor ${Math.floor(d / 3600)} Std.`;
  if (d < 86400 * 30) return en ? `${Math.floor(d / 86400)} d ago` : `vor ${Math.floor(d / 86400)} Tg.`;
  return new Date(ts * 1000).toLocaleDateString(en ? "en-GB" : "de-DE");
}
const fullTime = (ts) => new Date((typeof ts === "string" ? Date.parse(ts) / 1000 : ts) * 1000).toLocaleString(LANG === "en" ? "en-GB" : "de-DE");
const short = (s) => (s || "").slice(0, 7);
const store = { get(k, d) { try { const v = localStorage.getItem("gitduo." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("gitduo." + k, JSON.stringify(v)); } catch { /* ignore */ } } };

// =====================================================================  Dialoge
function modal({ title, body, buttons, wide }) {
  return new Promise((resolve) => {
    const ov = h("div", { class: "overlay" });
    const close = (v) => { ov.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") close(null); };
    document.addEventListener("keydown", onKey);
    const foot = h("div", { class: "mf" });
    (buttons || [{ label: t("OK"), value: true, primary: true }]).forEach((b) => {
      foot.appendChild(h("button", { class: "btn " + (b.primary ? "primary" : "") + (b.danger ? " danger fill" : ""),
        onclick: () => close(typeof b.value === "function" ? b.value() : b.value) }, b.label));
    });
    ov.appendChild(h("div", { class: "modal" + (wide ? " wide" : "") }, h("h3", {}, title), h("div", { class: "mb" }, body), foot));
    ov.addEventListener("mousedown", (e) => { if (e.target === ov) close(null); });
    document.body.appendChild(ov);
    const first = ov.querySelector("input:not([type=checkbox]),textarea,select");
    if (first) setTimeout(() => first.focus(), 30);
  });
}

/** Formular-Dialog. fields: [{name,label,type,value,options,hint,placeholder}] */
function form(title, fields, okLabel, opts = {}) {
  const els = {};
  const body = h("div", {}, opts.intro ? h("p", { class: "muted", style: { marginTop: 0 } }, opts.intro) : null,
    fields.map((f) => {
      let input;
      if (f.type === "select") input = h("select", {}, f.options.map((o) => h("option", { value: o.value ?? o, selected: (o.value ?? o) === f.value }, o.label ?? o)));
      else if (f.type === "textarea") input = h("textarea", { rows: f.rows || 5, placeholder: f.placeholder || "" }, f.value || "");
      else if (f.type === "checkbox") input = h("input", { type: "checkbox", checked: f.value });
      else input = h("input", { type: f.type || "text", value: f.value || "", placeholder: f.placeholder || "", spellcheck: "false" });
      els[f.name] = input;
      input.addEventListener("keydown", (e) => { if (e.key === "Enter" && f.type !== "textarea") { e.preventDefault(); okBtn()?.click(); } });
      if (f.type === "checkbox") return h("div", { class: "field check" }, input, h("label", {}, f.label), f.hint ? h("span", { class: "hint" }, f.hint) : null);
      return h("div", { class: "field" }, h("label", {}, f.label), f.browse ? h("div", { style: { display: "flex", gap: "6px" } }, input,
        h("button", { class: "btn", type: "button", onclick: async () => { const p = await pickDir(input.value, f.browseTitle); if (p) input.value = p; } }, t("Durchsuchen …"))) : input,
      f.hint ? h("span", { class: "hint" }, f.hint) : null);
    }));
  const okBtn = () => document.querySelector(".overlay:last-child .btn.primary");
  return modal({ title, body, wide: opts.wide, buttons: [{ label: t("Abbrechen"), value: null },
    { label: okLabel || t("OK"), primary: true, value: () => Object.fromEntries(Object.entries(els).map(([k, e]) => [k, e.type === "checkbox" ? e.checked : e.value])) }] });
}

const confirmBox = (title, text, okLabel, danger) =>
  modal({ title, body: h("p", { style: { whiteSpace: "pre-wrap" } }, text), buttons: [{ label: t("Abbrechen"), value: false }, { label: okLabel || t("OK"), value: true, primary: !danger, danger }] });

async function pickDir(start, title) {
  let cur = start || "~", chosen = null;
  const list = h("div", { class: "dirlist" });
  const pathIn = h("input", { type: "text", value: cur, spellcheck: "false" });
  async function load(p) {
    try {
      const r = await api("list_dir", { path: p });
      cur = r.path; pathIn.value = r.path;
      fill(list, h("div", { ondblclick: () => load(r.parent), onclick: () => load(r.parent) }, "⬆  ..",),
        r.dirs.map((d) => h("div", { onclick: () => load(r.path + "/" + d.name) }, d.git ? "📦" : "📁", " ", d.name, d.git ? h("span", { class: "pill local" }, "git") : null)));
    } catch (e) { toast(e.message, "err"); }
  }
  pathIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); load(pathIn.value); } });
  load(cur);
  const res = await modal({ title: title || t("Ordner wählen"), wide: true,
    body: h("div", {}, h("div", { class: "field" }, h("label", {}, t("Pfad")), pathIn), list,
      h("p", { class: "hint muted" }, t("📦 = Ordner ist bereits ein Git-Repository. Ordner anklicken zum Öffnen."))),
    buttons: [{ label: t("Abbrechen"), value: null }, { label: t("Diesen Ordner wählen"), primary: true, value: () => cur }] });
  chosen = res;
  return chosen;
}

let menuEl = null;
function contextMenu(x, y, items) {
  closeMenu();
  menuEl = h("div", { class: "menu" }, items.map((it) => it === "-" ? h("hr") :
    h("button", { class: it.danger ? "danger" : "", onclick: () => { closeMenu(); it.run(); } }, h("span", { style: { width: "16px" } }, it.icon || ""), it.label)));
  document.body.appendChild(menuEl);
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  menuEl.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
}
function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
document.addEventListener("mousedown", (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); });

// =====================================================================  Zustand
const S = {
  app: null, info: null, status: { staged: [], unstaged: [], conflicts: [] }, graph: [], branches: null, stashes: [],
  selSha: null, selFile: null, change: null, stashSel: null, filesRef: "WORKTREE", fileSel: null, fileTab: "content",
  gh: { user: null, repos: [], target: null, branch: null, branches: [], path: "", issueState: "open", pullState: "open", issueSel: null, pullSel: null, commitSel: null },
  sync: { branch: null, worktree: true, file: null }, search: "", allRefs: true,
  views: { left: "graph", right: "repos" },
};

// =====================================================================  Laden / Aktualisieren
async function refreshAll() {
  if (!S.info && !S.app?.repo) { renderLeft(); refreshLog(); return; }
  try {
    const [info, status, graph, branches, stashes] = await Promise.all([
      api("repo_info"), api("status"), api("graph", { search: S.search, all: S.allRefs }), api("branches"), api("stashes")]);
    Object.assign(S, { info, status, graph, branches, stashes });
    if (info.github && !S.gh.target && (!S.gh.repos.length || S.gh.repos.some((x) => x.full_name.toLowerCase() === `${info.github.owner}/${info.github.repo}`.toLowerCase()))) setTarget(info.github.owner, info.github.repo, false);
  } catch (e) {
    S.info = null;
    toast(e.message, "err");
  }
  renderHeader(); renderLeft(); renderRight(true); refreshLog();
}

async function refreshLog() {
  try {
    const log = await api("log");
    $("#logN").textContent = log.length;
    fill($("#logList"), log.slice().reverse().map((l) => h("div", { class: "logline" + (l.rc ? " err" : "") },
      h("span", { class: "muted" }, l.time, "  "), h("span", { class: "c" }, l.cmd), l.rc ? h("span", { class: "pill err", style: { marginLeft: "6px" } }, "rc " + l.rc) : null,
      (l.err || l.out) ? h("pre", {}, (l.err || "") + (l.out ? (l.err ? "\n" : "") + l.out : "")) : null)));
  } catch { /* ignore */ }
}

function renderHeader() {
  const i = S.info;
  $("#repoName").textContent = i ? i.name : t("Kein Repository");
  $("#repoPath").textContent = i ? i.path : t("Klicken zum Öffnen");
  $("#leftSub").textContent = i ? `${i.branch} · ${i.head}` : "";
  const a = $("#aheadCnt"), b = $("#behindCnt");
  a.classList.toggle("hidden", !i || !i.ahead); a.textContent = i?.ahead || "";
  b.classList.toggle("hidden", !i || !i.behind); b.textContent = i?.behind || "";
  $("#sbBranch").textContent = i ? "⎇ " + i.branch : "";
  $("#sbTrack").textContent = i ? (i.upstream ? `${i.upstream}  ↑${i.ahead} ↓${i.behind}` : t("kein Upstream")) : "";
  $("#sbState").textContent = i?.state ? "⚠ " + t("Vorgang läuft: ") + i.state : "";
  const nCh = S.status.staged.length + S.status.unstaged.length;
  $("#nChanges").textContent = nCh;
  $("#nStash").textContent = S.stashes.length;
  const nc = $("#nConf"); nc.textContent = S.status.conflicts.length; nc.classList.toggle("alert", S.status.conflicts.length > 0);
}

// =====================================================================  Tabs / Splitter
function showView(pane, view) {
  S.views[pane] = view;
  $$(`.tabs[data-pane=${pane}] .tab`).forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  $$(`#${pane}Body .view`).forEach((v) => v.classList.toggle("active", v.id === "v-" + view));
  store.set("view." + pane, view);
  pane === "left" ? renderLeft() : renderRight();
}
$$(".tabs").forEach((nav) => nav.addEventListener("click", (e) => {
  const b = e.target.closest(".tab"); if (b) showView(nav.dataset.pane, b.dataset.view);
}));

(function splitter() {
  const sp = $("#splitter"), left = $("#left");
  const w = store.get("splitW", null); if (w) left.style.flexBasis = w;
  sp.addEventListener("mousedown", (e) => {
    e.preventDefault(); sp.classList.add("drag");
    const move = (ev) => { const pct = Math.min(80, Math.max(20, ev.clientX / innerWidth * 100)); left.style.flexBasis = pct + "%"; };
    const up = () => { sp.classList.remove("drag"); document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); store.set("splitW", left.style.flexBasis); };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  });
  sp.addEventListener("dblclick", () => { left.style.flexBasis = "50%"; store.set("splitW", "50%"); });
})();

function hsplit(top) {
  const bar = h("div", { class: "hsplit", title: t("Höhe verschieben") });
  bar.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const startY = e.clientY, startH = top.getBoundingClientRect().height;
    const move = (ev) => { top.style.flex = "none"; top.style.height = Math.max(80, startH + ev.clientY - startY) + "px"; store.set("graphH", top.style.height); };
    const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  });
  return bar;
}

// =====================================================================  LINKS
function renderLeft() {
  const v = S.views.left;
  const el = $("#v-" + v);
  if (!S.info) {
    $$("#leftBody .view").forEach((x) => x.replaceChildren());
    fill(el, noRepo());
    return;
  }
  ({ graph: renderGraph, changes: renderChanges, branches: renderBranches, stash: renderStash, conflicts: renderConflicts, files: renderFiles }[v])(el);
}

function noRepo() {
  const recent = S.app?.config?.recent || [];
  return h("div", { class: "scroll" }, h("div", { class: "empty" },
    h("h3", {}, t("Kein lokales Repository geöffnet")),
    h("p", {}, t("Öffne einen vorhandenen Ordner, lege ein neues Repository an oder klone eines aus deinem GitHub-Konto (rechts).")),
    h("div", { style: { display: "flex", gap: "8px", justifyContent: "center" } },
      h("button", { class: "btn primary", onclick: openRepoDialog }, t("Repository öffnen …")),
      h("button", { class: "btn", onclick: initRepoDialog }, t("Neues Repository …"))),
    recent.length ? h("div", { style: { marginTop: "22px", textAlign: "left", maxWidth: "520px", marginInline: "auto" } },
      h("div", { class: "grp-h" }, t("Zuletzt geöffnet")),
      h("ul", { class: "flist" }, recent.map((p) => h("li", { onclick: () => openRepo(p) }, "📦 ", h("span", {}, p))))) : null));
}

async function openRepo(path) {
  const r = await act("open_repo", { path }, null, { refresh: false });
  if (r) { S.info = r; S.selSha = null; S.change = null; S.gh.target = null; S.app = await api("app_info"); if (r.github) setTarget(r.github.owner, r.github.repo, false); await refreshAll(); toast(t("Geöffnet: ") + r.name); }
}
async function openRepoDialog() {
  const recent = S.app?.config?.recent || [];
  const p = await pickDir(recent[0] ? recent[0].replace(/\/[^/]+$/, "") : "~", t("Repository-Ordner öffnen"));
  if (p) openRepo(p);
}
async function initRepoDialog() {
  const v = await form(t("Neues lokales Repository"), [{ name: "path", label: t("Ordner (wird angelegt, falls nicht vorhanden)"), value: (S.app?.config?.clone_dir || "~") + "/neues-projekt", browse: true }], t("Anlegen"));
  if (v) { const r = await act("init_repo", v, t("Repository angelegt")); if (r) { S.app = await api("app_info"); } }
}

// ------------------------------------------------------------------ Graph
const LANE = 14, ROW = 28;
const laneX = (j) => 9 + j * LANE;
const laneC = (c) => `var(--l${c % 8})`;

function graphSvg(c, width, opts = {}) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", width); svg.setAttribute("height", ROW);
  const line = (d, color, dash) => { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); p.setAttribute("stroke", color); p.setAttribute("stroke-width", "2"); p.setAttribute("fill", "none"); if (dash) p.setAttribute("stroke-dasharray", "3 3"); svg.appendChild(p); };
  const xc = laneX(c.col), mid = ROW / 2;
  c.through.forEach((j, i) => line(`M${laneX(j)} 0V${ROW}`, laneC(c.through_colors[i])));
  c.into.forEach((j) => { const x = laneX(j); line(x === xc ? `M${x} 0V${mid}` : `M${x} 0C${x} ${mid - 2},${xc} ${mid - 8},${xc} ${mid}`, laneC(c.color)); });
  c.outs.forEach((k, i) => { const x = laneX(k); line(x === xc ? `M${xc} ${mid}V${ROW}` : `M${xc} ${mid}C${xc} ${mid + 8},${x} ${mid + 2},${x} ${ROW}`, laneC(c.out_colors[i])); });
  if (opts.wipAbove) line(`M${xc} 0V${mid}`, "var(--muted)", true);
  const circ = document.createElementNS(ns, "circle");
  circ.setAttribute("cx", xc); circ.setAttribute("cy", mid); circ.setAttribute("r", c.parents.length > 1 ? 4 : 5);
  circ.setAttribute("fill", c.parents.length > 1 ? "var(--panel)" : laneC(c.color));
  circ.setAttribute("stroke", laneC(c.color)); circ.setAttribute("stroke-width", c.parents.length > 1 ? 3 : 2);
  svg.appendChild(circ);
  if (opts.head) { const r2 = document.createElementNS(ns, "circle"); r2.setAttribute("cx", xc); r2.setAttribute("cy", mid); r2.setAttribute("r", 8); r2.setAttribute("fill", "none"); r2.setAttribute("stroke", laneC(c.color)); r2.setAttribute("stroke-width", "1.5"); svg.appendChild(r2); }
  return svg;
}

function refBadges(refs) {
  const remotes = (S.info?.remotes || []).map((r) => r.name);
  const locals = new Set((S.branches?.local || []).map((b) => b.name));
  return refs.map((r) => {
    if (r === "HEAD") return h("span", { class: "ref head" }, "HEAD");
    if (r.startsWith("HEAD -> ")) return h("span", { class: "ref head", title: t("Aktueller Branch") }, "✔ ", r.slice(8));
    if (r.startsWith("tag: ")) return h("span", { class: "ref tag", title: "Tag" }, "🏷 ", r.slice(5));
    if (locals.has(r)) return h("span", { class: "ref local", title: t("Lokaler Branch") }, "💻 ", r);
    if (remotes.includes(r.split("/")[0])) return h("span", { class: "ref remote", title: t("Branch auf GitHub/Remote") }, "☁ ", r);
    return h("span", { class: "ref local" }, r);
  });
}

function renderGraph(el) {
  const g = S.graph;
  const maxW = Math.min(16, Math.max(2, ...g.map((c) => c.width)));
  const gw = maxW * LANE + 12;
  const dirty = S.status.staged.length + S.status.unstaged.length;
  const headIdx = g.findIndex((c) => c.refs.some((r) => r === "HEAD" || r.startsWith("HEAD -> ")));
  const list = h("div", { class: "graph-list", style: { "--gw": gw + "px" } });
  const savedH = store.get("graphH", null);
  if (savedH) { list.style.flex = "none"; list.style.height = savedH; }
  list.appendChild(h("div", { class: "grow head-row" }, h("div", { style: { paddingLeft: "8px" } }, t("Graph")), h("div", {}, t("Commit-Nachricht")), h("div", {}, t("Autor")), h("div", {}, t("Datum")), h("div", {}, "SHA")));
  if (dirty && headIdx >= 0 && !S.search) {
    const hc = g[headIdx];
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg"); svg.setAttribute("width", gw); svg.setAttribute("height", ROW);
    const xc = laneX(hc.col);
    svg.innerHTML = `<path d="M${xc} ${ROW / 2}V${ROW}" stroke="var(--muted)" stroke-width="2" stroke-dasharray="3 3"/><circle cx="${xc}" cy="${ROW / 2}" r="5" fill="var(--panel)" stroke="var(--muted)" stroke-width="2" stroke-dasharray="2 2"/>`;
    list.appendChild(h("div", { class: "grow wip", onclick: () => showView("left", "changes"), title: t("Nicht committete Änderungen – klicken zum Bearbeiten") },
      h("div", {}, svg), h("div", { class: "msg" }, h("span", { class: "s" }, `// WIP – ${dirty} ${t("geänderte Datei(en)")}`)), h("div", { class: "au" }, ""), h("div", { class: "dt" }, ""), h("div", { class: "sh" }, "")));
  }
  g.forEach((c, i) => {
    const row = h("div", { class: "grow" + (c.sha === S.selSha ? " sel" : ""), "data-sha": c.sha,
      onclick: () => { S.selSha = c.sha; S.selFile = null; $$(".grow.sel", list).forEach((x) => x.classList.remove("sel")); row.classList.add("sel"); loadDetail(c.sha); },
      oncontextmenu: (e) => { e.preventDefault(); commitMenu(e.clientX, e.clientY, c); } },
    h("div", {}, graphSvg(c, gw, { head: i === headIdx, wipAbove: dirty && i === headIdx && !S.search && !c.into.length })),
    h("div", { class: "msg" }, refBadges(c.refs), h("span", { class: "s", title: c.subject }, c.subject)),
    h("div", { class: "au", title: c.email }, c.author), h("div", { class: "dt", title: fullTime(c.time) }, relTime(c.time)), h("div", { class: "sh" }, short(c.sha)));
    list.appendChild(row);
  });
  if (!g.length) list.appendChild(h("div", { class: "empty" }, S.search ? t("Keine Treffer.") : t("Noch keine Commits.")));
  const detail = h("div", { class: "detail", id: "commitDetail" }, h("div", { class: "empty", style: { flex: 1 } }, t("Commit auswählen, um Details und Änderungen zu sehen. Rechtsklick öffnet das Aktionsmenü.")));
  const search = h("input", { type: "search", placeholder: t("Commits durchsuchen (Nachricht) …"), value: S.search });
  search.addEventListener("keydown", async (e) => { if (e.key === "Enter") { S.search = search.value; S.graph = await api("graph", { search: S.search, all: S.allRefs }); renderGraph(el); } });
  const allCb = h("input", { type: "checkbox", checked: S.allRefs, onchange: async (e) => { S.allRefs = e.target.checked; S.graph = await api("graph", { search: S.search, all: S.allRefs }); renderGraph(el); } });
  fill(el, h("div", { class: "toolbar" }, search, h("label", { class: "muted", style: { display: "flex", gap: "4px", alignItems: "center" } }, allCb, t("alle Branches")),
    h("span", { class: "muted" }, `${g.length} ${t("Commits")}`), h("div", { style: { flex: 1 } }),
    h("span", { class: "muted", style: { fontSize: "11px" } }, "💻 ", t("lokal"), "  ☁ ", t("GitHub/Remote"), "  🏷 Tag")),
  h("div", { class: "graph-wrap" }, list, hsplit(list), detail));
  if (S.selSha && g.some((c) => c.sha === S.selSha)) loadDetail(S.selSha);
}

async function loadDetail(sha) {
  const box = $("#commitDetail"); if (!box) return;
  try {
    const d = await api("commit_details", { sha });
    const side = h("div", { class: "detail-side" },
      h("div", { class: "kv" }, h("h4", {}, d.message),
        h("div", { class: "meta" }, d.author, " <", d.email, ">"), h("div", { class: "meta" }, fullTime(d.time)),
        h("div", { class: "meta mono" }, "SHA ", d.sha), d.parents.length ? h("div", { class: "meta mono" }, t("Eltern: "), d.parents.map(short).join(", ")) : null,
        d.stat ? h("div", { class: "meta" }, d.stat) : null,
        h("div", { class: "actions" },
          h("button", { class: "btn sm", onclick: () => doCheckout(d.sha) }, t("Auschecken")),
          h("button", { class: "btn sm", onclick: () => newBranch(d.sha) }, t("Branch hier")),
          h("button", { class: "btn sm", onclick: () => newTag(d.sha) }, t("Tag hier")),
          h("button", { class: "btn sm", onclick: () => cherryPick(d.sha) }, "Cherry-Pick"),
          h("button", { class: "btn sm", onclick: () => revertCommit(d.sha) }, "Revert"),
          h("button", { class: "btn sm", onclick: (e) => resetMenu(e, d.sha) }, "Reset ▾"))),
      h("ul", { class: "flist" }, d.files.map((f) => h("li", { class: S.selFile === f.path ? "sel" : "", onclick: (e) => { S.selFile = f.path; $$("li.sel", side).forEach((x) => x.classList.remove("sel")); e.currentTarget.classList.add("sel"); showCommitFileDiff(sha, f.path); } },
        h("span", { class: "code c-" + f.code }, f.code), h("span", { class: "p", title: f.path }, f.path)))));
    const main = h("div", { class: "detail-main", id: "commitDiff" }, h("div", { class: "empty" }, t("Datei links auswählen, um den Diff zu sehen.")));
    fill(box, side, main);
    const f0 = S.selFile && d.files.some((f) => f.path === S.selFile) ? S.selFile : d.files[0]?.path;
    if (f0) { S.selFile = f0; $$("li", side).find((li) => li.textContent.endsWith(f0))?.classList.add("sel"); showCommitFileDiff(sha, f0); }
  } catch (e) { fill(box, h("div", { class: "empty" }, e.message)); }
}

async function showCommitFileDiff(sha, path) {
  const r = await api("diff", { sha, path });
  fill($("#commitDiff"), renderDiff(r.diff, path));
}

function commitMenu(x, y, c) {
  const branchesHere = c.refs.filter((r) => (S.branches?.local || []).some((b) => b.name === r.replace("HEAD -> ", ""))).map((r) => r.replace("HEAD -> ", ""));
  contextMenu(x, y, [
    ...branchesHere.map((b) => ({ icon: "✔", label: t("Branch auschecken: ") + b, run: () => doCheckout(b) })),
    { icon: "⎇", label: t("Neuen Branch hier erstellen …"), run: () => newBranch(c.sha) },
    { icon: "🏷", label: t("Tag hier erstellen …"), run: () => newTag(c.sha) },
    { icon: "↪", label: t("Diesen Commit auschecken (detached HEAD)"), run: () => doCheckout(c.sha) },
    "-",
    { icon: "🍒", label: t("Cherry-Pick in aktuellen Branch"), run: () => cherryPick(c.sha) },
    { icon: "↶", label: t("Revert (Gegen-Commit erstellen)"), run: () => revertCommit(c.sha) },
    "-",
    { icon: "⟲", label: t("Reset soft – Änderungen bleiben gestaged"), run: () => doReset(c.sha, "soft") },
    { icon: "⟲", label: t("Reset mixed – Änderungen bleiben im Arbeitsverzeichnis"), run: () => doReset(c.sha, "mixed") },
    { icon: "⚠", label: t("Reset hard – Änderungen verwerfen"), danger: true, run: () => doReset(c.sha, "hard") },
    "-",
    { icon: "⧉", label: t("SHA kopieren"), run: () => { navigator.clipboard?.writeText(c.sha); toast(t("SHA kopiert")); } },
    S.gh.target ? { icon: "☁", label: t("Auf GitHub in Commits suchen"), run: () => { showView("right", "ghcommits"); } } : null,
  ].filter(Boolean));
}
function resetMenu(e, sha) {
  const r = e.target.getBoundingClientRect();
  contextMenu(r.left, r.bottom + 2, [
    { label: "soft", run: () => doReset(sha, "soft") }, { label: "mixed", run: () => doReset(sha, "mixed") },
    { label: "hard", danger: true, run: () => doReset(sha, "hard") }]);
}

// ------------------------------------------------------------------ Diff-Darstellung
function renderDiff(text, path, hunkActions) {
  const wrap = h("div", { class: "diff" });
  if (!text || !text.trim()) { wrap.appendChild(h("div", { class: "empty" }, t("Keine Unterschiede (oder Binärdatei)."))); return wrap; }
  const head = h("div", { class: "fh" }, h("b", {}, path || ""));
  wrap.appendChild(head);
  let oldN = 0, newN = 0, hunk = -1;
  for (const ln of text.split("\n")) {
    if (ln.startsWith("@@")) {
      hunk++;
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(ln);
      oldN = m ? +m[1] : 0; newN = m ? +m[2] : 0;
      const idx = hunk;
      wrap.appendChild(h("div", { class: "hh" }, h("span", { class: "mono" }, ln), h("span", { style: { flex: 1 } }),
        (hunkActions || []).map((a) => h("button", { class: "btn sm" + (a.danger ? " danger" : ""), onclick: () => a.run(idx) }, a.label))));
      continue;
    }
    if (hunk < 0) {
      if (ln.startsWith("Binary files")) wrap.appendChild(h("div", { class: "empty" }, t("Binärdatei – keine Textansicht")));
      continue;
    }
    if (ln.startsWith("\\")) continue;
    const c = ln[0];
    if (c === "+") wrap.appendChild(h("div", { class: "ln add" }, h("span", { class: "no" }, ""), h("span", { class: "no" }, newN++), h("span", { class: "tx" }, ln)));
    else if (c === "-") wrap.appendChild(h("div", { class: "ln del" }, h("span", { class: "no" }, oldN++), h("span", { class: "no" }, ""), h("span", { class: "tx" }, ln)));
    else if (c === " ") wrap.appendChild(h("div", { class: "ln" }, h("span", { class: "no" }, oldN++), h("span", { class: "no" }, newN++), h("span", { class: "tx" }, ln)));
  }
  return wrap;
}

// ------------------------------------------------------------------ Änderungen (Staging)
function renderChanges(el) {
  const st = S.status;
  const fileLi = (f, staged) => h("li", {
    class: S.change && S.change.path === f.path && S.change.staged === staged ? "sel" : "",
    onclick: () => { S.change = { path: f.path, staged, untracked: f.code === "?" }; renderChanges(el); },
    ondblclick: () => staged ? act("unstage", { paths: [f.path] }) : act("stage", { paths: [f.path] }),
  }, h("span", { class: "code c-" + (f.code === "?" ? "A" : f.code) }, f.code === "?" ? "+" : f.code), h("span", { class: "p", title: f.path }, f.path),
  h("span", { class: "acts" },
    !staged ? h("button", { class: "ib", title: t("Verwerfen"), onclick: (e) => { e.stopPropagation(); discardFile(f); } }, "🗑") : null,
    h("button", { class: "ib", title: staged ? t("Unstagen") : t("Stagen"), onclick: (e) => { e.stopPropagation(); act(staged ? "unstage" : "stage", { paths: [f.path] }); } }, staged ? "−" : "+")));

  const msg = h("input", { type: "text", id: "cmSummary", placeholder: t("Zusammenfassung (Pflicht)"), value: S.draftSummary || "", oninput: (e) => { S.draftSummary = e.target.value; } });
  const desc = h("textarea", { rows: 3, id: "cmDesc", placeholder: t("Beschreibung (optional)") }, S.draftDesc || "");
  desc.addEventListener("input", (e) => { S.draftDesc = e.target.value; });
  const amend = h("input", { type: "checkbox", checked: S.amend, onchange: async (e) => { S.amend = e.target.checked; if (S.amend && !msg.value) { const m = await api("last_message"); const [s0, ...rest] = m.split("\n"); msg.value = S.draftSummary = s0; desc.value = S.draftDesc = rest.join("\n").trim(); } } });
  const doCommit = async (push) => {
    const message = msg.value.trim() + (desc.value.trim() ? "\n\n" + desc.value.trim() : "");
    if (!st.staged.length && !S.amend) { toast(t("Nichts gestaged – zuerst Dateien stagen (+)"), "err"); return; }
    const r = await act("commit", { message, amend: S.amend }, t("Commit erstellt"));
    if (r) { S.draftSummary = S.draftDesc = ""; S.amend = false; S.change = null; if (push) await doPush(); }
  };
  [msg, desc].forEach((x) => x.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); doCommit(false); } }));

  const left = h("div", { class: "left" },
    h("div", { class: "section-h" }, t("Nicht gestaged"), h("span", { class: "pill" }, st.unstaged.length), h("span", { class: "spacer" }),
      h("button", { class: "btn sm", onclick: () => act("stage_all"), disabled: !st.unstaged.length }, t("Alle stagen"))),
    h("div", { class: "lst" }, h("ul", { class: "flist" }, st.unstaged.map((f) => fileLi(f, false))), !st.unstaged.length ? h("div", { class: "empty" }, t("Keine Änderungen")) : null),
    h("div", { class: "section-h" }, t("Gestaged (für Commit)"), h("span", { class: "pill local" }, st.staged.length), h("span", { class: "spacer" }),
      h("button", { class: "btn sm", onclick: () => act("unstage_all"), disabled: !st.staged.length }, t("Alle unstagen"))),
    h("div", { class: "lst" }, h("ul", { class: "flist" }, st.staged.map((f) => fileLi(f, true))), !st.staged.length ? h("div", { class: "empty" }, t("Nichts gestaged")) : null),
    h("div", { class: "commit-box" }, msg, desc,
      h("div", { class: "row" }, h("label", { style: { display: "flex", gap: "4px", alignItems: "center" } }, amend, t("Letzten Commit ändern (amend)")), h("span", { style: { flex: 1 } })),
      h("div", { class: "row" },
        h("button", { class: "btn primary", style: { flex: 1, justifyContent: "center" }, onclick: () => doCommit(false) }, S.amend ? t("Commit ändern") : `${t("Commit")} (${st.staged.length})`),
        h("button", { class: "btn", title: t("Commit erstellen und sofort pushen"), onclick: () => doCommit(true) }, t("Commit & Push"))),
      h("div", { class: "muted", style: { fontSize: "11px" } }, h("kbd", {}, "Strg"), "+", h("kbd", {}, "Enter"), " ", t("= Commit"), " · ", t("Doppelklick auf Datei = stagen/unstagen"))));
  const right = h("div", { class: "scroll", id: "changeDiff" }, h("div", { class: "empty" }, t("Datei auswählen, um die Änderungen zu sehen.")));
  fill(el, h("div", { class: "changes" }, left, right));
  if (S.change) {
    const c = S.change;
    const still = (c.staged ? st.staged : st.unstaged).some((f) => f.path === c.path);
    if (!still) { S.change = null; return; }
    api("diff", { path: c.path, staged: c.staged, untracked: c.untracked }).then((r) => {
      const actions = c.untracked ? [] : c.staged ? [{ label: t("Hunk unstagen"), run: (i) => act("hunk", { path: c.path, index: i, mode: "unstage" }) }]
        : [{ label: t("Hunk stagen"), run: (i) => act("hunk", { path: c.path, index: i, mode: "stage" }) },
          { label: t("Hunk verwerfen"), danger: true, run: async (i) => { if (await confirmBox(t("Hunk verwerfen"), t("Diese Änderungen gehen verloren. Fortfahren?"), t("Verwerfen"), true)) act("hunk", { path: c.path, index: i, mode: "discard" }); } }];
      const d = renderDiff(r.diff, c.path, actions);
      const fh = d.querySelector(".fh");
      if (fh) fh.append(h("span", { class: "pill " + (c.staged ? "local" : "") }, c.staged ? t("gestaged") : c.untracked ? t("neu") : t("nicht gestaged")), h("span", { style: { flex: 1 } }),
        h("button", { class: "btn sm", onclick: () => act("open_path", { path: c.path }, null, { refresh: false }) }, t("Mit System öffnen")),
        h("button", { class: "btn sm primary", onclick: () => act(c.staged ? "unstage" : "stage", { paths: [c.path] }) }, c.staged ? t("Datei unstagen") : t("Datei stagen")));
      fill($("#changeDiff"), d);
    }).catch((e) => toast(e.message, "err"));
  }
}

async function discardFile(f) {
  if (!await confirmBox(t("Änderungen verwerfen"), `${f.path}\n\n${f.code === "?" ? t("Die neue Datei wird gelöscht.") : t("Alle nicht gestagten Änderungen dieser Datei gehen verloren.")}`, t("Verwerfen"), true)) return;
  act("discard", { paths: [f.path], untracked: f.code === "?" }, t("Verworfen"));
}

// ------------------------------------------------------------------ Branches & Tags
function renderBranches(el) {
  const b = S.branches || { local: [], remote: [], tags: [], remotes: [] };
  const flt = (S.branchFilter || "").toLowerCase();
  const m = (n) => !flt || n.toLowerCase().includes(flt);
  const filter = h("input", { type: "search", placeholder: t("Filtern …"), value: S.branchFilter || "", oninput: (e) => { S.branchFilter = e.target.value; renderBranches(el); setTimeout(() => { const i = el.querySelector("input[type=search]"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); } });
  const trackTxt = (x) => { const a = /ahead (\d+)/.exec(x.track), be = /behind (\d+)/.exec(x.track);
    return [a ? h("span", { class: "ahead" }, "↑" + a[1], " ") : null, be ? h("span", { class: "behind" }, "↓" + be[1]) : null, x.track === "[gone]" ? h("span", { class: "pill err" }, t("Remote gelöscht")) : null]; };
  fill(el,
    h("div", { class: "toolbar" }, filter,
      h("button", { class: "btn primary", onclick: () => newBranch() }, "⎇ ", t("Neuer Branch")),
      h("button", { class: "btn", onclick: () => newTag() }, "🏷 ", t("Neuer Tag")),
      h("button", { class: "btn", onclick: addRemote }, "☁ ", t("Remote hinzufügen")),
      h("button", { class: "btn", onclick: () => act("push", { tags: true }, t("Tags gepusht")) }, t("Alle Tags pushen"))),
    h("div", { class: "scroll" },
      h("div", { class: "grp-h" }, "💻 ", t("Lokale Branches"), h("span", { class: "pill" }, b.local.length)),
      h("table", { class: "t" }, h("tr", {}, h("th", {}, t("Name")), h("th", {}, "Upstream"), h("th", {}, t("Letzter Commit")), h("th", {}, t("Datum")), h("th", {}, "")),
        b.local.filter((x) => m(x.name)).map((x) => h("tr", { class: x.current ? "sel" : "", ondblclick: () => !x.current && doCheckout(x.name) },
          h("td", {}, x.current ? h("b", {}, "✔ ", x.name) : x.name), h("td", {}, x.upstream ? [h("span", { class: "muted" }, x.upstream, " "), ...trackTxt(x)] : h("span", { class: "pill warn" }, t("nicht veröffentlicht"))),
          h("td", { class: "muted" }, x.subject), h("td", { class: "muted", title: fullTime(x.time) }, relTime(x.time)),
          h("td", { class: "acts" },
            !x.current ? h("button", { class: "btn sm", onclick: () => doCheckout(x.name) }, t("Auschecken")) : null,
            !x.current ? h("button", { class: "btn sm", onclick: () => doMerge(x.name) }, t("Mergen")) : null,
            h("button", { class: "btn sm", onclick: () => act("push", { branch: x.name, set_upstream: !x.upstream, remote: x.upstream ? x.upstream.split("/")[0] : "origin" }, t("Gepusht: ") + x.name) }, x.upstream ? "Push" : t("Veröffentlichen")),
            h("button", { class: "ib", title: t("Weitere Aktionen"), onclick: (e) => { const r = e.target.getBoundingClientRect(); contextMenu(r.left - 180, r.bottom, [
              { icon: "⤴", label: t("Aktuellen Branch darauf rebasen"), run: () => doRebase(x.name) },
              { icon: "✎", label: t("Umbenennen …"), run: () => renameBranch(x.name) },
              { icon: "⎇", label: t("Neuen Branch davon …"), run: () => newBranch(x.name) },
              S.gh.target ? { icon: "⇄", label: t("Pull Request auf GitHub erstellen …"), run: () => newPull(x.name) } : null,
              "-", { icon: "🗑", label: t("Löschen"), danger: true, run: () => deleteBranch(x) }].filter(Boolean)); } }, "⋯"))))),
      h("div", { class: "grp-h" }, "☁ ", t("Remote-Branches (GitHub)"), h("span", { class: "pill" }, b.remote.length)),
      h("table", { class: "t" }, h("tr", {}, h("th", {}, t("Name")), h("th", {}, t("Letzter Commit")), h("th", {}, t("Datum")), h("th", {}, "")),
        b.remote.filter((x) => m(x.name)).map((x) => h("tr", { ondblclick: () => act("checkout", { track: x.name }, t("Ausgecheckt")) },
          h("td", {}, h("span", { class: "ref remote" }, x.name)), h("td", { class: "muted" }, x.subject), h("td", { class: "muted" }, relTime(x.time)),
          h("td", { class: "acts" },
            h("button", { class: "btn sm", onclick: () => act("checkout", { track: x.name }, t("Ausgecheckt")) }, t("Lokal auschecken")),
            h("button", { class: "btn sm", onclick: () => doMerge(x.name) }, t("Mergen")),
            h("button", { class: "btn sm danger", onclick: async () => { const [rm, ...br] = x.name.split("/"); if (await confirmBox(t("Remote-Branch löschen"), `${x.name}\n${t("wird auf dem Server gelöscht.")}`, t("Löschen"), true)) act("delete_remote_branch", { remote: rm, branch: br.join("/") }, t("Gelöscht")); } }, "🗑"))))),
      h("div", { class: "grp-h" }, "🏷 Tags", h("span", { class: "pill" }, b.tags.length)),
      h("table", { class: "t" }, h("tr", {}, h("th", {}, t("Name")), h("th", {}, "SHA"), h("th", {}, t("Beschreibung")), h("th", {}, "")),
        b.tags.filter((x) => m(x.name)).map((x) => h("tr", {},
          h("td", {}, h("span", { class: "ref tag" }, x.name)), h("td", { class: "mono muted" }, x.sha), h("td", { class: "muted" }, x.subject),
          h("td", { class: "acts" },
            h("button", { class: "btn sm", onclick: () => doCheckout(x.name) }, t("Auschecken")),
            h("button", { class: "btn sm", onclick: () => act("push_tag", { name: x.name }, t("Tag gepusht")) }, "Push"),
            h("button", { class: "btn sm danger", onclick: async () => { if (await confirmBox(t("Tag löschen"), x.name + "\n" + t("(nur lokal)"), t("Löschen"), true)) act("delete_tag", { name: x.name }, t("Tag gelöscht")); } }, "🗑"))))),
      h("div", { class: "grp-h" }, t("Remotes")),
      h("table", { class: "t" }, b.remotes.map((r) => h("tr", {}, h("td", {}, h("b", {}, r.name)), h("td", { class: "mono muted" }, r.url),
        h("td", { class: "acts" }, h("button", { class: "btn sm", onclick: () => act("fetch", { remote: r.name }, t("Abgerufen: ") + r.name) }, "Fetch"),
          h("button", { class: "btn sm danger", onclick: async () => { if (await confirmBox(t("Remote entfernen"), r.name, t("Entfernen"), true)) act("remove_remote", { name: r.name }); } }, "🗑")))))));
}

async function newBranch(start) {
  const v = await form(t("Neuer Branch"), [
    { name: "name", label: t("Name"), placeholder: "feature/neue-funktion" },
    { name: "start", label: t("Ausgangspunkt (Branch, Tag oder SHA)"), value: start || S.info?.branch || "HEAD" },
    { name: "checkout", label: t("Danach auschecken"), type: "checkbox", value: true }], t("Erstellen"));
  if (v && v.name) act("create_branch", v, t("Branch erstellt: ") + v.name);
}
async function newTag(sha) {
  const v = await form(t("Neuer Tag"), [
    { name: "name", label: t("Name"), placeholder: "v1.1" }, { name: "sha", label: t("Commit"), value: sha || "HEAD" },
    { name: "message", label: t("Nachricht (leer = leichtgewichtiger Tag)"), type: "textarea", rows: 2 },
    { name: "push", label: t("Danach zu GitHub pushen"), type: "checkbox", value: false }], t("Erstellen"));
  if (v && v.name) { const r = await act("create_tag", v, t("Tag erstellt: ") + v.name); if (r && v.push) act("push_tag", { name: v.name }, t("Tag gepusht")); }
}
async function addRemote() {
  const v = await form(t("Remote hinzufügen"), [{ name: "name", label: t("Name"), value: S.info?.remotes?.length ? "upstream" : "origin" },
    { name: "url", label: "URL", placeholder: "https://github.com/benutzer/repo.git" }], t("Hinzufügen"));
  if (v && v.name && v.url) act("add_remote", v, t("Remote hinzugefügt"));
}
async function renameBranch(old) {
  const v = await form(t("Branch umbenennen"), [{ name: "new", label: t("Neuer Name"), value: old }], t("Umbenennen"));
  if (v && v.new && v.new !== old) act("rename_branch", { old, new: v.new }, t("Umbenannt"));
}
async function deleteBranch(x) {
  if (x.current) return toast(t("Der aktuelle Branch kann nicht gelöscht werden"), "err");
  const v = await form(t("Branch löschen"), [{ name: "force", label: t("Erzwingen (auch wenn nicht gemergt)"), type: "checkbox", value: false }], t("Löschen"), { intro: `${x.name}` });
  if (v) act("delete_branch", { name: x.name, force: v.force }, t("Gelöscht: ") + x.name);
}
async function doCheckout(name) { await act("checkout", { name }, t("Ausgecheckt: ") + (name.length === 40 ? short(name) : name)); }
async function doMerge(name) {
  const v = await form(t("Mergen"), [
    { name: "mode", label: t("Art"), type: "select", value: "ff", options: [{ value: "ff", label: t("Standard (Fast-Forward wenn möglich)") }, { value: "noff", label: t("Immer Merge-Commit (--no-ff)") }, { value: "squash", label: t("Squash (alles zu einer Änderung zusammenfassen)") }] }],
  t("Mergen"), { intro: `${name}  →  ${S.info.branch}` });
  if (!v) return;
  const r = await act("merge", { name, no_ff: v.mode === "noff", squash: v.mode === "squash" }, t("Merge abgeschlossen"));
  if (!r && S.status.conflicts.length) showView("left", "conflicts");
}
async function doRebase(onto) {
  if (!await confirmBox("Rebase", `${S.info.branch} ${t("wird auf")} ${onto} ${t("neu aufgesetzt. Bereits gepushte Commits werden dabei umgeschrieben.")}`, "Rebase")) return;
  const r = await act("rebase", { onto }, t("Rebase abgeschlossen"));
  if (!r) { await refreshAll(); if (S.status.conflicts.length) showView("left", "conflicts"); }
}
async function cherryPick(sha) { const r = await act("cherry_pick", { sha }, t("Cherry-Pick übernommen")); if (!r && S.status.conflicts.length) showView("left", "conflicts"); }
async function revertCommit(sha) { if (await confirmBox("Revert", t("Neuen Commit erstellen, der die Änderungen von ") + short(sha) + t(" rückgängig macht?"), "Revert")) act("revert", { sha }, t("Revert-Commit erstellt")); }
async function doReset(sha, mode) {
  const txt = { soft: t("HEAD wird verschoben, Änderungen bleiben gestaged."), mixed: t("HEAD wird verschoben, Änderungen bleiben im Arbeitsverzeichnis."), hard: t("ACHTUNG: Alle nicht committeten Änderungen gehen verloren!") }[mode];
  if (await confirmBox(`Reset ${mode} → ${short(sha)}`, txt, "Reset", mode === "hard")) act("reset", { sha, mode }, "Reset " + mode);
}

// ------------------------------------------------------------------ Stash
function renderStash(el) {
  const msg = h("input", { type: "text", placeholder: t("Beschreibung für neuen Stash") });
  const unt = h("input", { type: "checkbox", checked: true });
  const right = h("div", { class: "b", id: "stashDiff" }, h("div", { class: "empty" }, t("Stash auswählen, um den Inhalt zu sehen.")));
  fill(el, h("div", { class: "toolbar" }, msg, h("label", { class: "muted", style: { display: "flex", gap: "4px", alignItems: "center" } }, unt, t("neue Dateien einbeziehen")),
    h("button", { class: "btn primary", onclick: async () => { if (await act("stash_save", { message: msg.value, untracked: unt.checked }, t("Stash erstellt"))) msg.value = ""; } }, t("Stash erstellen"))),
  h("div", { class: "two" }, h("div", { class: "a" }, S.stashes.length ? S.stashes.map((s) => h("div", { class: "issue" + (S.stashSel === s.ref ? " sel" : ""), onclick: () => { S.stashSel = s.ref; renderStash(el); } },
    h("div", { class: "t1" }, h("span", { class: "mono muted" }, s.ref), s.message),
    h("div", { class: "t2" }, relTime(s.time), "  ",
      h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); act("stash_action", { action: "apply", ref: s.ref }, t("Angewendet")); } }, t("Anwenden")),
      h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); act("stash_action", { action: "pop", ref: s.ref }, t("Angewendet und entfernt")); } }, "Pop"),
      h("button", { class: "btn sm danger", onclick: async (e) => { e.stopPropagation(); if (await confirmBox(t("Stash löschen"), s.message, t("Löschen"), true)) act("stash_action", { action: "drop", ref: s.ref }, t("Gelöscht")); } }, "🗑"))))
    : h("div", { class: "empty" }, t("Keine Stashes vorhanden."))), right));
  if (S.stashSel && S.stashes.some((s) => s.ref === S.stashSel)) api("stash_diff", { ref: S.stashSel }).then((d) => fill($("#stashDiff"), renderMultiDiff(d)));
}

function renderMultiDiff(text) {
  const out = h("div", {});
  const parts = text.split(/^(?=diff --git )/m).filter((p) => p.trim());
  if (!parts.length) out.appendChild(h("div", { class: "empty" }, t("Kein Inhalt")));
  parts.forEach((p) => { const m = /^diff --git a\/(.*?) b\//.exec(p); out.appendChild(renderDiff(p, m ? m[1] : "")); });
  return out;
}

// ------------------------------------------------------------------ Konflikte
function renderConflicts(el) {
  const st = S.info.state, cf = S.status.conflicts;
  const banner = st ? h("div", { class: "banner" }, h("b", {}, "⚠ ", { merge: t("Merge läuft"), rebase: t("Rebase läuft"), "cherry-pick": t("Cherry-Pick läuft"), revert: t("Revert läuft") }[st] || st),
    h("span", {}, cf.length ? `${cf.length} ${t("Datei(en) mit Konflikten")}` : t("Alle Konflikte gelöst – Vorgang kann fortgesetzt werden.")), h("span", { style: { flex: 1 } }),
    h("button", { class: "btn", onclick: async () => { if (await confirmBox(t("Abbrechen"), t("Vorgang abbrechen und Zustand vorher wiederherstellen?"), t("Abbrechen"), true)) act("abort", { what: st }, t("Abgebrochen")); } }, t("Vorgang abbrechen")),
    h("button", { class: "btn primary", disabled: cf.length > 0, onclick: () => act("continue_op", { what: st }, t("Fortgesetzt")) }, t("Fortsetzen / Abschließen"))) : null;
  const view = h("div", { class: "b", id: "confView" }, h("div", { class: "empty" }, t("Datei auswählen.")));
  fill(el, banner, cf.length ? h("div", { class: "two" }, h("div", { class: "a" }, h("ul", { class: "flist" }, cf.map((f) => h("li", { class: S.confSel === f.path ? "sel" : "", onclick: () => { S.confSel = f.path; renderConflicts(el); } },
    h("span", { class: "code c-U" }, f.code), h("span", { class: "p" }, f.path))))), view)
    : h("div", { class: "empty" }, h("h3", {}, t("Keine Konflikte")), h("p", {}, t("Konflikte entstehen beim Mergen, Rebasen oder Cherry-Picken, wenn beide Seiten dieselbe Stelle geändert haben. Sie erscheinen dann hier."))));
  if (S.confSel && cf.some((f) => f.path === S.confSel)) {
    api("show_file", { ref: "WORKTREE", path: S.confSel }).then((r) => {
      let zone = "";
      const pre = h("pre", { class: "src" }, (r.text || "").split("\n").map((ln) => {
        let cls = zone;
        if (ln.startsWith("<<<<<<<")) { zone = "conf-ours"; cls = "conf-mark"; } else if (ln.startsWith("=======") && zone) { zone = "conf-theirs"; cls = "conf-mark"; } else if (ln.startsWith(">>>>>>>")) { zone = ""; cls = "conf-mark"; }
        return h("span", { class: "l " + cls }, ln || " ");
      }));
      fill($("#confView"), h("div", { class: "toolbar" }, h("b", {}, S.confSel), h("span", { style: { flex: 1 } }),
        h("button", { class: "btn", onclick: () => act("resolve", { path: S.confSel, side: "ours" }, t("Eigene Version übernommen")) }, "💻 ", t("Eigene (ours) übernehmen")),
        h("button", { class: "btn", onclick: () => act("resolve", { path: S.confSel, side: "theirs" }, t("Fremde Version übernommen")) }, "☁ ", t("Fremde (theirs) übernehmen")),
        h("button", { class: "btn", onclick: () => act("open_path", { path: S.confSel }, t("Im Editor geöffnet – nach dem Bearbeiten 'Als gelöst markieren'"), { refresh: false }) }, t("Im Editor bearbeiten")),
        h("button", { class: "btn primary", onclick: () => act("resolve", { path: S.confSel, side: "mark" }, t("Als gelöst markiert")) }, t("Als gelöst markieren"))),
      h("div", { class: "muted", style: { padding: "4px 10px", fontSize: "12px" } }, h("span", { class: "conf-ours", style: { padding: "0 6px" } }, t("blau = eigene Version (HEAD)")), "  ", h("span", { class: "conf-theirs", style: { padding: "0 6px" } }, t("violett = einzumergende Version"))),
      h("div", { class: "fileview" }, pre));
    });
  }
}

// ------------------------------------------------------------------ Dateien (lokal)
function renderFiles(el) {
  const refs = [{ value: "WORKTREE", label: t("Arbeitsverzeichnis") }, { value: "HEAD", label: "HEAD" },
    ...(S.branches?.local || []).map((b) => ({ value: b.name, label: "💻 " + b.name })), ...(S.branches?.remote || []).map((b) => ({ value: b.name, label: "☁ " + b.name }))];
  const sel = h("select", { class: "small", onchange: (e) => { S.filesRef = e.target.value; S.fileList = null; renderFiles(el); } }, refs.map((r) => h("option", { value: r.value, selected: r.value === S.filesRef }, r.label)));
  const flt = h("input", { type: "search", placeholder: t("Dateien filtern …"), value: S.fileFilter || "" });
  const listBox = h("div", { class: "a" });
  const viewBox = h("div", { class: "b", id: "fileView" }, h("div", { class: "empty" }, t("Datei auswählen.")));
  const drawList = () => {
    const f = (S.fileFilter || "").toLowerCase();
    fill(listBox, h("ul", { class: "flist" }, (S.fileList || []).filter((p) => !f || p.toLowerCase().includes(f)).slice(0, 3000).map((p) =>
      h("li", { class: S.fileSel === p ? "sel" : "", onclick: () => { S.fileSel = p; drawList(); showLocalFile(); } }, "📄 ", h("span", { class: "p", style: { direction: "ltr" } }, p)))));
  };
  flt.addEventListener("input", () => { S.fileFilter = flt.value; drawList(); });
  fill(el, h("div", { class: "toolbar" }, sel, flt, h("span", { class: "muted", id: "fileCount" })), h("div", { class: "two" }, listBox, viewBox));
  const go = async () => { if (!S.fileList) S.fileList = await api("files", { ref: S.filesRef }); $("#fileCount").textContent = S.fileList.length + " " + t("Dateien"); drawList(); if (S.fileSel) showLocalFile(); };
  go().catch((e) => toast(e.message, "err"));
}

async function showLocalFile() {
  const box = $("#fileView"); const p = S.fileSel; if (!box || !p) return;
  const tabs = h("div", { class: "toolbar" }, h("b", {}, p), h("span", { style: { flex: 1 } }),
    ["content", "history", "blame"].map((k) => h("button", { class: "btn sm" + (S.fileTab === k ? " primary" : ""), onclick: () => { S.fileTab = k; showLocalFile(); } }, { content: t("Inhalt"), history: t("Historie"), blame: "Blame" }[k])),
    S.gh.target ? h("button", { class: "btn sm remote", title: t("Gleiche Datei rechts auf GitHub anzeigen"), onclick: () => openGhFile(p) }, "☁ ", t("Auf GitHub zeigen")) : null,
    h("button", { class: "btn sm", onclick: () => act("open_path", { path: p }, null, { refresh: false }) }, t("Öffnen")));
  const body = h("div", { class: "fileview" });
  fill(box, tabs, body);
  try {
    if (S.fileTab === "content") {
      const r = await api("show_file", { ref: S.filesRef, path: p });
      fill(body, r.text === null ? h("div", { class: "empty" }, t("Datei nicht lesbar")) : h("pre", { class: "src" }, r.text.split("\n").map((l) => h("span", { class: "l" }, l || " "))));
    } else if (S.fileTab === "history") {
      const r = await api("file_history", { path: p });
      fill(body, h("table", { class: "t" }, r.map((c) => h("tr", { style: { cursor: "pointer" }, onclick: () => { S.selSha = c.sha; showView("left", "graph"); } },
        h("td", { class: "mono muted" }, short(c.sha)), h("td", {}, c.subject), h("td", { class: "muted" }, c.author), h("td", { class: "muted" }, relTime(c.time))))));
    } else {
      const r = await api("blame", { path: p });
      let last = null;
      fill(body, h("table", { class: "t mono", style: { fontSize: "12px" } }, r.map((b, i) => { const same = b.sha === last; last = b.sha;
        return h("tr", {}, h("td", { class: "muted", style: { whiteSpace: "nowrap", width: "1%", borderTop: same ? "none" : "" } }, same ? "" : `${short(b.sha)} ${b.author} · ${relTime(b.time)}`),
          h("td", { class: "muted", style: { width: "1%", textAlign: "right" } }, i + 1), h("td", { style: { whiteSpace: "pre" } }, b.line)); })));
    }
  } catch (e) { fill(body, h("div", { class: "empty" }, e.message)); }
}

// =====================================================================  RECHTS: GitHub
function setTarget(owner, repo, render = true) {
  S.gh.target = { owner, repo };
  const r = S.gh.repos.find((x) => x.full_name === `${owner}/${repo}`);
  S.gh.branch = r?.default_branch || S.gh.branch || "main";
  S.gh.path = ""; S.gh.branches = []; S.gh.issueSel = S.gh.pullSel = S.gh.commitSel = null; S.gh.cache = {};
  if (render) renderRight();
}

function renderAccount() {
  const acc = $("#account");
  if (!S.app?.has_token) { fill(acc, h("button", { class: "ib", title: t("Verschlüsselte Kontodaten-Datei öffnen"), onclick: () => openVaultDialog() }, "🔒"), h("button", { class: "btn sm", onclick: () => openWizard(0), title: t("Assistent: neues GitHub-Konto anlegen und einrichten") }, "🐙 ", t("Neues Konto")), h("button", { class: "btn remote sm", onclick: connectDialog }, t("Mit GitHub verbinden"))); return; }
  const u = S.gh.user;
  fill(acc, u ? h("span", { class: "avatar" }, u.avatar_url ? h("img", { src: u.avatar_url, alt: "" }) : (u.login || "?")[0].toUpperCase()) : null,
    h("span", {}, u ? u.login : "…"), h("button", { class: "ib", title: t("Einrichtungs-Assistent (Git-Identität, SSH, erstes Repository)"), onclick: () => openWizard() }, "⚙"), h("button", { class: "ib", title: t("Verschlüsselte Kontodaten-Datei öffnen"), onclick: () => openVaultDialog() }, "🔒"), S.app.demo ? null : h("button", { class: "ib", title: t("Abmelden (Token entfernen)"), onclick: async () => { if (await confirmBox(t("Abmelden"), t("Gespeichertes Token entfernen?"), t("Abmelden"), true)) { await api("gh_logout"); S.app = await api("app_info"); S.gh.user = null; S.gh.repos = []; renderRight(); } } }, "⏏"));
}

async function connectDialog() {
  const tok = h("input", { type: "password", placeholder: "ghp_… / github_pat_…", spellcheck: "false" });
  const res = await modal({ title: t("Mit GitHub verbinden"), wide: true, body: h("div", {},
    h("p", {}, t("GitDuo verwendet ein persönliches Zugriffstoken (Personal Access Token). Es wird nur lokal in ~/.config/gitduo/config.json (Dateirechte 600) gespeichert.")),
    h("ol", {}, h("li", {}, t("Auf GitHub: Settings → Developer settings → Personal access tokens → Tokens (classic) → Generate new token.")),
      h("li", {}, t("Berechtigungen (Scopes) auswählen: "), h("code", {}, "repo"), ", ", h("code", {}, "workflow"), ", ", h("code", {}, "read:org"), ", ", h("code", {}, "delete_repo"), " ", t("(für Releases/Issues/PRs genügt repo; delete_repo nur zum Löschen von Repositories)")),
      h("li", {}, t("Token kopieren und hier einfügen."))),
    h("div", { class: "field" }, h("label", {}, "Token"), tok),
    S.app?.gh_cli ? h("p", { class: "hint muted" }, t("Alternativ: Wenn du die GitHub CLI (gh) bereits angemeldet hast, kann das Token von dort übernommen werden.")) : null),
  buttons: [{ label: t("Abbrechen"), value: null }, { label: "🐙 " + t("Noch kein Konto?"), value: "wizard" }, S.app?.gh_cli ? { label: t("Von GitHub CLI übernehmen"), value: "cli" } : null, { label: t("Verbinden"), primary: true, value: () => tok.value }].filter(Boolean) });
  if (!res) return;
  if (res === "wizard") return openWizard(0);
  try {
    const u = await api("gh_set_token", res === "cli" ? { from_gh_cli: true } : { token: res }, { busy: t("Verbinde mit GitHub …") });
    S.gh.user = u; S.app = await api("app_info"); toast(t("Verbunden als ") + u.login); await loadRepos();
  } catch (e) { toast(e.message, "err"); }
}

async function loadRepos() {
  try { S.gh.repos = await api("gh_repos", {}, { busy: t("Lade Repositories …") }); } catch (e) { toast(e.message, "err"); }
  if (S.gh.target) { const r = S.gh.repos.find((x) => x.full_name === `${S.gh.target.owner}/${S.gh.target.repo}`); if (r && !S.gh.branchTouched) S.gh.branch = r.default_branch; }
  renderRight();
}

function needTarget(el) {
  if (!S.app?.has_token) { fill(el, h("div", { class: "empty" }, h("h3", {}, t("Nicht mit GitHub verbunden")), h("p", {}, t("Verbinde dein Konto mit einem Zugriffstoken.")), h("button", { class: "btn remote", onclick: connectDialog }, t("Mit GitHub verbinden")),
    h("p", { style: { marginTop: "18px" } }, t("Noch kein GitHub-Konto?")), h("button", { class: "btn", onclick: () => openWizard(0) }, "🐙 ", t("Neues Konto einrichten …")))); return true; }
  if (!S.gh.target) { fill(el, h("div", { class: "empty" }, h("h3", {}, t("Kein GitHub-Repository gewählt")), h("p", {}, t("Wähle im Reiter 'Repositories' ein Repository aus oder öffne links ein Repository mit GitHub-Remote.")), h("button", { class: "btn", onclick: () => showView("right", "repos") }, t("Zu den Repositories")))); return true; }
  return false;
}

function renderRight(fromRefresh) {
  renderAccount();
  const tg = S.gh.target;
  $("#rightSub").textContent = tg ? `${tg.owner}/${tg.repo} · ${S.gh.branch || ""}` : "";
  const v = S.views.right, el = $("#v-" + v);
  if (fromRefresh && !["repos", "sync"].includes(v)) return;   // GitHub-Daten nicht bei jeder lokalen Aktion neu laden
  ({ repos: renderRepos, sync: renderSync, ghfiles: renderGhFiles, ghcommits: renderGhCommits, issues: renderIssues, pulls: renderPulls, releases: renderReleases, actions: renderActions }[v])(el);
}

function branchSelect(onChange) {
  const sel = h("select", { class: "small", title: t("Branch auf GitHub") }, h("option", {}, S.gh.branch));
  const fillSel = () => fill(sel, (S.gh.branches.length ? S.gh.branches : [{ name: S.gh.branch }]).map((b) => h("option", { value: b.name, selected: b.name === S.gh.branch }, "⎇ " + b.name)));
  if (!S.gh.branches.length) api("gh_branches", S.gh.target).then((b) => { S.gh.branches = b; fillSel(); }).catch(() => {}); else fillSel();
  sel.addEventListener("change", () => { S.gh.branch = sel.value; S.gh.branchTouched = true; $("#rightSub").textContent = `${S.gh.target.owner}/${S.gh.target.repo} · ${S.gh.branch}`; onChange(); });
  return sel;
}

// ------------------------------------------------------------------ Repositories
function renderRepos(el) {
  if (!S.app?.has_token) return needTarget(el);
  const q = h("input", { type: "search", placeholder: t("Repositories durchsuchen …"), value: S.gh.repoFilter || "" });
  const cards = h("div", { class: "cards" });
  const local = S.info?.github;
  const draw = () => {
    const f = (S.gh.repoFilter || "").toLowerCase();
    const items = S.gh.repos.filter((r) => !f || r.full_name.toLowerCase().includes(f) || (r.description || "").toLowerCase().includes(f));
    fill(cards, items.length ? items.map((r) => {
      const isT = S.gh.target && r.full_name === `${S.gh.target.owner}/${S.gh.target.repo}`;
      const isLinked = local && r.full_name.toLowerCase() === `${local.owner}/${local.repo}`.toLowerCase();
      return h("div", { class: "card" + (isT ? " sel" : ""), onclick: () => { setTarget(r.owner.login, r.name); } },
        h("div", { class: "top" }, h("span", { class: "name" }, r.full_name), h("span", { class: "pill " + (r.private ? "warn" : "ok") }, r.private ? t("privat") : t("öffentlich")), r.archived ? h("span", { class: "pill" }, "🗄 ", t("archiviert")) : null,
          isLinked ? h("span", { class: "linked" }, "⇄ ", t("mit lokalem Repo verknüpft")) : null),
        r.description ? h("div", { class: "desc" }, r.description) : null,
        (r.topics || []).length ? h("div", { class: "topics" }, r.topics.map((x) => h("span", { class: "topic" }, x))) : null,
        h("div", { class: "foot" }, r.language ? h("span", {}, "● ", r.language) : null, h("span", {}, "★ ", r.stargazers_count), h("span", {}, "⑂ ", r.forks_count),
          h("span", {}, t("Issues: "), r.open_issues_count), h("span", {}, t("aktualisiert "), relTime(r.updated_at)), h("span", { class: "spacer" }),
          isLinked ? null : h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); cloneDialog(r); } }, "⬇ ", t("Klonen")),
          h("button", { class: "btn sm remote", onclick: (e) => { e.stopPropagation(); setTarget(r.owner.login, r.name, false); showView("right", "ghfiles"); } }, t("Durchsuchen")),
          h("button", { class: "btn sm", title: t("Bearbeiten (umbenennen, Beschreibung …)"), onclick: (e) => { e.stopPropagation(); editRepoDialog(r); } }, "✎"),
          h("button", { class: "btn sm", title: t("Weitere Aktionen"), onclick: (e) => { e.stopPropagation(); repoMenu(e, r); } }, "⋯")));
    }) : h("div", { class: "empty" }, S.gh.repos.length ? t("Keine Treffer.") : t("Keine Repositories geladen.")));
  };
  q.addEventListener("input", () => { S.gh.repoFilter = q.value; draw(); });
  fill(el, h("div", { class: "toolbar" }, q, h("button", { class: "btn remote", onclick: createRepoDialog }, "＋ ", t("Neues Repository")),
    h("button", { class: "btn", onclick: loadRepos }, "⟳ ", t("Neu laden")), h("span", { class: "muted" }, `${S.gh.repos.length} ${t("Repositories")}`)),
  h("div", { class: "scroll" }, cards));
  draw();
}

async function cloneDialog(r) {
  const v = await form(t("Repository klonen"), [
    { name: "target", label: t("Zielordner"), value: `${S.app.config.clone_dir}/${r.name}`, browse: true, browseTitle: t("Übergeordneten Ordner wählen"), hint: t("Der Ordner darf noch nicht existieren oder muss leer sein.") }],
  t("Klonen"), { intro: r.clone_url });
  if (!v) return;
  try {
    const info = await api("gh_clone", { owner: r.owner.login, repo: r.name, url: r.clone_url, target: v.target }, { busy: t("Klone Repository …") });
    toast(t("Geklont und geöffnet: ") + info.path); S.info = info; S.app = await api("app_info"); setTarget(r.owner.login, r.name, false); await refreshAll();
  } catch (e) { toast(e.message, "err"); refreshLog(); }
}

async function createRepoDialog() {
  const v = await form(t("Neues GitHub-Repository"), [
    { name: "name", label: t("Name"), placeholder: "mein-projekt" }, { name: "description", label: t("Beschreibung") },
    { name: "private", label: t("Privat"), type: "checkbox", value: true },
    { name: "auto_init", label: t("Mit README initialisieren"), type: "checkbox", value: !S.info },
    { name: "link", label: t("Als 'origin' mit dem lokalen Repository verbinden und pushen"), type: "checkbox", value: !!S.info && !S.info.remotes.length, hint: S.info ? S.info.path : t("(kein lokales Repository geöffnet)") }], t("Erstellen"));
  if (!v || !v.name) return;
  try {
    const r = await api("gh_create_repo", { ...v, auto_init: v.link ? false : v.auto_init }, { busy: true });
    toast(t("Repository erstellt: ") + r.full_name);
    if (v.link && S.info) { await act("add_remote", { name: "origin", url: r.clone_url }, null, { refresh: false }); await act("push", { set_upstream: true }, t("Gepusht")); }
    await loadRepos(); setTarget(r.owner.login, r.name);
  } catch (e) { toast(e.message, "err"); }
}

// ------------------------------------------------------------------ Abgleich lokal <-> GitHub
async function renderSync(el) {
  if (!S.info) { fill(el, h("div", { class: "empty" }, h("h3", {}, t("Abgleich lokal ↔ GitHub")), h("p", {}, t("Zuerst links ein lokales Repository öffnen.")))); return; }
  if (!S.info.remotes.length) { fill(el, h("div", { class: "empty" }, h("h3", {}, t("Kein Remote eingerichtet")), h("p", {}, t("Das lokale Repository ist noch mit keinem GitHub-Repository verbunden.")),
    h("button", { class: "btn remote", onclick: createRepoDialog }, t("Neues GitHub-Repository anlegen und verbinden")), " ", h("button", { class: "btn", onclick: addRemote }, t("Vorhandenes verbinden (Remote hinzufügen)")))); return; }
  let ov;
  try { ov = await api("sync_overview"); } catch (e) { fill(el, h("div", { class: "empty" }, e.message)); return; }
  if (!S.sync.branch || !ov.rows.some((r) => r.name === S.sync.branch)) S.sync.branch = S.info.branch;
  const pill = (s) => h("span", { class: "pill " + { gleich: "ok", abweichend: "warn", "nur lokal": "local", "nur GitHub": "remote" }[s] }, t(s));
  const rows = ov.rows.map((r) => h("tr", { class: r.name === S.sync.branch ? "sel" : "", style: { cursor: "pointer" }, onclick: () => { S.sync.branch = r.name; S.sync.file = null; renderSync(el); } },
    h("td", {}, r.current ? h("b", {}, "✔ ", r.name) : r.name), h("td", { class: "mono" }, r.local ? h("span", { style: { color: "var(--local)" } }, r.local) : "—"),
    h("td", { class: "mono" }, r.remote ? h("span", { style: { color: "var(--remote)" } }, r.remote) : "—"), h("td", {}, pill(r.status)),
    h("td", {}, r.ahead ? h("span", { class: "ahead", title: t("lokal voraus (noch nicht gepusht)") }, "↑", r.ahead, " ") : null, r.behind ? h("span", { class: "behind", title: t("GitHub voraus (noch nicht gepullt)") }, "↓", r.behind) : null),
    h("td", { class: "acts" },
      r.status === "nur GitHub" ? h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); act("checkout", { track: `${ov.remote}/${r.name}` }, t("Ausgecheckt")); } }, "⬇ ", t("Lokal holen")) : null,
      r.status === "nur lokal" ? h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); act("push", { branch: r.name, set_upstream: true, remote: ov.remote }, t("Veröffentlicht: ") + r.name); } }, "⬆ ", t("Veröffentlichen")) : null,
      r.current && r.behind ? h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); doPull(); } }, "⬇ Pull") : null,
      r.ahead ? h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); act("push", { branch: r.name, remote: ov.remote }, t("Gepusht: ") + r.name); } }, "⬆ Push") : null,
      !r.current && r.local ? h("button", { class: "btn sm", onclick: (e) => { e.stopPropagation(); doCheckout(r.name); } }, t("Auschecken")) : null)));
  const sel = ov.rows.find((r) => r.name === S.sync.branch);
  const wt = h("input", { type: "checkbox", checked: S.sync.worktree, disabled: !sel?.current, onchange: (e) => { S.sync.worktree = e.target.checked; renderSync(el); } });
  const fileBox = h("div", { class: "a" }), diffBox = h("div", { class: "b", id: "syncDiff" }, h("div", { class: "empty" }, t("Datei wählen: links lokaler Stand, rechts GitHub.")));
  fill(el, h("div", { class: "toolbar" },
    h("button", { class: "btn", onclick: () => act("fetch", {}, t("Remote-Stand aktualisiert")) }, "⟳ ", t("Fetch (GitHub-Stand holen)")),
    h("span", { class: "muted" }, t("Vergleich basiert auf dem letzten Fetch von "), h("b", {}, ov.remote), ".")),
  h("div", { style: { maxHeight: "38%", overflow: "auto", flex: "none" } }, h("table", { class: "t" },
    h("tr", {}, h("th", {}, "Branch"), h("th", {}, "💻 " + t("Lokal")), h("th", {}, "☁ GitHub"), h("th", {}, t("Status")), h("th", {}, "↑ / ↓"), h("th", {}, "")), rows)),
  sel && sel.local && sel.remote ? [
    h("div", { class: "toolbar" }, h("b", {}, t("Dateiunterschiede: "), sel.name), h("label", { class: "muted", style: { display: "flex", gap: "4px", alignItems: "center" } }, wt, t("nicht committete Änderungen einbeziehen")),
      !sel.current ? h("span", { class: "muted" }, t("(nur beim aktuellen Branch)")) : null),
    h("div", { class: "two" }, fileBox, diffBox)]
    : h("div", { class: "empty" }, sel ? t("Dieser Branch existiert nur auf einer Seite – Dateivergleich nicht möglich.") : ""));
  if (!(sel && sel.local && sel.remote)) return;
  const worktree = sel.current && S.sync.worktree;
  try {
    const fr = await api("sync_files", { branch: sel.name, remote: ov.remote, worktree });
    fill(fileBox, fr.files.length ? h("ul", { class: "flist" }, fr.files.map((f) => h("li", { class: S.sync.file === f.path ? "sel" : "", onclick: (e) => { S.sync.file = f.path; $$("li.sel", fileBox).forEach((x) => x.classList.remove("sel")); e.currentTarget.classList.add("sel"); showSyncDiff(sel.name, ov.remote, worktree); } },
      h("span", { class: "code c-" + f.code }, f.code), h("span", { class: "p", title: f.path }, f.path)))) : h("div", { class: "empty" }, "✔ ", t("Keine Unterschiede – lokal und GitHub sind identisch.")));
    if (S.sync.file && fr.files.some((f) => f.path === S.sync.file)) showSyncDiff(sel.name, ov.remote, worktree);
  } catch (e) { fill(fileBox, h("div", { class: "empty" }, e.message)); }
}

async function showSyncDiff(branch, remote, worktree) {
  const r = await api("sync_file_diff", { branch, remote, worktree, path: S.sync.file });
  const tbl = h("table", { class: "sbs" }, h("colgroup", {}, h("col", { style: { width: "46px" } }), h("col", {}), h("col", { style: { width: "46px" } }), h("col", {})),
    h("tr", {}, h("th", { class: "lh", colspan: 2 }, "💻 ", t("Lokal"), " – ", worktree ? t("Arbeitsverzeichnis") : branch, r.left_exists ? "" : t(" (nicht vorhanden)")),
      h("th", { class: "rh", colspan: 2 }, "☁ GitHub – ", `${remote}/${branch}`, r.right_exists ? "" : t(" (nicht vorhanden)"))));
  // gleiche Bereiche einklappen
  const rows = r.rows; let i = 0;
  while (i < rows.length) {
    if (rows[i].t === "eq") {
      let j = i; while (j < rows.length && rows[j].t === "eq") j++;
      const run = rows.slice(i, j);
      if (run.length > 8) {
        const head = run.slice(0, i === 0 ? 0 : 3), tail = run.slice(j === rows.length ? run.length : run.length - 3), hidden = run.slice(head.length, run.length - tail.length);
        head.forEach((x) => tbl.appendChild(sbsRow(x)));
        const fold = h("tr", { class: "fold" }, h("td", { colspan: 4, onclick: () => { const frag = document.createDocumentFragment(); hidden.forEach((x) => frag.appendChild(sbsRow(x))); fold.replaceWith(frag); } }, `⋯ ${hidden.length} ${t("gleiche Zeilen – klicken zum Aufklappen")} ⋯`));
        tbl.appendChild(fold); tail.forEach((x) => tbl.appendChild(sbsRow(x)));
      } else run.forEach((x) => tbl.appendChild(sbsRow(x)));
      i = j;
    } else { tbl.appendChild(sbsRow(rows[i])); i++; }
  }
  fill($("#syncDiff"), h("div", { class: "toolbar" }, h("b", {}, S.sync.file), h("span", { style: { flex: 1 } }),
    h("span", { class: "muted" }, t("Links = lokal, rechts = GitHub"))), h("div", { class: "fileview" }, tbl));
}
const sbsRow = (x) => h("tr", { class: x.t }, h("td", { class: "no l" }, x.ln ?? ""), h("td", { class: "l" }, x.l ?? ""), h("td", { class: "no r" }, x.rn ?? ""), h("td", { class: "r" }, x.r ?? ""));

// ------------------------------------------------------------------ GitHub-Dateien
function openGhFile(path) {
  S.gh.path = path.includes("/") ? path.replace(/\/[^/]+$/, "") : "";
  S.gh.fileSel = path;
  showView("right", "ghfiles");
}

async function renderGhFiles(el) {
  if (needTarget(el)) return;
  const crumbs = h("div", { class: "crumbs" });
  const parts = S.gh.path ? S.gh.path.split("/") : [];
  crumbs.append(h("a", { onclick: () => { S.gh.path = ""; S.gh.fileSel = null; renderGhFiles(el); } }, S.gh.target.repo));
  parts.forEach((p, i) => { crumbs.append(" / ", h("a", { onclick: () => { S.gh.path = parts.slice(0, i + 1).join("/"); S.gh.fileSel = null; renderGhFiles(el); } }, p)); });
  const listBox = h("div", { class: "a" }, h("div", { class: "empty" }, h("span", { class: "spin" })));
  const viewBox = h("div", { class: "b", id: "ghFileView" }, h("div", { class: "empty" }, t("Datei auswählen.")));
  fill(el, h("div", { class: "toolbar" }, branchSelect(() => renderGhFiles(el)), crumbs), h("div", { class: "two" }, listBox, viewBox));
  try {
    const r = await api("gh_contents", { ...S.gh.target, path: S.gh.path, ref: S.gh.branch });
    fill(listBox, h("ul", { class: "flist" }, S.gh.path ? h("li", { onclick: () => { S.gh.path = parts.slice(0, -1).join("/"); S.gh.fileSel = null; renderGhFiles(el); } }, "⬆ ..") : null,
      (r.items || []).map((it) => h("li", { class: S.gh.fileSel === it.path ? "sel" : "", onclick: () => { if (it.type === "dir") { S.gh.path = it.path; S.gh.fileSel = null; renderGhFiles(el); } else { S.gh.fileSel = it.path; $$("li.sel", listBox).forEach((x) => x.classList.remove("sel")); showGhFile(); renderGhFiles(el); } } },
        it.type === "dir" ? "📁" : "📄", " ", h("span", { class: "p", style: { direction: "ltr" } }, it.name), it.type === "file" ? h("span", { class: "muted", style: { fontSize: "11px" } }, fmtSize(it.size)) : null))));
    if (S.gh.fileSel) showGhFile();
  } catch (e) { fill(listBox, h("div", { class: "empty" }, e.message)); }
}
const fmtSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : n > 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B";

async function showGhFile() {
  const box = $("#ghFileView"); if (!box) return;
  const p = S.gh.fileSel;
  try {
    const f = await api("gh_contents", { ...S.gh.target, path: p, ref: S.gh.branch });
    const linked = S.info?.github && `${S.info.github.owner}/${S.info.github.repo}`.toLowerCase() === `${S.gh.target.owner}/${S.gh.target.repo}`.toLowerCase();
    fill(box, h("div", { class: "toolbar" }, h("b", {}, p), h("span", { class: "muted" }, fmtSize(f.size || 0)), h("span", { style: { flex: 1 } }),
      linked ? h("button", { class: "btn sm primary", title: t("Gleiche Datei links im lokalen Repository anzeigen"), onclick: () => { S.fileSel = p; S.filesRef = "WORKTREE"; S.fileList = null; S.fileTab = "content"; showView("left", "files"); } }, "💻 ", t("Lokal zeigen")) : null,
      linked ? h("button", { class: "btn sm", title: t("Lokale Datei mit dieser GitHub-Version vergleichen"), onclick: () => { S.sync.branch = S.gh.branch; S.sync.file = p; showView("right", "sync"); } }, "⇄ ", t("Mit lokal vergleichen")) : null),
    h("div", { class: "fileview" }, f.text === null ? h("div", { class: "empty" }, t("Binärdatei oder zu groß für die Anzeige.")) : h("pre", { class: "src" }, f.text.split("\n").map((l) => h("span", { class: "l" }, l || " ")))));
  } catch (e) { fill(box, h("div", { class: "empty" }, e.message)); }
}

// ------------------------------------------------------------------ GitHub-Commits
async function renderGhCommits(el) {
  if (needTarget(el)) return;
  const listBox = h("div", { class: "a" }, h("div", { class: "empty" }, h("span", { class: "spin" })));
  const viewBox = h("div", { class: "b", id: "ghCommitView" }, h("div", { class: "empty" }, t("Commit auswählen.")));
  fill(el, h("div", { class: "toolbar" }, branchSelect(() => renderGhCommits(el)), h("span", { class: "muted" }, t("Commits auf GitHub"))), h("div", { class: "two" }, listBox, viewBox));
  try {
    const cs = await api("gh_commits", { ...S.gh.target, ref: S.gh.branch });
    const localShas = new Set(S.graph.map((c) => c.sha));
    fill(listBox, cs.map((c) => h("div", { class: "issue" + (S.gh.commitSel === c.sha ? " sel" : ""), onclick: () => { S.gh.commitSel = c.sha; $$(".issue.sel", listBox).forEach((x) => x.classList.remove("sel")); showGhCommit(c, localShas.has(c.sha)); renderGhCommits(el); } },
      h("div", { class: "t1" }, c.commit.message.split("\n")[0]),
      h("div", { class: "t2" }, h("span", { class: "mono" }, short(c.sha)), " · ", c.commit.author.name, " · ", relTime(c.commit.author.date), " ",
        localShas.has(c.sha) ? h("span", { class: "pill local", title: t("Dieser Commit ist lokal vorhanden") }, "💻 " + t("lokal vorhanden")) : h("span", { class: "pill warn", title: t("Noch nicht lokal – Fetch/Pull nötig") }, t("nur GitHub"))))));
    const sel = cs.find((c) => c.sha === S.gh.commitSel); if (sel) showGhCommit(sel, localShas.has(sel.sha));
  } catch (e) { fill(listBox, h("div", { class: "empty" }, e.message)); }
}
async function showGhCommit(c, isLocal) {
  const box = $("#ghCommitView");
  try {
    const d = await api("gh_commit", { ...S.gh.target, sha: c.sha });
    fill(box, h("div", { class: "kv" }, h("h4", {}, c.commit.message), h("div", { class: "meta" }, c.commit.author.name, " · ", fullTime(c.commit.author.date)), h("div", { class: "meta mono" }, c.sha),
      h("div", { class: "actions" }, isLocal ? h("button", { class: "btn sm primary", onclick: () => { S.selSha = c.sha; S.search = ""; showView("left", "graph"); setTimeout(() => $(`.grow[data-sha="${c.sha}"]`)?.scrollIntoView({ block: "center" }), 50); } }, "💻 ", t("Im lokalen Graph zeigen")) : h("button", { class: "btn sm", onclick: () => act("fetch", {}, t("Abgerufen")) }, "⟳ Fetch"))),
    h("table", { class: "t" }, h("tr", {}, h("th", {}, t("Datei")), h("th", {}, "+"), h("th", {}, "−")), (d.files || []).map((f) => h("tr", {}, h("td", {}, f.filename), h("td", { class: "ahead" }, "+" + f.additions), h("td", { style: { color: "var(--err)" } }, "−" + f.deletions)))));
  } catch (e) { fill(box, h("div", { class: "empty" }, e.message)); }
}

// ------------------------------------------------------------------ Issues
async function renderIssues(el) {
  if (needTarget(el)) return;
  const st = h("select", { class: "small", onchange: (e) => { S.gh.issueState = e.target.value; S.gh.issueSel = null; renderIssues(el); } },
    [["open", t("offen")], ["closed", t("geschlossen")], ["all", t("alle")]].map(([v, l]) => h("option", { value: v, selected: v === S.gh.issueState }, l)));
  const listBox = h("div", { class: "a" }, h("div", { class: "empty" }, h("span", { class: "spin" })));
  const viewBox = h("div", { class: "b", id: "issueView" }, h("div", { class: "empty" }, t("Issue auswählen.")));
  fill(el, h("div", { class: "toolbar" }, st, h("button", { class: "btn remote", onclick: () => newIssue(el) }, "＋ ", t("Neues Issue"))), h("div", { class: "two" }, listBox, viewBox));
  try {
    const items = await api("gh_issues", { ...S.gh.target, state: S.gh.issueState });
    fill(listBox, items.length ? items.map((i) => h("div", { class: "issue" + (S.gh.issueSel === i.number ? " sel" : ""), onclick: () => { S.gh.issueSel = i.number; renderIssues(el); } },
      h("div", { class: "t1" }, h("span", { class: "st-" + i.state }, i.state === "open" ? "◉" : "✔"), i.title, (i.labels || []).map((l) => h("span", { class: "label", style: { background: "#" + l.color, color: labelFg(l.color) } }, l.name))),
      h("div", { class: "t2" }, "#", i.number, " · ", i.user?.login, " · ", relTime(i.created_at), i.comments ? ` · 💬 ${i.comments}` : ""))) : h("div", { class: "empty" }, t("Keine Issues.")));
    const sel = items.find((i) => i.number === S.gh.issueSel); if (sel) showIssue(sel, el);
  } catch (e) { fill(listBox, h("div", { class: "empty" }, e.message)); }
}
const labelFg = (hex) => { const n = parseInt(hex, 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 140 ? "#000" : "#fff"; };
async function showIssue(i, el) {
  const box = $("#issueView");
  const cm = await api("gh_comments", { ...S.gh.target, number: i.number }).catch(() => []);
  const ta = h("textarea", { rows: 3, placeholder: t("Kommentar schreiben …"), style: { width: "100%", border: "1px solid var(--border)", borderRadius: "6px", padding: "6px", background: "var(--panel2)" } });
  fill(box, h("div", { class: "kv" }, h("h4", {}, i.title, " ", h("span", { class: "muted" }, "#" + i.number)),
    h("div", { class: "meta" }, h("span", { class: "pill " + (i.state === "open" ? "ok" : "err") }, i.state === "open" ? t("offen") : t("geschlossen")), " ", i.user?.login, " · ", fullTime(i.created_at)),
    h("div", { class: "actions" }, h("button", { class: "btn sm", onclick: async () => { await act("gh_issue_state", { ...S.gh.target, number: i.number, state: i.state === "open" ? "closed" : "open" }, i.state === "open" ? t("Issue geschlossen") : t("Issue wieder geöffnet"), { refresh: false }); renderIssues(el); } }, i.state === "open" ? t("Schließen") : t("Wieder öffnen")))),
  h("div", { class: "scroll" }, i.body ? h("div", { class: "comment" }, h("div", { class: "ch" }, i.user?.login), h("div", { class: "cb" }, i.body)) : null,
    cm.map((c) => h("div", { class: "comment" }, h("div", { class: "ch" }, c.user?.login, " · ", relTime(c.created_at)), h("div", { class: "cb" }, c.body))),
    h("div", { style: { padding: "8px 12px" } }, ta, h("div", { style: { marginTop: "6px", textAlign: "right" } }, h("button", { class: "btn remote", onclick: async () => { if (!ta.value.trim()) return; await act("gh_add_comment", { ...S.gh.target, number: i.number, body: ta.value }, t("Kommentar gesendet"), { refresh: false }); renderIssues(el); } }, t("Kommentieren"))))));
}
async function newIssue(el) {
  const v = await form(t("Neues Issue"), [{ name: "title", label: t("Titel") }, { name: "body", label: t("Beschreibung"), type: "textarea", rows: 6 }], t("Erstellen"), { wide: true });
  if (v && v.title) { const r = await act("gh_create_issue", { ...S.gh.target, ...v }, (x) => t("Issue erstellt: #") + x.number, { refresh: false }); if (r) { S.gh.issueSel = r.number; S.gh.issueState = "open"; renderIssues(el); } }
}

// ------------------------------------------------------------------ Pull Requests
async function renderPulls(el) {
  if (needTarget(el)) return;
  const st = h("select", { class: "small", onchange: (e) => { S.gh.pullState = e.target.value; S.gh.pullSel = null; renderPulls(el); } },
    [["open", t("offen")], ["closed", t("geschlossen")], ["all", t("alle")]].map(([v, l]) => h("option", { value: v, selected: v === S.gh.pullState }, l)));
  const listBox = h("div", { class: "a" }, h("div", { class: "empty" }, h("span", { class: "spin" })));
  const viewBox = h("div", { class: "b", id: "pullView" }, h("div", { class: "empty" }, t("Pull Request auswählen.")));
  fill(el, h("div", { class: "toolbar" }, st, h("button", { class: "btn remote", onclick: () => newPull(null, el) }, "＋ ", t("Neuer Pull Request"))), h("div", { class: "two" }, listBox, viewBox));
  try {
    const items = await api("gh_pulls", { ...S.gh.target, state: S.gh.pullState });
    fill(listBox, items.length ? items.map((p) => { const stt = p.merged_at ? "merged" : p.state;
      return h("div", { class: "issue" + (S.gh.pullSel === p.number ? " sel" : ""), onclick: () => { S.gh.pullSel = p.number; renderPulls(el); } },
        h("div", { class: "t1" }, h("span", { class: "st-" + stt }, stt === "merged" ? "⇲" : stt === "open" ? "⇄" : "✕"), p.title, p.draft ? h("span", { class: "pill" }, "Draft") : null),
        h("div", { class: "t2" }, "#", p.number, " · ", h("span", { class: "ref remote" }, p.head.ref), " → ", h("span", { class: "ref remote" }, p.base.ref), " · ", relTime(p.created_at))); })
      : h("div", { class: "empty" }, t("Keine Pull Requests.")));
    const sel = items.find((p) => p.number === S.gh.pullSel); if (sel) showPull(sel, el);
  } catch (e) { fill(listBox, h("div", { class: "empty" }, e.message)); }
}
async function showPull(p, el) {
  const box = $("#pullView");
  const files = await api("gh_pull_files", { ...S.gh.target, number: p.number }).catch(() => []);
  const meth = h("select", { class: "small" }, [["merge", "Merge-Commit"], ["squash", "Squash"], ["rebase", "Rebase"]].map(([v, l]) => h("option", { value: v }, l)));
  const stt = p.merged_at ? "merged" : p.state;
  const hasLocal = (S.branches?.local || []).some((b) => b.name === p.head.ref);
  fill(box, h("div", { class: "kv" }, h("h4", {}, p.title, " ", h("span", { class: "muted" }, "#" + p.number)),
    h("div", { class: "meta" }, h("span", { class: "pill " + { open: "ok", closed: "err", merged: "remote" }[stt] }, { open: t("offen"), closed: t("geschlossen"), merged: t("gemergt") }[stt]), " ",
      h("span", { class: "ref remote" }, p.head.ref), " → ", h("span", { class: "ref remote" }, p.base.ref), " · ", p.user?.login, " · ", fullTime(p.created_at)),
    h("div", { class: "actions" },
      stt === "open" ? [meth, h("button", { class: "btn sm remote", onclick: async () => { if (await confirmBox(t("Pull Request mergen"), `#${p.number} ${p.title}\n${p.head.ref} → ${p.base.ref}`, t("Mergen"))) { await act("gh_merge_pull", { ...S.gh.target, number: p.number, method: meth.value }, t("Pull Request gemergt"), { refresh: false }); renderPulls(el); } } }, t("Auf GitHub mergen"))] : null,
      h("button", { class: "btn sm", onclick: () => hasLocal ? doCheckout(p.head.ref) : act("fetch", {}, null).then(() => act("checkout", { track: `${S.info?.github?.remote || "origin"}/${p.head.ref}` }, t("Lokal ausgecheckt"))) }, "💻 ", t("Branch lokal auschecken")))),
  h("div", { class: "scroll" }, p.body ? h("div", { class: "comment" }, h("div", { class: "ch" }, t("Beschreibung")), h("div", { class: "cb" }, p.body)) : null,
    h("div", { class: "grp-h" }, t("Geänderte Dateien"), h("span", { class: "pill" }, files.length)),
    h("table", { class: "t" }, files.map((f) => h("tr", {}, h("td", {}, f.filename), h("td", { class: "muted" }, f.status), h("td", { class: "ahead" }, "+" + f.additions), h("td", { style: { color: "var(--err)" } }, "−" + f.deletions))))));
}
async function newPull(head, el) {
  if (!S.gh.target) return toast(t("Kein GitHub-Repository gewählt"), "err");
  let br = S.gh.branches; if (!br.length) { try { br = S.gh.branches = await api("gh_branches", S.gh.target); } catch (e) { return toast(e.message, "err"); } }
  const names = br.map((b) => b.name);
  const repoObj = S.gh.repos.find((x) => x.full_name === `${S.gh.target.owner}/${S.gh.target.repo}`);
  const base = repoObj?.default_branch || "main";
  const h0 = head || (S.info && names.includes(S.info.branch) && S.info.branch !== base ? S.info.branch : names.find((n) => n !== base));
  if (head && !names.includes(head)) return toast(t("Branch ist noch nicht auf GitHub – zuerst veröffentlichen (Push)."), "err");
  const v = await form(t("Neuer Pull Request"), [
    { name: "head", label: t("Von (head)"), type: "select", value: h0, options: names },
    { name: "base", label: t("Nach (base)"), type: "select", value: base, options: names },
    { name: "title", label: t("Titel"), value: head ? (S.branches?.local.find((b) => b.name === head)?.subject || "") : "" },
    { name: "body", label: t("Beschreibung"), type: "textarea", rows: 5 }, { name: "draft", label: t("Als Entwurf (Draft)"), type: "checkbox", value: false }], t("Erstellen"), { wide: true });
  if (!v || !v.title) return;
  const r = await act("gh_create_pull", { ...S.gh.target, ...v }, (x) => t("Pull Request erstellt: #") + x.number, { refresh: false });
  if (r) { S.gh.pullSel = r.number; S.gh.pullState = "open"; showView("right", "pulls"); }
}

// ------------------------------------------------------------------ Releases
async function renderReleases(el) {
  if (needTarget(el)) return;
  const box = h("div", { class: "scroll" }, h("div", { class: "empty" }, h("span", { class: "spin" })));
  fill(el, h("div", { class: "toolbar" }, h("button", { class: "btn remote", onclick: () => newRelease(el) }, "＋ ", t("Neues Release"))), box);
  try {
    const rs = await api("gh_releases", S.gh.target);
    fill(box, rs.length ? h("div", { class: "cards" }, rs.map((r) => h("div", { class: "card", style: { cursor: "default" } },
      h("div", { class: "top" }, h("span", { class: "name" }, r.name || r.tag_name), h("span", { class: "ref tag" }, "🏷 " + r.tag_name), r.prerelease ? h("span", { class: "pill warn" }, "Pre-Release") : null, r.draft ? h("span", { class: "pill" }, "Draft") : null),
      r.body ? h("div", { class: "desc", style: { whiteSpace: "pre-wrap" } }, r.body) : null,
      h("div", { class: "foot" }, r.author?.login, " · ", relTime(r.published_at))))) : h("div", { class: "empty" }, t("Noch keine Releases.")));
  } catch (e) { fill(box, h("div", { class: "empty" }, e.message)); }
}
async function newRelease(el) {
  const tags = (S.branches?.tags || []).map((x) => x.name);
  const v = await form(t("Neues Release"), [
    { name: "tag", label: t("Tag (vorhanden oder neu)"), value: tags[0] || "v1.0.0", hint: tags.length ? t("Lokale Tags: ") + tags.slice(0, 8).join(", ") : "" },
    { name: "target", label: t("Ziel-Branch (für neuen Tag)"), value: S.gh.branch },
    { name: "name", label: t("Titel") }, { name: "body", label: t("Beschreibung / Änderungen"), type: "textarea", rows: 6 },
    { name: "prerelease", label: "Pre-Release", type: "checkbox" }, { name: "draft", label: t("Als Entwurf"), type: "checkbox" }], t("Erstellen"), { wide: true });
  if (v && v.tag) { await act("gh_create_release", { ...S.gh.target, ...v }, t("Release erstellt"), { refresh: false }); renderReleases(el); }
}

// ------------------------------------------------------------------ Actions
async function renderActions(el) {
  if (needTarget(el)) return;
  const box = h("div", { class: "scroll" }, h("div", { class: "empty" }, h("span", { class: "spin" })));
  fill(el, h("div", { class: "toolbar" }, h("button", { class: "btn", onclick: () => renderActions(el) }, "⟳ ", t("Neu laden")), h("span", { class: "muted" }, t("Letzte Workflow-Läufe (GitHub Actions)"))), box);
  try {
    const runs = await api("gh_runs", S.gh.target);
    const col = (r) => r.status !== "completed" ? "var(--warn)" : r.conclusion === "success" ? "var(--ok)" : r.conclusion === "failure" ? "var(--err)" : "var(--muted)";
    const lbl = (r) => r.status !== "completed" ? t("läuft") : { success: t("erfolgreich"), failure: t("fehlgeschlagen"), cancelled: t("abgebrochen"), skipped: t("übersprungen") }[r.conclusion] || r.conclusion;
    fill(box, runs.length ? h("table", { class: "t" }, h("tr", {}, h("th", {}, t("Status")), h("th", {}, "Workflow"), h("th", {}, "Branch"), h("th", {}, t("Auslöser")), h("th", {}, "#"), h("th", {}, t("Zeit"))),
      runs.map((r) => h("tr", {}, h("td", {}, h("span", { class: "run-st", style: { background: col(r) } }), " ", lbl(r)), h("td", {}, r.name), h("td", {}, h("span", { class: "ref remote" }, r.head_branch)), h("td", { class: "muted" }, r.event), h("td", { class: "muted" }, r.run_number), h("td", { class: "muted" }, relTime(r.created_at)))))
      : h("div", { class: "empty" }, t("Keine Workflow-Läufe gefunden.")));
  } catch (e) { fill(box, h("div", { class: "empty" }, e.message)); }
}

// =====================================================================  Toolbar-Aktionen
async function doPull() {
  if (!S.info) return;
  if (!S.info.upstream) return toast(t("Kein Upstream eingerichtet – Branch ist nicht mit GitHub verknüpft."), "err");
  const r = await act("pull", {}, t("Pull abgeschlossen"), { busyText: t("Hole Änderungen von GitHub …") });
  if (!r && S.status.conflicts.length) showView("left", "conflicts");
}
async function doPush(force) {
  if (!S.info) return;
  if (!S.info.remotes.length) { toast(t("Kein Remote vorhanden – im Reiter 'Abgleich' ein GitHub-Repository verbinden."), "err"); showView("right", "sync"); return; }
  if (S.info.behind && !force) {
    const ch = await modal({ title: t("Push abgelehnt?"), body: h("p", {}, t("GitHub hat ") + S.info.behind + t(" Commit(s), die lokal fehlen. Empfohlen: zuerst Pull.")),
      buttons: [{ label: t("Abbrechen"), value: null }, { label: t("Force Push (mit Lease)"), value: "force", danger: true }, { label: t("Erst Pull, dann Push"), value: "pull", primary: true }] });
    if (ch === "pull") { await doPull(); if (!S.info.behind) return doPush(); return; }
    if (ch !== "force") return;
    force = true;
  }
  await act("push", { force: !!force }, t("Push abgeschlossen"), { busyText: t("Sende Commits zu GitHub …") });
}

$$(".topbar [data-act]").forEach((b) => b.addEventListener("click", async () => {
  const a = b.dataset.act;
  if (a === "refresh") { await refreshAll(); if (S.views.right !== "repos" && S.views.right !== "sync") renderRight(); return toast(t("Aktualisiert"), "info", 1200); }
  if (!S.info) return toast(t("Zuerst ein Repository öffnen"), "err");
  if (a === "fetch") act("fetch", {}, t("Fetch abgeschlossen"), { busyText: t("Rufe Remotes ab …") });
  if (a === "pull") doPull();
  if (a === "push") doPush();
  if (a === "branch") newBranch();
  if (a === "stash") { if (!(S.status.staged.length + S.status.unstaged.length)) return toast(t("Keine Änderungen zum Stashen"), "info"); act("stash_save", { untracked: true }, t("Änderungen gestasht")); }
  if (a === "pop") { if (!S.stashes.length) return toast(t("Kein Stash vorhanden"), "info"); act("stash_action", { action: "pop", ref: S.stashes[0].ref }, t("Stash zurückgeholt")); }
}));
$("#repoBtn").addEventListener("click", (e) => {
  const recent = (S.app?.config?.recent || []).filter((p) => p !== S.info?.path).slice(0, 8);
  const r = e.currentTarget.getBoundingClientRect();
  contextMenu(r.left, r.bottom + 4, [
    { icon: "📂", label: t("Repository öffnen …"), run: openRepoDialog },
    { icon: "＋", label: t("Neues lokales Repository …"), run: initRepoDialog },
    { icon: "⬇", label: t("Von GitHub klonen …"), run: () => showView("right", "repos") },
    S.info ? { icon: "🗂", label: t("Ordner im Dateimanager öffnen"), run: () => act("open_path", { path: "" }, null, { refresh: false }) } : null,
    ...(recent.length ? ["-", ...recent.map((p) => ({ icon: "📦", label: p, run: () => openRepo(p) }))] : []),
  ].filter(Boolean));
});
$("#logBtn").addEventListener("click", () => { $("#drawer").classList.toggle("hidden"); refreshLog(); });
$("#logClose").addEventListener("click", () => $("#drawer").classList.add("hidden"));
$("#consoleForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const cmd = $("#consoleIn").value.trim(); if (!cmd || !S.info) return;
  try { const r = await api("git_raw", { cmd }, { busy: true }); toast((r.out || r.err || t("(keine Ausgabe)")).slice(0, 1500), r.rc ? "err" : "info", 8000); $("#consoleIn").value = ""; await refreshAll(); $("#drawer").classList.remove("hidden"); }
  catch (er) { toast(er.message, "err"); }
});
$("#helpBtn").addEventListener("click", openHelp);
function openHelp() { window.open("/docs/Handbuch.html", "_blank", "width=1100,height=900"); }
function applyTheme(th) { document.documentElement.dataset.theme = th; store.set("theme", th); }
$("#themeBtn").addEventListener("click", () => { const th = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; applyTheme(th); api("set_pref", { theme: th }).catch(() => {}); });
$("#langSel").addEventListener("change", (e) => { setLang(e.target.value); api("set_pref", { lang: e.target.value }).catch(() => {}); refreshAll(); renderRight(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "F5") { e.preventDefault(); refreshAll(); }
  if (e.key === "F1") { e.preventDefault(); openHelp(); }
});
window.addEventListener("focus", () => { if (S.info && !document.querySelector(".overlay")) refreshAll(); });

// =====================================================================  Start
async function init() {
  if (new URLSearchParams(location.search).get("shot")) { try { localStorage.clear(); } catch { /* ignore */ } }
  try { S.app = await api("app_info"); } catch (e) { toast(e.message, "err"); return; }
  applyTheme(store.get("theme", S.app.config.theme || "dark"));
  setLang(S.app.config.lang || "de");
  $("#langSel").value = LANG;
  $("#demoBadge").classList.toggle("hidden", !S.app.demo);
  S.info = S.app.repo;
  if (S.info?.github) setTarget(S.info.github.owner, S.info.github.repo, false);
  const lv = store.get("view.left", "graph"), rv = store.get("view.right", "repos");
  S.views.left = lv; S.views.right = rv;
  $$(".tabs[data-pane=left] .tab").forEach((b) => b.classList.toggle("active", b.dataset.view === lv));
  $$("#leftBody .view").forEach((v) => v.classList.toggle("active", v.id === "v-" + lv));
  $$(".tabs[data-pane=right] .tab").forEach((b) => b.classList.toggle("active", b.dataset.view === rv));
  $$("#rightBody .view").forEach((v) => v.classList.toggle("active", v.id === "v-" + rv));
  if (S.app.has_token) { api("gh_user").then((u) => { S.gh.user = u; renderAccount(); }).catch((e) => toast(e.message, "err")); }
  await refreshAll();
  if (S.app.has_token) await loadRepos(); else renderRight();
  const shot = new URLSearchParams(location.search).get("shot");
  if (shot && window.SHOTS && SHOTS[shot]) { try { await SHOTS[shot](); } catch (e) { console.error(e); } document.title = "READY"; }
}
setInterval(() => api("ping").catch(() => {}), 15000);   // hält das Programm am Leben, solange das Fenster offen ist
init();
