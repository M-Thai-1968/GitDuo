/* Assistent "Neues GitHub-Konto einrichten" */
"use strict";

const WIZ_STEPS = [
  { id: "name", title: "Benutzername wählen" },
  { id: "signup", title: "Konto registrieren" },
  { id: "2fa", title: "Zwei-Faktor-Schutz" },
  { id: "token", title: "Token & Verbinden" },
  { id: "identity", title: "Git-Identität" },
  { id: "ssh", title: "SSH-Schlüssel (optional)" },
  { id: "vault", title: "Kontodaten sichern" },
  { id: "repo", title: "Erstes Repository" },
];

const W = { step: 0, username: "", done: {}, el: null, check: null };

function wizSave() {
  const setup = { step: W.step, username: W.username, done: W.done };
  if (S.app?.config) S.app.config.setup = setup;
  api("set_pref", { setup }).catch(() => {});
}

async function openUrl(url) {
  try {
    const r = await api("setup_open_url", { url });
    if (r.demo) toast(t("Demo-Modus: Im echten Betrieb öffnet sich jetzt ") + url, "info", 5000);
    else if (!r.opened) window.open(url, "_blank");
    else toast(t("Im Browser geöffnet: ") + url, "info");
  } catch (e) { toast(e.message, "err"); }
}

function copyBtn(text, label) {
  return h("button", { class: "btn sm", type: "button", onclick: () => { navigator.clipboard?.writeText(text).then(() => toast(t("Kopiert"), "info", 1200), () => toast(t("Kopieren nicht möglich – bitte markieren"), "err")); } }, "⧉ ", label || t("Kopieren"));
}
const doneBox = (key, label) => h("label", { class: "wiz-done" }, h("input", { type: "checkbox", checked: !!W.done[key], onchange: (e) => { W.done[key] = e.target.checked; wizSave(); wizRender(); } }), label);
const P = (...k) => h("p", {}, ...k);

function openWizard(startStep) {
  const st = S.app?.config?.setup;
  if (st) Object.assign(W, { step: st.step || 0, username: st.username || "", done: st.done || {} });
  if (startStep !== undefined) W.step = startStep;
  if (S.app?.has_token && !S.app.demo && W.step < 3 && startStep === undefined && !W.username) W.step = 4;
  closeWizard();
  W.el = h("div", { class: "overlay" });
  W.el.addEventListener("mousedown", (e) => { if (e.target === W.el) closeWizard(); });
  document.body.appendChild(W.el);
  document.addEventListener("keydown", wizKey);
  wizRender();
}
function closeWizard() { if (W.el) { W.el.remove(); W.el = null; document.removeEventListener("keydown", wizKey); } }
function wizKey(e) { if (e.key === "Escape") closeWizard(); }
function wizGo(i) { W.step = Math.max(0, Math.min(WIZ_STEPS.length - 1, i)); wizSave(); wizRender(); }

function wizRender() {
  if (!W.el) return;
  const steps = h("ol", { class: "wiz-steps" }, WIZ_STEPS.map((s, i) => h("li", { class: (i === W.step ? "cur " : "") + (W.done[s.id] ? "ok" : ""), onclick: () => wizGo(i) },
    h("span", { class: "num" }, W.done[s.id] ? "✔" : i + 1), h("span", {}, t(s.title)))));
  const body = h("div", { class: "wiz-body" });
  const foot = h("div", { class: "mf" },
    h("span", { class: "muted", style: { marginRight: "auto", fontSize: "12px" } }, t("Schritt"), ` ${W.step + 1} / ${WIZ_STEPS.length}`),
    h("button", { class: "btn", onclick: closeWizard }, t("Schließen")),
    W.step > 0 ? h("button", { class: "btn", onclick: () => wizGo(W.step - 1) }, "‹ ", t("Zurück")) : null,
    W.step < WIZ_STEPS.length - 1 ? h("button", { class: "btn remote", onclick: () => wizGo(W.step + 1) }, t("Weiter"), " ›")
      : h("button", { class: "btn remote", onclick: async () => { W.done.repo = true; wizSave(); closeWizard(); S.app = await api("app_info"); if (S.app.has_token) loadRepos(); toast(t("Einrichtung abgeschlossen")); } }, t("Fertig")));
  fill(W.el, h("div", { class: "modal wiz" }, h("h3", {}, "🐙 ", t("Neues GitHub-Konto einrichten")), h("div", { class: "wiz-grid" }, steps, body), foot));
  ({ name: stepName, signup: stepSignup, "2fa": step2fa, token: stepToken, identity: stepIdentity, ssh: stepSsh, vault: stepVault, repo: stepRepo }[WIZ_STEPS[W.step].id])(body);
}

