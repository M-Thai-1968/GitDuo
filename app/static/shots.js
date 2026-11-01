/* Automatische Bildschirmfotos für das Handbuch (nur aktiv mit ?shot=NAME, wird von tools/make_screenshots.py genutzt) */
"use strict";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clickText = (sel, txt) => { const el = $$(sel).find((e) => e.textContent.includes(txt)); if (el) el.click(); return el; };
const rowBySubject = (s) => $$(".grow").find((r) => r.textContent.includes(s));

window.SHOTS = {
  async uebersicht() { await sleep(400); },
  async commit() {
    showView("right", "repos");
    rowBySubject("Display: Temperatur")?.click(); await sleep(900);
  },
  async kontextmenue() {
    const r = rowBySubject("Luftdruck in hPa"); r.click(); await sleep(600);
    const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: b.left + 300, clientY: b.top + 14 })); await sleep(300);
  },
  async aenderungen() { S.change = { path: "src/sensor.py", staged: false, untracked: false }; S.draftSummary = "Sensor: Docstring und Kalibrierfunktion"; showView("left", "changes"); await sleep(900); },
  async branches() { showView("left", "branches"); showView("right", "sync"); await sleep(1200); },
  async stash() { S.stashSel = S.stashes[0]?.ref; showView("left", "stash"); await sleep(900); },
  async dateien() {
    S.fileSel = "README.md"; S.filesRef = "WORKTREE"; S.fileTab = "content"; showView("left", "files");
    openGhFile("README.md"); await sleep(1400);
  },
  async blame() { S.fileSel = "src/sensor.py"; S.filesRef = "HEAD"; S.fileList = null; S.fileTab = "blame"; showView("left", "files"); showView("right", "ghfiles"); await sleep(1200); },
  async abgleich() { S.sync = { branch: "main", worktree: true, file: "README.md" }; showView("right", "sync"); showView("left", "graph"); await sleep(1500); },
  async ghcommits() { showView("right", "ghcommits"); await sleep(900); const it = $$("#v-ghcommits .issue")[0]; it?.click(); await sleep(900); },
  async issues() { S.gh.issueSel = 7; showView("right", "issues"); await sleep(1300); },
  async pulls() { S.gh.pullSel = 8; showView("right", "pulls"); await sleep(1300); },
  async releases() { showView("right", "releases"); await sleep(900); },
  async actions() { showView("right", "actions"); await sleep(900); },
  async verbinden() { connectDialog(); await sleep(500); },
  async klonen() { cloneDialog(S.gh.repos.find((r) => r.name === "dotfiles")); await sleep(500); },
  async neuerbranch() { newBranch(); await sleep(400); document.querySelector(".overlay input").value = "feature/mqtt"; },
  async mergen() { doMerge("feature/logging"); await sleep(400); },
  async neuerpr() { showView("right", "pulls"); await sleep(600); newPull("feature/logging"); await sleep(800); document.querySelector(".overlay textarea").value = "Schreibt alle Messwerte zusätzlich in eine CSV-Datei."; },
  async neuesrepo() { createRepoDialog(); await sleep(400); },
  async protokoll() { await api("fetch"); await api("git_raw", { cmd: "log --oneline -5" }); await api("git_raw", { cmd: "status -sb" }); $("#drawer").classList.remove("hidden"); await refreshLog(); await sleep(300); },
  async push() { doPush(); await sleep(500); },
  async hell() { applyTheme("light"); S.change = { path: "src/sensor.py", staged: false }; showView("left", "graph"); rowBySubject("Merge branch")?.click(); showView("right", "issues"); S.gh.issueSel = 7; renderRight(); await sleep(1300); },
  async englisch() { setLang("en"); $("#langSel").value = "en"; await refreshAll(); showView("right", "sync"); await sleep(1300); },
  async konflikt() {
    await api("stash_save", { message: "Vor Konflikt-Demo", untracked: true });
    await api("checkout", { name: "feature/kalibrierung" });
    try { await api("merge", { name: "bugfix/druck-einheit" }); } catch (e) { /* Konflikt erwartet */ }
    await refreshAll(); S.confSel = "src/sensor.py"; showView("left", "conflicts"); showView("right", "sync"); await sleep(1500);
  },
  async konto1() { await api("set_pref", { setup: null }); S.app.config.setup = null; W.username = ""; openWizard(0); await sleep(200); const i = $(".wiz-body input"); i.value = "max-mustermann"; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); await sleep(900); },
  async konto1b() { S.app.config.setup = { step: 0, username: "demo-user", done: {} }; openWizard(0); await sleep(1000); },
  async konto2() { S.app.config.setup = { step: 1, username: "max-mustermann", done: { name: true } }; openWizard(1); await sleep(500); },
  async konto3() { S.app.config.setup = { step: 2, username: "max-mustermann", done: { name: true, signup: true } }; openWizard(2); await sleep(500); },
  async konto4() { S.app.config.setup = { step: 3, username: "demo-user", done: { name: true, signup: true, "2fa": true } }; openWizard(3); await sleep(1000); },
  async konto5() { S.app.config.setup = { step: 4, username: "demo-user", done: { name: true, signup: true, "2fa": true, token: true } }; S.gh.user = await api("gh_user"); openWizard(4); await sleep(1000); },
  async konto6() { await api("setup_ssh_keygen", { email: "demo-user@github" }).catch(() => {}); S.app.config.setup = { step: 5, username: "demo-user", done: { name: true, signup: true, "2fa": true, token: true, identity: true } }; openWizard(5); await sleep(900); clickText(".wiz-body button", "Zu GitHub hochladen"); await sleep(700); },
  async konto7() {
    S.app.config.setup = { step: 6, username: "demo-user", done: { name: true, signup: true, "2fa": true, token: true, identity: true, ssh: true } }; S.gh.user = await api("gh_user"); openWizard(6); await sleep(1000);
    const set = (lbl, v) => { const row = $$(".vf").find((r) => r.querySelector("label")?.textContent === lbl); const i = row?.querySelector("input,textarea"); if (i) i.value = v; };
    set("E-Mail (Anmeldung)", "max.mustermann@example.com"); set("GitHub-Passwort", "Sehr-geheimes-Passwort-2026"); set("App / Gerät", "Aegis (Smartphone)");
    set("Wiederherstellungscodes (je Zeile ein Code)", "a1b2c-3d4e5\nf6g7h-8i9j0\nk1l2m-3n4o5"); set("Läuft ab am", "2027-01-30");
    const pw = $$(".vf-pw input"); pw[0].value = pw[1].value = "Mein-Datei-Passwort-2026!"; pw[0].dispatchEvent(new Event("input"));
    clickText(".wiz-body button", "Verschlüsselt speichern"); await sleep(2500);
    $(".wiz-body").scrollTop = 99999; await sleep(300);
  },
  async konto7a() {
    S.app.config.setup = { step: 6, username: "demo-user", done: { name: true, signup: true, "2fa": true, token: true, identity: true, ssh: true } }; S.gh.user = await api("gh_user"); openWizard(6); await sleep(1000);
    const set = (lbl, v) => { const row = $$(".vf").find((r) => r.querySelector("label")?.textContent === lbl); const i = row?.querySelector("input,textarea"); if (i) i.value = v; };
    set("E-Mail (Anmeldung)", "max.mustermann@example.com"); set("GitHub-Passwort", "Sehr-geheimes-Passwort-2026"); set("App / Gerät", "Aegis (Smartphone)");
    set("Wiederherstellungscodes (je Zeile ein Code)", "a1b2c-3d4e5\nf6g7h-8i9j0\nk1l2m-3n4o5"); await sleep(200);
  },
  async konto8() { S.app.config.setup = { step: 7, username: "demo-user", done: { name: true, signup: true, "2fa": true, token: true, identity: true, ssh: true, vault: true } }; openWizard(7); await sleep(600); },
  async konto9() {
    const info = await api("vault_info", { username: "demo-user" });
    await api("vault_save", { path: info.default_path, password: "Mein-Datei-Passwort-2026!", include_token: true, data: { konto: { benutzername: "demo-user", email: "max.mustermann@example.com", passwort: "Sehr-geheimes-Passwort-2026", profil_url: "https://github.com/demo-user", angelegt_am: "2026-11-01" }, zwei_faktor: { methode: "Authenticator-App", app: "Aegis (Smartphone)", wiederherstellungscodes: ["a1b2c-3d4e5", "f6g7h-8i9j0"] }, token: { rechte: "repo, workflow, read:org, admin:public_key", ablaufdatum: "2027-01-30", erstellt: "2026-11-01" }, git_identitaet: { name: "Demo User", email: "12345678+demo-user@users.noreply.github.com" }, ssh: {}, notizen: "" } });
    openVaultDialog(info.default_path); await sleep(400); $(".overlay input[type=password]").value = "Mein-Datei-Passwort-2026!";
  },
  async konto10() {
    const info = await api("vault_info", { username: "demo-user" });
    await api("vault_save", { path: info.default_path, password: "Mein-Datei-Passwort-2026!", include_token: true, data: { konto: { benutzername: "demo-user", email: "max.mustermann@example.com", passwort: "Sehr-geheimes-Passwort-2026", profil_url: "https://github.com/demo-user", angelegt_am: "2026-11-01" }, zwei_faktor: { methode: "Authenticator-App", app: "Aegis (Smartphone)", wiederherstellungscodes: ["a1b2c-3d4e5", "f6g7h-8i9j0"] }, token: { rechte: "repo, workflow, read:org, admin:public_key", ablaufdatum: "2027-01-30", erstellt: "2026-11-01" }, git_identitaet: { name: "Demo User", email: "12345678+demo-user@users.noreply.github.com" }, ssh: {}, notizen: "Konto für private Projekte" } });
    const r = await api("vault_open", { path: info.default_path, password: "Mein-Datei-Passwort-2026!" }); showVault(r, "x"); await sleep(400);
  },
  async repomenue() { showView("right", "repos"); await sleep(500); const c = $$(".card").find((x) => x.textContent.includes("wetterstation")); const b = $$("button", c).find((x) => x.textContent === "⋯"); b.click(); await sleep(300); },
  async repobearbeiten() {
    showView("right", "repos"); await sleep(400); editRepoDialog(S.gh.repos.find((r) => r.name === "wetterstation")); await sleep(900);
    const n = $(".overlay input[type=text]"); n.value = "wetterstation-pi"; n.dispatchEvent(new Event("input"));
    $(".overlay textarea").value = "Raspberry-Pi-Wetterstation mit BME280, OLED-Display und CSV-Logging"; await sleep(200);
  },
  async repoloeschen() { showView("right", "repos"); await sleep(400); deleteRepoDialog(S.gh.repos.find((r) => r.name === "can-tool")); await sleep(300); const i = $(".overlay .confirm-name"); i.value = "demo-user/can-tool"; i.dispatchEvent(new Event("input")); await sleep(200); },
  async repoliste() {
    await api("gh_update_repo", { owner: "demo-user", repo: "wetterstation", name: "wetterstation-pi", description: "Raspberry-Pi-Wetterstation mit BME280, OLED-Display und CSV-Logging", topics: ["raspberry-pi", "sensor", "python", "iot"] });
    await api("gh_update_repo", { owner: "demo-user", repo: "dotfiles", archived: true });
    await api("gh_delete_repo", { owner: "demo-user", repo: "can-tool", confirm: "demo-user/can-tool" });
    S.gh.target = null; await loadRepos(); await refreshAll(); showView("right", "repos"); toast("Repository aktualisiert: demo-user/wetterstation-pi"); await sleep(600);
  },
};
