/* GitHub-Repositories bearbeiten (umbenennen, Beschreibung, Themen, Sichtbarkeit, Archiv) und löschen */
"use strict";

function isLinkedLocal(r) {
  const g = S.info?.github;
  return !!g && `${g.owner}/${g.repo}`.toLowerCase() === r.full_name.toLowerCase();
}

function repoMenu(e, r) {
  const b = e.currentTarget.getBoundingClientRect();
  contextMenu(b.right - 240, b.bottom + 2, [
    { icon: "✎", label: t("Bearbeiten …"), run: () => editRepoDialog(r) },
    { icon: "🗄", label: r.archived ? t("Archivierung aufheben") : t("Archivieren (schreibgeschützt)"), run: () => archiveRepo(r) },
    { icon: "🌐", label: t("Auf github.com öffnen"), run: () => openUrl(r.html_url && r.html_url !== "#" ? r.html_url : `https://github.com/${r.full_name}`) },
    "-",
    { icon: "🗑", label: t("Repository löschen …"), danger: true, run: () => deleteRepoDialog(r) },
  ]);
}

function applyRepoUpdate(oldFull, repo) {
  const i = S.gh.repos.findIndex((x) => x.full_name === oldFull);
  if (i >= 0) S.gh.repos[i] = { ...S.gh.repos[i], ...repo };
  if (S.gh.target && `${S.gh.target.owner}/${S.gh.target.repo}` === oldFull) { S.gh.target = { owner: repo.owner?.login || S.gh.target.owner, repo: repo.name }; }
}

async function editRepoDialog(r) {
  let branches = [];
  try { branches = (await api("gh_branches", { owner: r.owner.login, repo: r.name })).map((b) => b.name); } catch { branches = [r.default_branch]; }
  const linked = isLinkedLocal(r);
  const f = {
    name: h("input", { type: "text", value: r.name, spellcheck: "false" }),
    description: h("textarea", { rows: 2 }, r.description || ""),
    homepage: h("input", { type: "text", value: r.homepage || "", placeholder: "https://…" }),
    topics: h("input", { type: "text", value: (r.topics || []).join(", "), placeholder: "python, raspberry-pi, sensor" }),
    default_branch: h("select", {}, (branches.length ? branches : [r.default_branch]).map((b) => h("option", { value: b, selected: b === r.default_branch }, b))),
    private: h("input", { type: "checkbox", checked: r.private }),
    has_issues: h("input", { type: "checkbox", checked: r.has_issues !== false }),
    has_wiki: h("input", { type: "checkbox", checked: !!r.has_wiki }),
    update_remote: h("input", { type: "checkbox", checked: true }),
  };
  const nameHint = h("span", { class: "hint" });
  const checkName = () => {
    const v = f.name.value.trim();
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(v)) { nameHint.textContent = "✖ " + t("Erlaubt: Buchstaben, Ziffern, - _ . (max. 100 Zeichen)"); nameHint.style.color = "var(--err)"; return; }
    if (v !== r.name) { nameHint.textContent = "⚠ " + t("Neue Adresse: ") + `github.com/${r.owner.login}/${v}` + " – " + t("alte Links und Klone werden von GitHub weitergeleitet."); nameHint.style.color = "var(--warn)"; }
    else { nameHint.textContent = ""; }
  };
  f.name.addEventListener("input", checkName);
  const visWarn = h("span", { class: "hint" });
  f.private.addEventListener("change", () => { visWarn.textContent = f.private.checked === r.private ? "" : (f.private.checked ? t("Wird privat: nur du und Mitarbeiter sehen es; Sterne/Beobachter öffentlicher Nutzer gehen verloren.") : t("Wird öffentlich: jeder im Internet kann Code, Historie und Issues sehen!")); visWarn.style.color = "var(--warn)"; });
  const fld = (label, el, hint) => h("div", { class: "field" }, h("label", {}, label), el, hint || null);
  const chk = (el, label, hint) => h("div", { class: "field check" }, el, h("label", {}, label), hint || null);
  const body = h("div", {},
    fld(t("Name"), f.name, nameHint),
    fld(t("Beschreibung"), f.description),
    h("div", { class: "field" }, h("div", { class: "row2" }, h("div", {}, h("label", {}, t("Webseite")), f.homepage), h("div", {}, h("label", {}, t("Standard-Branch")), f.default_branch))),
    fld(t("Themen (Topics, durch Komma getrennt)"), f.topics, h("span", { class: "hint" }, t("Kleinbuchstaben, Ziffern und Bindestrich; helfen bei der Suche auf GitHub."))),
    chk(f.private, t("Privat"), visWarn),
    chk(f.has_issues, t("Issues aktiviert")),
    chk(f.has_wiki, t("Wiki aktiviert")),
    linked ? chk(f.update_remote, t("Bei Umbenennung die Remote-Adresse im lokalen Repository anpassen"), h("span", { class: "hint" }, S.info.path)) : null);
  const res = await modal({ title: "✎ " + t("Repository bearbeiten") + " – " + r.full_name, wide: true, body,
    buttons: [{ label: t("Abbrechen"), value: null }, { label: t("Speichern"), primary: true, value: () => ({
      name: f.name.value.trim(), description: f.description.value.trim(), homepage: f.homepage.value.trim(), default_branch: f.default_branch.value,
      private: f.private.checked, has_issues: f.has_issues.checked, has_wiki: f.has_wiki.checked, update_remote: f.update_remote.checked,
      topics: f.topics.value.split(",").map((x) => x.trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean) }) }] });
  if (!res) return;
  if (res.private !== r.private && !res.private && !await confirmBox(t("Öffentlich machen?"), r.full_name + "\n\n" + t("Das Repository wird für alle im Internet sichtbar. Fortfahren?"), t("Öffentlich machen"), true)) return;
  const payload = { owner: r.owner.login, repo: r.name, ...res };
  for (const k of ["description", "homepage", "default_branch", "private", "has_issues", "has_wiki"]) if ((r[k] ?? (k === "has_issues" ? true : k === "has_wiki" ? false : "")) === res[k]) delete payload[k];
  if (JSON.stringify(r.topics || []) === JSON.stringify(res.topics)) delete payload.topics;
  if (res.name === r.name) delete payload.name;
  try {
    const out = await api("gh_update_repo", payload, { busy: t("Speichere auf GitHub …") });
    applyRepoUpdate(r.full_name, out.repo);
    let msg = t("Repository aktualisiert: ") + out.repo.full_name;
    if (out.updated_remote?.length) msg += "\n" + t("Lokale Remote-Adresse angepasst: ") + out.updated_remote.map((x) => `${x.remote} → ${x.url}`).join(", ");
    toast(msg);
    await refreshAll(); renderRight();
  } catch (e) { toast(e.message, "err"); }
}