// ------------------------------------------------------------------ 1. Benutzername
function stepName(el) {
  const inp = h("input", { type: "text", value: W.username, placeholder: "z.B. max-mustermann", spellcheck: "false", autocomplete: "off" });
  const res = h("div", { class: "wiz-result" });
  let timer = null;
  const show = (r) => {
    W.check = r;
    if (!r) return fill(res);
    if (!r.valid) return fill(res, h("div", { class: "bad" }, "✖ ", r.problems.map(t).join(" · ")));
    if (r.available === true) { fill(res, h("div", { class: "good" }, "✔ ", h("b", {}, r.name), " ", t("ist frei."), " ", t("Deine Profiladresse wird:"), " ", h("code", {}, "github.com/" + r.name))); W.done.name = true; wizSave(); markStep(); return; }
    if (r.available === false) {
      const base = r.name.replace(/-+$/, "");
      const ideas = [base + "-dev", base + "-de", base + new Date().getFullYear(), base.split("-")[0] + "-" + (base.split("-")[1] || "code")].filter((x, i, a) => x.length <= 39 && x.toLowerCase() !== r.name.toLowerCase() && a.indexOf(x) === i);
      return fill(res, h("div", { class: "bad" }, "✖ ", h("b", {}, r.name), " ", t("ist bereits vergeben.")),
        h("div", { class: "muted", style: { marginTop: "6px" } }, t("Vorschläge (anklicken zum Prüfen): "), ideas.map((x) => h("button", { class: "btn sm", style: { margin: "2px" }, onclick: () => { inp.value = x; run(); } }, x))));
    }
    fill(res, h("div", { class: "warnc" }, "⚠ ", t("Format ist gültig, Verfügbarkeit konnte nicht geprüft werden: "), r.error || ""));
  };
  const run = async () => {
    W.username = inp.value.trim(); wizSave();
    if (!W.username) return show(null);
    fill(res, h("span", { class: "spin" }), " ", t("Prüfe …"));
    try { show(await api("setup_check_username", { name: W.username })); } catch (e) { fill(res, h("div", { class: "bad" }, e.message)); }
  };
  inp.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 600); });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
  fill(el,
    h("h4", {}, t("Welchen Benutzernamen möchtest du?")),
    P(t("Der Benutzername ist öffentlich und Teil aller Adressen, z.B. "), h("code", {}, "github.com/benutzername/projekt"), t(". Er lässt sich später ändern, alte Links funktionieren dann aber nicht mehr zuverlässig.")),
    h("div", { class: "field" }, h("label", {}, t("Benutzername")), h("div", { style: { display: "flex", gap: "6px" } }, inp, h("button", { class: "btn remote", onclick: run }, t("Verfügbarkeit prüfen")))),
    res,
    h("div", { class: "wiz-box" }, h("b", {}, t("Regeln von GitHub")),
      h("ul", {}, h("li", {}, t("höchstens 39 Zeichen")), h("li", {}, t("nur Buchstaben a–z, Ziffern und Bindestrich erlaubt")), h("li", {}, t("kein Bindestrich am Anfang oder Ende, keine zwei hintereinander"))),
      h("div", { class: "muted" }, t("Die Prüfung erkennt vergebene Namen. Reservierte oder gesperrte Namen meldet GitHub erst bei der Registrierung."))),
    h("p", { class: "muted" }, t("Du hast schon ein Konto? "), h("a", { href: "#", onclick: (e) => { e.preventDefault(); wizGo(3); } }, t("Direkt zu Schritt 4 (Token & Verbinden)"))));
  if (W.username) run();
  setTimeout(() => inp.focus(), 30);
}
function markStep() { $$(".wiz-steps li", W.el).forEach((li, i) => { const ok = !!W.done[WIZ_STEPS[i].id]; li.classList.toggle("ok", ok); li.querySelector(".num").textContent = ok ? "✔" : i + 1; }); }

// ------------------------------------------------------------------ 2. Registrieren
function stepSignup(el) {
  fill(el,
    h("h4", {}, t("Konto auf github.com anlegen")),
    P(t("Die Registrierung erfolgt aus Sicherheitsgründen direkt bei GitHub im Browser (mit Sicherheitsrätsel und E-Mail-Code). GitDuo öffnet die Seite für dich – folge dort diesen Schritten:")),
    h("ol", { class: "wiz-list" },
      h("li", {}, h("b", {}, t("E-Mail-Adresse")), " – ", t("eine Adresse, die du regelmäßig liest (für Bestätigung und Sicherheitsmeldungen).")),
      h("li", {}, h("b", {}, t("Passwort")), " – ", t("mindestens 15 Zeichen, oder mindestens 8 Zeichen mit Ziffer und Kleinbuchstabe. Am besten einen Passwort-Manager verwenden (unter Mint z.B. KeePassXC).")),
      h("li", {}, h("b", {}, t("Benutzername")), " – ", W.username ? [h("code", {}, W.username), " ", copyBtn(W.username)] : h("span", { class: "muted" }, t("(in Schritt 1 festlegen)"))),
      h("li", {}, h("b", {}, t("Sicherheitsrätsel")), " – ", t("das Puzzle lösen, das GitHub anzeigt.")),
      h("li", {}, h("b", {}, t("Bestätigungscode")), " – ", t("den Code aus der E-Mail von GitHub eingeben.")),
      h("li", {}, h("b", {}, t("Fragen zur Person / Tarif")), " – ", t("können übersprungen werden; der kostenlose Tarif (Free) genügt."))),
    h("div", { style: { display: "flex", gap: "8px", margin: "14px 0" } },
      h("button", { class: "btn remote", onclick: () => openUrl("https://github.com/signup") }, "🌐 ", t("Registrierungsseite öffnen")),
      h("button", { class: "btn", onclick: () => openUrl("https://github.com/login") }, t("Anmeldeseite öffnen"))),
    h("div", { class: "wiz-box" }, "🔒 ", t("E-Mail und Passwort kannst du in Schritt 7 „Kontodaten sichern“ verschlüsselt in einer Infodatei ablegen.")),
    doneBox("signup", t("Ich habe das Konto angelegt und die E-Mail-Adresse bestätigt")));
}

// ------------------------------------------------------------------ 3. 2FA
function step2fa(el) {
  fill(el,
    h("h4", {}, t("Konto mit Zwei-Faktor-Authentifizierung schützen")),
    P(t("GitHub verlangt die Zwei-Faktor-Authentifizierung (2FA) für Konten, die Code beitragen. Am besten gleich einrichten:")),
    h("ol", { class: "wiz-list" },
      h("li", {}, t("Seite „Password and authentication“ öffnen (Knopf unten) und „Enable two-factor authentication“ wählen.")),
      h("li", {}, h("b", {}, t("Authenticator-App")), " – ", t("QR-Code mit einer App scannen: auf dem Smartphone z.B. Aegis, Google oder Microsoft Authenticator; unter Linux Mint die App „Authenticator“ (Flathub).")),
      h("li", {}, h("b", {}, t("Wiederherstellungscodes")), " – ", t("herunterladen und sicher aufbewahren (z.B. im Passwort-Manager). Ohne sie ist das Konto bei Verlust des Handys verloren!")),
      h("li", {}, t("Optional zusätzlich einen Passkey oder Sicherheitsschlüssel hinzufügen."))),
    h("div", { style: { margin: "14px 0" } }, h("button", { class: "btn remote", onclick: () => openUrl("https://github.com/settings/security") }, "🔐 ", t("Sicherheitseinstellungen öffnen"))),
    h("div", { class: "wiz-box" }, t("Hinweis: Auf die Arbeit mit GitDuo hat 2FA keinen Einfluss – GitDuo meldet sich mit dem Token aus Schritt 4 an."), " 🔒 ", t("Die Wiederherstellungscodes kannst du in Schritt 7 in die verschlüsselte Infodatei übernehmen.")),
    doneBox("2fa", t("2FA ist eingerichtet und die Wiederherstellungscodes sind gesichert")));
}

// ------------------------------------------------------------------ 4. Token
async function stepToken(el) {
  const tok = h("input", { type: "password", placeholder: "ghp_…", spellcheck: "false", autocomplete: "off" });
  const status = h("div", { class: "wiz-result" });
  const showUser = (u) => {
    const mismatch = W.username && u.login.toLowerCase() !== W.username.toLowerCase();
    fill(status, h("div", { class: "good" }, "✔ ", t("Verbunden als "), h("b", {}, u.login), u.name ? ` (${u.name})` : ""),
      mismatch ? h("div", { class: "warnc" }, "⚠ ", t("Der angemeldete Name weicht vom gewählten Benutzernamen ab: "), W.username) : null);
  };
  const connect = async (fromCli) => {
    if (!fromCli && !tok.value.trim()) return toast(t("Bitte Token einfügen"), "err");
    fill(status, h("span", { class: "spin" }), " ", t("Verbinde …"));
    try {
      const u = await api("gh_set_token", fromCli ? { from_gh_cli: true } : { token: tok.value });
      S.gh.user = u; S.app = await api("app_info"); renderAccount(); W.done.token = true; W.ghUser = u; wizSave(); markStep(); showUser(u); tok.value = "";
    } catch (e) { fill(status, h("div", { class: "bad" }, "✖ ", e.message)); }
  };
  const url = await api("setup_token_url").catch(() => "https://github.com/settings/tokens/new");
  fill(el,
    h("h4", {}, t("Zugriffstoken erzeugen und GitDuo verbinden")),
    P(t("Mit einem persönlichen Zugriffstoken (Personal Access Token) darf GitDuo in deinem Namen Repositories, Issues und Pull Requests verwalten sowie pushen.")),
    h("ol", { class: "wiz-list" },
      h("li", {}, t("Token-Seite öffnen – die nötigen Rechte sind bereits vorausgewählt: "), ["repo", "workflow", "read:org", "admin:public_key", "delete_repo"].map((s) => [h("code", {}, s), " "])),
      h("li", {}, t("Bei „Expiration“ eine Laufzeit wählen (empfohlen: 90 Tage; danach hier einfach ein neues Token eintragen).")),
      h("li", {}, t("Unten auf „Generate token“ klicken und das Token sofort kopieren – GitHub zeigt es nur einmal an.")),
      h("li", {}, t("Token hier einfügen und „Verbinden“ klicken."))),
    h("div", { style: { margin: "10px 0" } }, h("button", { class: "btn remote", onclick: () => openUrl(url) }, "🔑 ", t("Token-Seite öffnen (Rechte vorausgewählt)"))),
    h("div", { class: "field" }, h("label", {}, "Token"), h("div", { style: { display: "flex", gap: "6px" } }, tok, h("button", { class: "btn primary", onclick: () => connect(false) }, t("Verbinden")),
      S.app?.gh_cli ? h("button", { class: "btn", onclick: () => connect(true) }, t("Von GitHub CLI übernehmen")) : null)),
    status,
    h("p", { class: "muted", style: { fontSize: "12px" } }, t("Das Token wird nur lokal in ~/.config/gitduo/config.json (Rechte 600) gespeichert und nie in Remote-Adressen geschrieben.")));
  tok.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); connect(false); } });
  if (S.app?.has_token) { try { const u = S.gh.user || await api("gh_user"); W.ghUser = u; W.done.token = true; markStep(); showUser(u); } catch (e) { fill(status, h("div", { class: "bad" }, e.message)); } }
}