async function archiveRepo(r) {
  const on = !r.archived;
  const ok = await confirmBox(on ? t("Repository archivieren") : t("Archivierung aufheben"), r.full_name + "\n\n" + (on
    ? t("Das Repository wird schreibgeschützt: kein Push, keine neuen Issues oder Pull Requests. Alles bleibt erhalten und kann jederzeit wieder freigegeben werden – die sichere Alternative zum Löschen.")
    : t("Das Repository wird wieder beschreibbar.")), on ? t("Archivieren") : t("Freigeben"));
  if (!ok) return;
  try { const out = await api("gh_update_repo", { owner: r.owner.login, repo: r.name, archived: on }, { busy: true }); applyRepoUpdate(r.full_name, out.repo); toast(on ? t("Archiviert") : t("Archivierung aufgehoben")); renderRight(); }
  catch (e) { toast(e.message, "err"); }
}

async function deleteRepoDialog(r) {
  const linked = isLinkedLocal(r);
  const conf = h("input", { type: "text", class: "confirm-name", placeholder: r.full_name, spellcheck: "false", autocomplete: "off" });
  const rmRemote = h("input", { type: "checkbox", checked: false });
  const body = h("div", {},
    h("div", { class: "danger-zone" }, h("b", {}, "⚠ ", t("Das Löschen kann nicht rückgängig gemacht werden.")),
      h("ul", {}, h("li", {}, t("Code, Branches, Tags und gesamte Historie auf GitHub")), h("li", {}, t("Issues, Pull Requests, Kommentare, Releases, Wiki")), h("li", {}, t("GitHub-Actions-Läufe, Sterne und Beobachter")), h("li", {}, t("Forks bleiben bestehen, ebenso alle lokalen Klone auf Rechnern")))),
    h("p", {}, t("Tipp: Wenn du das Projekt nur stilllegen willst, ist „Archivieren“ die sichere Alternative.")),
    linked ? h("div", { class: "field check" }, rmRemote, h("label", {}, t("Remote im lokalen Repository ebenfalls entfernen")), h("span", { class: "hint" }, S.info.path)) : null,
    h("div", { class: "field" }, h("label", {}, t("Zur Bestätigung den vollständigen Namen eintippen:"), " ", h("code", {}, r.full_name)), conf),
    h("p", { class: "hint muted" }, t("Das Token benötigt dafür das Recht „delete_repo“.")));
  const ov = await new Promise((resolve) => {
    const p = modal({ title: "🗑 " + t("Repository löschen") + " – " + r.full_name, wide: true, body,
      buttons: [{ label: t("Abbrechen"), value: null }, { label: t("Endgültig löschen"), danger: true, value: () => conf.value.trim() }] });
    setTimeout(() => {
      const btn = $$(".overlay:last-child .btn.danger")[0];
      const upd = () => { btn.disabled = conf.value.trim().toLowerCase() !== r.full_name.toLowerCase(); };
      conf.addEventListener("input", upd); upd(); conf.focus();
    }, 20);
    p.then(resolve);
  });
  if (!ov || ov.toLowerCase() !== r.full_name.toLowerCase()) return;
  try {
    const out = await api("gh_delete_repo", { owner: r.owner.login, repo: r.name, confirm: ov, remove_remote: rmRemote.checked }, { busy: t("Lösche auf GitHub …") });
    S.gh.repos = S.gh.repos.filter((x) => x.full_name !== r.full_name);
    if (S.gh.target && `${S.gh.target.owner}/${S.gh.target.repo}`.toLowerCase() === r.full_name.toLowerCase()) S.gh.target = null;
    toast(t("Gelöscht: ") + out.deleted + (out.removed_remote?.length ? "\n" + t("Lokales Remote entfernt: ") + out.removed_remote.join(", ") : ""));
    await refreshAll(); renderRight();
  } catch (e) { toast(e.message, "err"); }
}