// ------------------------------------------------------------------ 5. Git-Identität
async function stepIdentity(el) {
  const cur = await api("setup_identity").catch(() => ({}));
  const u = W.ghUser || S.gh.user;
  const noreply = u && u.id ? `${u.id}+${u.login}@users.noreply.github.com` : "";
  const name = h("input", { type: "text", value: cur.name || u?.name || "", placeholder: "Max Mustermann" });
  const email = h("input", { type: "text", value: cur.email || noreply, placeholder: "name@example.com" });
  const branch = h("input", { type: "text", value: cur.default_branch || "main" });
  const res = h("div", { class: "wiz-result" });
  fill(el,
    h("h4", {}, t("Wer bist du in den Commits?")),
    P(t("Jeder Commit enthält Name und E-Mail. Diese Angaben gelten für alle Repositories auf diesem Rechner (git config --global).")),
    cur.name ? h("div", { class: "wiz-box" }, t("Aktuell eingestellt: "), h("b", {}, cur.name), " <", cur.email || "–", ">") : null,
    h("div", { class: "field" }, h("label", {}, t("Name (wird öffentlich angezeigt)")), name),
    h("div", { class: "field" }, h("label", {}, t("E-Mail in Commits")), email,
      noreply ? h("div", { style: { marginTop: "4px" } }, h("button", { class: "btn sm", onclick: () => { email.value = noreply; } }, t("Private GitHub-Adresse verwenden")), " ", h("code", { style: { fontSize: "11px" } }, noreply))
        : h("span", { class: "hint" }, t("Tipp: Nach dem Verbinden (Schritt 4) kann hier deine private noreply-Adresse von GitHub eingesetzt werden."))),
    h("div", { class: "wiz-box" }, t("Mit der privaten noreply-Adresse bleibt deine echte E-Mail verborgen. Dazu bei GitHub unter Settings → Emails „Keep my email addresses private“ aktivieren. "),
      h("a", { href: "#", onclick: (e) => { e.preventDefault(); openUrl("https://github.com/settings/emails"); } }, t("E-Mail-Einstellungen öffnen"))),
    h("div", { class: "field" }, h("label", {}, t("Standard-Branch für neue Repositories")), branch),
    h("button", { class: "btn primary", onclick: async () => {
      try { const r = await api("setup_set_identity", { name: name.value, email: email.value, default_branch: branch.value }); W.done.identity = true; wizSave(); markStep();
        fill(res, h("div", { class: "good" }, "✔ ", t("Gespeichert: "), h("b", {}, r.name), " <", r.email, ">, ", t("Standard-Branch "), r.default_branch)); } catch (e) { fill(res, h("div", { class: "bad" }, "✖ ", e.message)); }
    } }, t("Speichern")), res);
  if (cur.name && cur.email) { W.done.identity = W.done.identity || false; }
}

// ------------------------------------------------------------------ 6. SSH
async function stepSsh(el) {
  const res = h("div", { class: "wiz-result" });
  const draw = async () => {
    const st = await api("setup_ssh_status").catch((e) => ({ error: e.message }));
    const pass = h("input", { type: "password", placeholder: t("Passphrase (optional, empfohlen)"), autocomplete: "new-password" });
    const u = W.ghUser || S.gh.user;
    fill(el,
      h("h4", {}, t("SSH-Schlüssel (optional)")),
      P(t("GitDuo selbst braucht keinen SSH-Schlüssel – Push und Pull laufen über HTTPS mit dem Token. Ein SSH-Schlüssel ist praktisch, wenn du zusätzlich im Terminal mit git arbeitest oder Remotes der Form "), h("code", {}, "git@github.com:…"), t(" verwendest.")),
      st.error ? h("div", { class: "bad" }, st.error) : st.exists
        ? h("div", {}, h("div", { class: "good" }, "✔ ", t("Schlüssel vorhanden: "), h("code", {}, st.path)),
          h("pre", { class: "wiz-key" }, st.key), h("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, copyBtn(st.key, t("Öffentlichen Schlüssel kopieren")),
            h("button", { class: "btn remote", disabled: !S.app?.has_token, title: S.app?.has_token ? "" : t("Zuerst in Schritt 4 verbinden"), onclick: async () => {
              try { const r = await api("setup_ssh_upload", {}); fill(res, h("div", { class: "good" }, "✔ ", r.already ? t("Dieser Schlüssel ist bereits bei GitHub hinterlegt.") : t("Schlüssel bei GitHub hinterlegt."))); }
              catch (e) { fill(res, h("div", { class: "bad" }, "✖ ", e.message, " – ", t("ggf. Token ohne Recht admin:public_key; dann manuell hinzufügen."))); }
            } }, "⬆ ", t("Zu GitHub hochladen")),
            h("button", { class: "btn", onclick: async () => {
              fill(res, h("span", { class: "spin" }), " ", t("Teste Verbindung zu github.com …"));
              try { const r = await api("setup_ssh_test", {}); fill(res, h("div", { class: r.ok ? "good" : "bad" }, r.ok ? "✔ " : "✖ ", r.message)); if (r.ok) { W.done.ssh = true; wizSave(); markStep(); } }
              catch (e) { fill(res, h("div", { class: "bad" }, "✖ ", e.message)); }
            } }, t("Verbindung testen")),
            h("button", { class: "btn", onclick: () => openUrl("https://github.com/settings/keys") }, t("SSH-Einstellungen bei GitHub"))))
        : h("div", {}, h("div", { class: "muted" }, t("Noch kein SSH-Schlüssel vorhanden. GitDuo kann einen modernen ed25519-Schlüssel erzeugen:")),
          h("div", { class: "field" }, h("label", {}, t("Passphrase")), pass, h("span", { class: "hint" }, t("Schützt den Schlüssel, falls jemand an deine Dateien kommt. Unter Linux Mint merkt sich der Schlüsselbund die Passphrase nach der ersten Eingabe."))),
          h("button", { class: "btn primary", onclick: async () => {
            try { await api("setup_ssh_keygen", { email: u?.login ? `${u.login}@github` : (W.username || "gitduo"), passphrase: pass.value }); toast(t("SSH-Schlüssel erzeugt")); draw(); }
            catch (e) { fill(res, h("div", { class: "bad" }, "✖ ", e.message)); }
          } }, "🔑 ", t("Schlüssel erzeugen"))),
      res,
      doneBox("ssh", t("SSH erledigt bzw. nicht benötigt")));
  };
  fill(el, h("span", { class: "spin" }));
  draw();
}

// ------------------------------------------------------------------ 7. Erstes Repository
function stepRepo(el) {
  const items = WIZ_STEPS.slice(0, 7).map((s) => h("li", { class: W.done[s.id] ? "good" : "muted" }, W.done[s.id] ? "✔ " : "○ ", t(s.title)));
  const canLink = S.info && !S.info.remotes.length;
  fill(el,
    h("h4", {}, t("Fast geschafft – jetzt das erste Repository")),
    h("ul", { class: "wiz-check" }, items),
    !S.app?.has_token ? h("div", { class: "warnc" }, "⚠ ", t("GitDuo ist noch nicht verbunden – bitte zuerst Schritt 4 abschließen.")) : null,
    h("div", { class: "wiz-choices" },
      h("button", { class: "wiz-choice", disabled: !S.app?.has_token, onclick: async () => { closeWizard(); await createRepoDialog(); } },
        h("b", {}, "＋ ", t("Neues GitHub-Repository")), h("span", {}, t("Leeres Repository auf GitHub anlegen (optional mit README)."))),
      h("button", { class: "wiz-choice", disabled: !S.app?.has_token || !canLink, onclick: async () => { closeWizard(); await createRepoDialog(); } },
        h("b", {}, "⬆ ", t("Lokales Projekt hochladen")), h("span", {}, canLink ? t("Das links geöffnete Repository ") + S.info.name + t(" auf GitHub veröffentlichen.") : t("Zuerst links ein lokales Repository ohne Remote öffnen."))),
      h("button", { class: "wiz-choice", disabled: !S.app?.has_token, onclick: () => { closeWizard(); showView("right", "repos"); loadRepos(); } },
        h("b", {}, "⬇ ", t("Repository klonen")), h("span", {}, t("Ein vorhandenes Repository aus deinem Konto auf diesen Rechner holen.")))),
    h("p", { class: "muted" }, t("Den Assistenten kannst du jederzeit über das ⚙-Symbol oben rechts im GitHub-Bereich erneut öffnen.")));
}


// =====================================================================  Verschlüsselte Kontodaten-Datei
const VAULT_FIELDS = [
  { sec: "Konto", key: "konto", fields: [
    { k: "benutzername", l: "Benutzername" }, { k: "email", l: "E-Mail (Anmeldung)" }, { k: "passwort", l: "GitHub-Passwort", secret: true },
    { k: "profil_url", l: "Profiladresse" }, { k: "angelegt_am", l: "Angelegt am", type: "date" }] },
  { sec: "Zwei-Faktor-Authentifizierung", key: "zwei_faktor", fields: [
    { k: "methode", l: "Methode", type: "select", options: ["", "Authenticator-App", "Passkey", "Sicherheitsschlüssel", "SMS", "noch nicht eingerichtet"] },
    { k: "app", l: "App / Gerät" }, { k: "wiederherstellungscodes", l: "Wiederherstellungscodes (je Zeile ein Code)", type: "textarea", secret: true, list: true }] },
  { sec: "Zugriffstoken", key: "token", fields: [
    { k: "wert", l: "Token", secret: true }, { k: "rechte", l: "Rechte (Scopes)" }, { k: "ablaufdatum", l: "Läuft ab am", type: "date" }, { k: "erstellt", l: "Erstellt am", type: "date" }] },
  { sec: "Git-Identität", key: "git_identitaet", fields: [{ k: "name", l: "Name" }, { k: "email", l: "E-Mail in Commits" }] },
  { sec: "SSH-Schlüssel", key: "ssh", fields: [
    { k: "schluessel_datei", l: "Schlüsseldatei" }, { k: "oeffentlicher_schluessel", l: "Öffentlicher Schlüssel", type: "textarea" }, { k: "passphrase", l: "Passphrase", secret: true }] },
  { sec: "Notizen", key: "notizen_bereich", fields: [{ k: "notizen", l: "Notizen", type: "textarea" }] },
];

/** Formular für die Kontodaten. opts.skipToken: Token-Feld ausblenden (wird serverseitig ergänzt) */
function vaultForm(data, opts = {}) {
  const inputs = {};
  const el = h("div", { class: "vault-form" }, VAULT_FIELDS.map((sec) => h("fieldset", {}, h("legend", {}, t(sec.sec)),
    sec.fields.map((f) => {
      if (opts.skipToken && sec.key === "token" && f.k === "wert") return opts.tokenNote || null;
      const raw = sec.key === "notizen_bereich" ? data.notizen : (data[sec.key] || {})[f.k];
      const val = Array.isArray(raw) ? raw.join("\n") : raw || "";
      let inp;
      if (f.type === "select") inp = h("select", {}, f.options.map((o) => h("option", { value: o, selected: o === val }, o ? t(o) : "–")));
      else if (f.type === "textarea") inp = h("textarea", { rows: f.list ? 4 : 2, spellcheck: "false", class: f.secret ? "secret-ta" : "" }, val);
      else inp = h("input", { type: f.secret ? "password" : (f.type || "text"), value: val, spellcheck: "false", autocomplete: "off" });
      inputs[sec.key + "." + f.k] = { inp, f, sec };
      const tools = h("span", { class: "vf-tools" },
        f.secret && f.type !== "textarea" ? h("button", { class: "ib", type: "button", title: t("Anzeigen / verbergen"), onclick: () => { inp.type = inp.type === "password" ? "text" : "password"; } }, "👁") : null,
        h("button", { class: "ib", type: "button", title: t("Kopieren"), onclick: () => navigator.clipboard?.writeText(inp.value).then(() => toast(t("Kopiert"), "info", 1000)) }, "⧉"));
      return h("div", { class: "vf" }, h("label", {}, t(f.l)), h("div", { class: "vf-in" }, inp, tools));
    }))));
  const collect = () => {
    const out = {};
    for (const { inp, f, sec } of Object.values(inputs)) {
      let v = inp.value;
      if (f.list) v = v.split("\n").map((x) => x.trim()).filter(Boolean);
      if (sec.key === "notizen_bereich") { out.notizen = v; continue; }
      (out[sec.key] = out[sec.key] || {})[f.k] = v;
    }
    return out;
  };
  return { el, collect };
}

function pwStrength(pw) {
  let s = 0;
  if (pw.length >= 10) s++; if (pw.length >= 14) s++; if (pw.length >= 20) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++; if (/\d/.test(pw)) s++; if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(4, Math.floor(s * 4 / 6));
}
function passwordPair(minLen) {
  const p1 = h("input", { type: "password", autocomplete: "new-password", placeholder: t("Datei-Passwort") });
  const p2 = h("input", { type: "password", autocomplete: "new-password", placeholder: t("Passwort wiederholen") });
  const bar = h("div", { class: "pw-bar" }, h("i")), lbl = h("span", { class: "muted", style: { fontSize: "12px" } });
  const upd = () => { const s = p1.value ? pwStrength(p1.value) : 0; bar.dataset.s = s; bar.firstChild.style.width = (p1.value ? (s + 1) * 20 : 0) + "%";
    lbl.textContent = p1.value ? [t("sehr schwach"), t("schwach"), t("mittel"), t("gut"), t("sehr gut")][s] + (p1.value.length < minLen ? ` – ${t("mindestens")} ${minLen} ${t("Zeichen")}` : "") : ""; };
  p1.addEventListener("input", upd);
  const el = h("div", { class: "vf-pw" }, h("div", { style: { display: "flex", gap: "6px" } }, p1, p2), h("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginTop: "4px" } }, bar, lbl));
  const value = () => {
    if (p1.value.length < minLen) throw new Error(t("Das Datei-Passwort muss mindestens ") + minLen + t(" Zeichen haben"));
    if (p1.value !== p2.value) throw new Error(t("Die beiden Passwörter stimmen nicht überein"));
    return p1.value;
  };
  return { el, value, p1, p2 };
}

async function pickVaultFile(start) {
  let cur = start || "~", chosen = null;
  const list = h("div", { class: "dirlist" });
  const pathIn = h("input", { type: "text", value: cur, spellcheck: "false" });
  return new Promise(async (resolve) => {
    async function load(p) {
      const r = await api("list_dir", { path: p, files: [".gpg", ".enc"] }).catch((e) => { toast(e.message, "err"); return null; }); if (!r) return;
      cur = r.path; pathIn.value = r.path;
      fill(list, h("div", { onclick: () => load(r.parent) }, "⬆  .."), r.dirs.map((d) => h("div", { onclick: () => load(r.path + "/" + d.name) }, "📁 ", d.name)),
        r.files.map((f) => h("div", { onclick: () => { chosen = r.path + "/" + f.name; ov.remove(); resolve(chosen); } }, "🔒 ", h("b", {}, f.name), h("span", { class: "muted" }, " ", fmtSize(f.size)))));
    }
    const ov = h("div", { class: "overlay" }, h("div", { class: "modal wide" }, h("h3", {}, t("Kontodaten-Datei auswählen")),
      h("div", { class: "mb" }, h("div", { class: "field" }, h("label", {}, t("Ordner")), pathIn), list, h("p", { class: "hint muted" }, t("🔒 = verschlüsselte Datei (.gpg / .enc) – anklicken zum Öffnen."))),
      h("div", { class: "mf" }, h("button", { class: "btn", onclick: () => { ov.remove(); resolve(null); } }, t("Abbrechen")))));
    pathIn.addEventListener("keydown", (e) => { if (e.key === "Enter") load(pathIn.value); });
    document.body.appendChild(ov); load(cur);
  });
}

// ------------------------------------------------------------------ Assistent-Schritt 7
async function stepVault(el) {
  fill(el, h("span", { class: "spin" }));
  const u = W.ghUser || S.gh.user || {};
  const [info, ident, ssh] = await Promise.all([api("vault_info", { username: u.login || W.username }), api("setup_identity").catch(() => ({})), api("setup_ssh_status").catch(() => ({}))]);
  const today = new Date().toISOString().slice(0, 10);
  const pre = W.vaultDraft || {
    konto: { benutzername: u.login || W.username, email: "", passwort: "", profil_url: (u.login || W.username) ? `https://github.com/${u.login || W.username}` : "", angelegt_am: today },
    zwei_faktor: { methode: W.done["2fa"] ? "Authenticator-App" : "", app: "", wiederherstellungscodes: [] },
    token: { rechte: "repo, workflow, read:org, admin:public_key", ablaufdatum: "", erstellt: W.done.token ? today : "" },
    git_identitaet: { name: ident.name || "", email: ident.email || "" },
    ssh: { schluessel_datei: ssh.exists ? ssh.path.replace(/\.pub$/, "") : "", oeffentlicher_schluessel: ssh.key || "", passphrase: "" },
    notizen: "",
  };
  const incTok = h("input", { type: "checkbox", checked: !!S.app?.has_token, disabled: !S.app?.has_token });
  const form = vaultForm(pre, { skipToken: true, tokenNote: h("div", { class: "vf" }, h("label", {}, t("Token")), h("label", { class: "muted", style: { display: "flex", gap: "6px", alignItems: "center", fontWeight: 400 } }, incTok,
    S.app?.has_token ? t("Aktuelles Token aus GitDuo verschlüsselt mitspeichern") : t("(noch kein Token verbunden – Schritt 4)"))) });
  const pathIn = h("input", { type: "text", value: info.last_path || info.default_path, spellcheck: "false" });
  const pw = passwordPair(info.min_password);
  const res = h("div", { class: "wiz-result" });
  const save = async () => {
    let password;
    try { password = pw.value(); } catch (e) { return fill(res, h("div", { class: "bad" }, "✖ ", e.message)); }
    const path = pathIn.value.trim();
    W.vaultDraft = null;
    if (await api("vault_exists", { path }) && !await confirmBox(t("Datei überschreiben?"), path + "\n\n" + t("Die vorhandene Datei wird ersetzt."), t("Überschreiben"), true)) return;
    fill(res, h("span", { class: "spin" }), " ", t("Verschlüssele …"));
    try {
      const r = await api("vault_save", { path, password, data: form.collect(), include_token: incTok.checked });
      W.done.vault = true; wizSave(); markStep(); pw.p1.value = pw.p2.value = "";
      fill(res, h("div", { class: "good" }, "✔ ", t("Verschlüsselt gespeichert: "), h("code", {}, r.path)), h("div", { class: "muted", style: { fontSize: "12px" } },
        r.backend === "gpg" ? [t("GnuPG, AES-256. Notfalls ohne GitDuo lesbar mit: "), h("code", {}, `gpg -d "${r.path}"`)] : [t("OpenSSL, AES-256. Notfalls lesbar mit: "), h("code", {}, `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in "${r.path}"`)]));
    } catch (e) { fill(res, h("div", { class: "bad" }, "✖ ", e.message)); }
  };
  fill(el,
    h("h4", {}, "🔒 ", t("Kontodaten verschlüsselt in einer Infodatei sichern")),
    P(t("Alle Zugangsdaten des neuen Kontos landen passwortgeschützt in einer verschlüsselten Datei (AES-256). Bekannte Angaben sind schon eingetragen – ergänze Passwort, E-Mail und Wiederherstellungscodes.")),
    !info.backend ? h("div", { class: "bad" }, "✖ ", t("Weder gpg noch openssl gefunden: sudo apt install gnupg")) : null,
    form.el,
    h("fieldset", { class: "vault-save" }, h("legend", {}, t("Datei & Passwort")),
      h("div", { class: "vf" }, h("label", {}, t("Speicherort")), h("div", { class: "vf-in" }, pathIn, h("button", { class: "btn sm", type: "button", onclick: async () => {
        const name = pathIn.value.split("/").pop(); const d = await pickDir(pathIn.value.replace(/\/[^/]*$/, ""), t("Ordner für die Infodatei")); if (d) pathIn.value = d.replace(/\/$/, "") + "/" + name; } }, t("Ordner …")))),
      h("div", { class: "vf" }, h("label", {}, t("Datei-Passwort")), pw.el),
      h("div", { class: "wiz-box warnbox" }, "⚠ ", t("Dieses Passwort ist der einzige Schlüssel zur Datei. Wird es vergessen, sind die Daten nicht wiederherstellbar. Nicht dasselbe Passwort wie für GitHub verwenden.")),
      h("div", { style: { display: "flex", gap: "8px" } }, h("button", { class: "btn primary", disabled: !info.backend, onclick: save }, "🔒 ", t("Verschlüsselt speichern")),
        h("button", { class: "btn", onclick: () => openVaultDialog() }, t("Vorhandene Datei öffnen …")))),
    res);
}

// ------------------------------------------------------------------ Infodatei öffnen / bearbeiten
async function openVaultDialog(path) {
  const info = await api("vault_info", { username: S.gh.user?.login || "" }).catch(() => ({}));
  const pathIn = h("input", { type: "text", value: path || info.last_path || info.default_path || "", spellcheck: "false" });
  const pass = h("input", { type: "password", autocomplete: "current-password", placeholder: t("Datei-Passwort") });
  const body = h("div", {},
    h("p", { class: "muted", style: { marginTop: 0 } }, t("Öffnet eine mit GitDuo verschlüsselte Kontodaten-Datei (.gpg / .enc).")),
    h("div", { class: "field" }, h("label", {}, t("Datei")), h("div", { style: { display: "flex", gap: "6px" } }, pathIn,
      h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickVaultFile(pathIn.value.replace(/\/[^/]*$/, "") || "~"); if (f) { pathIn.value = f; pass.focus(); } } }, t("Durchsuchen …")))),
    h("div", { class: "field" }, h("label", {}, t("Datei-Passwort")), pass));
  pass.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $(".overlay:last-child .btn.primary")?.click(); } });
  const res = await modal({ title: "🔒 " + t("Kontodaten-Datei öffnen"), wide: true, body,
    buttons: [{ label: t("Abbrechen"), value: null }, { label: t("Entschlüsseln"), primary: true, value: () => ({ path: pathIn.value.trim(), password: pass.value }) }] });
  if (!res) return;
  let r;
  try { r = await api("vault_open", res, { busy: t("Entschlüssele …") }); } catch (e) { toast(e.message, "err"); return openVaultDialog(res.path); }
  showVault(r, res.password);
}

function showVault(r, password) {
  const form = vaultForm(r.data);
  const ov = h("div", { class: "overlay" });
  const close = () => { ov.remove(); };
  const tok = r.data.token?.wert;
  ov.appendChild(h("div", { class: "modal wiz" }, h("h3", {}, "🔓 ", t("Kontodaten"), " – ", h("span", { class: "muted", style: { fontWeight: 400, fontSize: "13px" } }, r.path)),
    h("div", { class: "wiz-body", style: { borderTop: "1px solid var(--border)" } },
      h("div", { class: "muted", style: { fontSize: "12px", marginBottom: "8px" } }, t("Entschlüsselt mit "), r.backend === "gpg" ? "GnuPG (AES-256)" : "OpenSSL (AES-256)", " · ", t("zuletzt gespeichert: "), r.data._gespeichert || "–"),
      form.el),
    h("div", { class: "mf" },
      tok ? h("button", { class: "btn remote", style: { marginRight: "auto" }, onclick: async () => {
        try { const u = await api("gh_set_token", { token: tok }, { busy: true }); S.gh.user = u; S.app = await api("app_info"); renderAccount(); toast(t("Verbunden als ") + u.login); loadRepos(); }
        catch (e) { toast(e.message, "err"); } } }, "🔑 ", t("Mit diesem Token verbinden")) : h("span", { style: { marginRight: "auto" } }),
      h("button", { class: "btn", onclick: close }, t("Schließen")),
      h("button", { class: "btn", onclick: async () => {
        const pw = passwordPair(10);
        const ok = await modal({ title: t("Datei-Passwort ändern"), body: h("div", {}, h("p", { class: "muted" }, t("Die Datei wird mit dem neuen Passwort neu verschlüsselt.")), pw.el),
          buttons: [{ label: t("Abbrechen"), value: null }, { label: t("Ändern"), primary: true, value: () => { try { return pw.value(); } catch (e) { toast(e.message, "err"); return null; } } }] });
        if (!ok) return;
        try { await api("vault_save", { path: r.path, password: ok, data: form.collect() }); password = ok; toast(t("Neu verschlüsselt mit neuem Passwort")); } catch (e) { toast(e.message, "err"); }
      } }, t("Passwort ändern …")),
      h("button", { class: "btn primary", onclick: async () => {
        try { const x = await api("vault_save", { path: r.path, password, data: form.collect() }, { busy: true }); toast(t("Gespeichert: ") + x.path); close(); } catch (e) { toast(e.message, "err"); }
      } }, "🔒 ", t("Speichern & schließen")))));
  ov.addEventListener("mousedown", (e) => { if (e.target === ov) close(); });
  document.body.appendChild(ov);
}
