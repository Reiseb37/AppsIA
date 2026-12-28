"use strict";
{
const $ = s => document.querySelector(s), page = $("#page"), dlg = $("#d");
const h = v => String(v ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt() + ";");
const MOIS = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];
const COURT = ["Janv.","Févr.","Mars","Avril","Mai","Juin","Juil.","Août","Sept.","Oct.","Nov.","Déc."];
const UNITE = { j: ["jour","jours"], s: ["semaine","semaines"], m: ["mois","mois"], a: ["an","ans"] };
const OK = '<svg class="ic" style="width:20px;height:20px;stroke-width:3.4" viewBox="0 0 24 24"><path d="m5 12 5 5 9-11"/></svg>';
const FERME = '<button type="button" class="x" data-ferme aria-label="Fermer"><svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>';

/* ---------- Dates : toujours en jour local, au format AAAA-MM-JJ ---------- */
const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const jour = s => { const [a, m, j] = s.split("-").map(Number); return new Date(a, m - 1, j); };
const auj = () => iso(new Date());
const plusJ = (s, n) => { const d = jour(s); d.setDate(d.getDate() + n); return iso(d); };
const ecart = (a, b) => Math.round((jour(b) - jour(a)) / 864e5);
const max = (a, b) => a > b ? a : b;
function plus(s, n, u) {
  if (u === "j" || u === "s") return plusJ(s, n * (u === "s" ? 7 : 1));
  const d = jour(s), q = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n * (u === "a" ? 12 : 1));
  d.setDate(Math.min(q, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return iso(d);
}
const dit = s => jour(s).toLocaleDateString("fr-FR", { day: "numeric", month: "long", ...(s.slice(0, 4) !== auj().slice(0, 4) && { year: "numeric" }) });

/* ---------- Calendrier des tâches ---------- */
// t.r = {n,u} (tous les…) avec t.de/t.a (mois de saison) facultatifs, ou {mois:[…]} (chaque année, ces mois-là)
const dansSaison = (t, m) => !t.de || (t.de <= t.a ? m >= t.de && m <= t.a : m >= t.de || m <= t.a);
function calerSaison(t, s) {
  if (dansSaison(t, jour(s).getMonth() + 1)) return s;
  const a = +s.slice(0, 4), d = iso(new Date(a, t.de - 1, 1)); return d >= s ? d : iso(new Date(a + 1, t.de - 1, 1));
}
function moisApres(mois, s, inclus) {
  const a = +s.slice(0, 4);
  for (let k = 0; k < 3; k++) for (const m of [...mois].sort((x, y) => x - y)) {
    const d = iso(new Date(a + k, m - 1, 1)); if (inclus ? d.slice(0, 7) >= s.slice(0, 7) : d > s) return d;
  }
}
const suivante = (t, fait) => t.r.mois ? moisApres(t.r.mois, max(t.next || fait, fait), false) : calerSaison(t, plus(fait, t.r.n, t.r.u));
const fin = t => t.r.mois && t.next.endsWith("-01") ? iso(new Date(+t.next.slice(0, 4), +t.next.slice(5, 7), 0)) : t.next;
const enRetard = t => t.next && fin(t) < auj();
const rythme = t => t.r.mois ? "Chaque année, en " + t.r.mois.map(m => MOIS[m - 1]).join(" et ")
  : (t.r.n === 1 ? (t.r.u === "s" ? "Toutes les semaines" : t.r.u === "j" ? "Tous les jours" : "Tous les " + UNITE[t.r.u][1]) : (t.r.u === "s" ? "Toutes les " : "Tous les ") + t.r.n + " " + UNITE[t.r.u][1]) + (t.de ? ", de " + MOIS[t.de - 1] + " à " + MOIS[t.a - 1] : "");
function quand(t) {
  if (!t.next) return "Date à indiquer";
  if (enRetard(t)) { const n = ecart(fin(t), auj()); return "En retard de " + (n < 14 ? n + (n > 1 ? " jours" : " jour") : n < 60 ? Math.floor(n / 7) + " semaines" : Math.floor(n / 30) + " mois"); }
  const n = ecart(auj(), t.next);
  if (t.r.mois && t.next.endsWith("-01")) return n <= 0 ? "Ce mois-ci" : "En " + MOIS[+t.next.slice(5, 7) - 1] + (n > 330 ? " " + t.next.slice(0, 4) : "");
  return n === 0 ? "Aujourd'hui" : n === 1 ? "Demain" : n < 7 ? jour(t.next).toLocaleDateString("fr-FR", { weekday: "long" }).replace(/^./, c => c.toUpperCase()) : "Le " + dit(t.next);
}

/* ---------- Données : gardées sur le téléphone, puis envoyées au carnet partagé s'il est branché ---------- */
const lit = (k, d) => { try { return JSON.parse(localStorage.getItem("maison." + k)) ?? d; } catch { return d; } };
const garde = (k, v) => { try { v == null ? localStorage.removeItem("maison." + k) : localStorage.setItem("maison." + k, JSON.stringify(v)); } catch { avis("Ce téléphone refuse d'enregistrer les données."); } };
let E = lit("etat", { taches: {}, gens: [] }), lien = lit("lien", null), attente = lit("attente", []), moi = lit("moi", ""), vue = "faire", filtre = "", cherche = "", etatLien = "";
E.taches ||= {}; E.gens ||= [];
const base = () => lien.url + "/foyers/" + lien.code;
function poser(chemin, v) {
  const p = chemin.split("/").filter(Boolean); if (!p.length) { E = { ...(v || {}) }; E.taches ||= {}; E.gens ||= []; return; }
  let o = E; for (const k of p.slice(0, -1)) o = o[k] && typeof o[k] === "object" ? o[k] : (o[k] = {});
  const k = p.at(-1); v == null ? delete o[k] : o[k] = v; E.taches ||= {}; E.gens ||= [];
}
function ecrire(modifs) { // {chemin: valeur}
  for (const [c, v] of Object.entries(modifs)) poser(c, structuredClone(v));
  garde("etat", E); if (lien) { attente.push(modifs); garde("attente", attente); envoyer(); } dessiner();
}
let envoi = false;
async function envoyer() {
  if (envoi || !lien) return; envoi = true;
  try {
    while (attente.length && lien) {
      const r = await fetch(base() + ".json?print=silent", { method: "PATCH", body: JSON.stringify(attente[0]) });
      if (!r.ok) throw r.status; attente.shift(); garde("attente", attente);
    }
    if (etatLien !== "ok") statut("ok");
  } catch (e) { statut(e === 401 || e === 403 ? "refus" : "coupe"); }
  envoi = false;
}
let flux;
function ecouter() {
  flux?.close(); if (!lien) return; flux = new EventSource(base() + ".json");
  const recu = e => {
    const { path, data } = JSON.parse(e.data);
    if (e.type === "put") { if (path === "/" && !data) return; poser(path, data); }
    else for (const [k, v] of Object.entries(data)) poser(path + "/" + k, v);
    for (const m of attente) for (const [c, v] of Object.entries(m)) poser(c, structuredClone(v)); // ce qui n'est pas encore parti reste affiché
    garde("etat", E); statut("ok"); envoyer(); dessiner();
  };
  flux.addEventListener("put", recu); flux.addEventListener("patch", recu);
  flux.addEventListener("cancel", () => { flux.close(); statut("refus"); });
  flux.onerror = () => { statut("coupe"); if (flux.readyState === 2) setTimeout(ecouter, 20000); };
}
function statut(s) { if (s !== etatLien) { etatLien = s; const el = $("#statut"); if (el) el.textContent = phraseLien(); } }
const phraseLien = () => ({ ok: "Connecté : vous voyez la même liste.", coupe: "Pas de connexion pour l'instant. Tout partira dès que le réseau revient.", refus: "La base refuse l'accès. Vérifie que les règles sont bien collées et publiées." })[etatLien] || "Connexion en cours…";
addEventListener("online", envoyer);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { envoyer(); if (lien && flux?.readyState === 2) ecouter(); dessiner(); } });

/* ---------- Écrans ---------- */
const liste = () => Object.entries(E.taches).map(([id, t]) => ({ ...t, id })).filter(t => t.n && t.r);
const actives = () => liste().filter(t => t.on !== false);
const parDate = (a, b) => (a.next || "9") < (b.next || "9") ? -1 : (a.next || "9") > (b.next || "9") ? 1 : a.n.localeCompare(b.n, "fr");
const visible = t => plusJ(t.next, -(t.avance || 0));
const ligne = (t, sous) => `<li class="tache ${t.on === false ? "off" : ""}"><button class="coche" data-fait="${h(t.id)}" aria-label="Marquer comme fait : ${h(t.n)}"><i>${OK}</i></button><button class="ouvre" data-voir="${h(t.id)}"><b>${h(t.n)}</b><span class="${enRetard(t) ? "r" : ""}">${h(sous ?? quand(t))}</span>${t.qui ? `<span> · ${h(t.qui)}</span>` : ""}</button></li>`;
const ligneSimple = (t, sous) => `<li class="${t.on === false ? "off" : ""}"><button class="ouvre" style="width:100%" data-voir="${h(t.id)}"><b>${h(t.n)}</b><span>${h(sous)}</span></button></li>`;
const bloc = (titre, l, c = "") => l.length ? `<h2 class="${c}">${titre}</h2><ul>${l.map(t => ligne(t)).join("")}</ul>` : "";

function dessiner() {
  $("#jour").textContent = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }).replace(/^./, c => c.toUpperCase());
  const pret = Object.keys(E.taches).length > 0;
  $("#nav").hidden = $("#reglages").hidden = !pret;
  if (!pret) { if (!$("#depart")) depart(); return; }
  for (const b of document.querySelectorAll("nav [data-vue]")) b.dataset.vue === vue ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current");
  ({ faire, annee, toutes })[vue]();
  const n = actives().filter(t => t.next && visible(t) <= auj()).length;
  try { (n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch?.(() => {}); } catch {}
}
function faire() {
  const l = actives().filter(t => t.next && (!filtre || !t.qui || t.qui === filtre)).sort(parDate), a = auj();
  const ret = l.filter(enRetard), sem = l.filter(t => !enRetard(t) && visible(t) <= plusJ(a, 6)), mois = l.filter(t => !enRetard(t) && visible(t) > plusJ(a, 6) && visible(t) <= plusJ(a, 30));
  const dater = actives().filter(t => !t.next), n = ret.length + sem.length;
  $("#titre").textContent = n ? n + (n > 1 ? " choses" : " chose") + " à faire cette semaine" : "Tout est à jour";
  page.innerHTML = (E.gens.length > 1 ? `<div class="puces">${["", ...E.gens].map(g => `<button data-filtre="${h(g)}" aria-pressed="${g === filtre}">${h(g || "Tout le monde")}</button>`).join("")}</div>` : "")
    + bloc("En retard", ret, "r") + bloc("Cette semaine", sem)
    + (n ? "" : `<p class="vide">Rien d'urgent. Profite de ta semaine.</p>`)
    + (dater.length ? `<div class="info"><p><b>${dater.length > 1 ? dater.length + " tâches attendent" : "Une tâche attend"} une date.</b><br>Dis quand c'était fait la dernière fois, et le prochain rappel se cale tout seul.</p><button class="b p" data-dater>Indiquer les dates</button></div>` : "")
    + bloc("Dans le mois", mois);
}
function annee() {
  $("#titre").textContent = "L'année en un coup d'œil";
  const d0 = new Date(), l = actives().filter(t => t.next), an = auj().slice(0, 4);
  const frequent = t => t.r.n && (t.r.u === "j" || t.r.u === "s" || t.r.u === "m" && t.r.n < 2);
  let s = "";
  for (let k = 0; k < 12; k++) {
    const deb = iso(new Date(d0.getFullYear(), d0.getMonth() + k, 1)), cle = deb.slice(0, 7), ici = [];
    for (const t of l) { if (frequent(t)) continue; let n = t.next; for (let i = 0; i < 40 && n && n.slice(0, 7) < cle; i++) n = suivante({ ...t, next: n }, n); if (n && (n.slice(0, 7) === cle || k === 0 && t.next < deb)) ici.push(t); }
    s += `<h2>${MOIS[+cle.slice(5) - 1].replace(/^./, c => c.toUpperCase())}${k && cle.endsWith("-01") ? " " + cle.slice(0, 4) : ""}</h2>` + (ici.length ? `<ul>${ici.map(t => ligneSimple(t, t.cat + (t.qui ? " · " + t.qui : ""))).join("")}</ul>` : `<p class="g">Rien de particulier.</p>`);
  }
  const f = l.filter(frequent), total = liste().flatMap(t => Object.values(t.hist || {})).filter(x => x.d.startsWith(an)).reduce((a, x) => a + (+x.prix || 0), 0);
  page.innerHTML = `<div class="info"><p>En plus, <b>${f.length} tâches courantes</b> reviennent tous les mois ou plus souvent. Elles sont dans « À faire ».</p>${total ? `<p>Dépensé pour la maison en ${an} : <b>${total.toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</b></p>` : ""}</div>` + s;
}
const sansAccent = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function toutes() {
  $("#titre").textContent = "Mes tâches";
  if (!$("#cherche")) page.innerHTML = `<div style="display:grid;gap:12px;margin-top:18px"><button class="b p" data-neuf>Ajouter une tâche</button><input id="cherche" type="search" aria-label="Chercher une tâche" placeholder="Chercher : bois, voiture…" value="${h(cherche)}"></div><div id="res"></div>`;
  const l = liste().filter(t => sansAccent(t.n + " " + t.cat + " " + (t.qui || "")).includes(sansAccent(cherche))).sort((a, b) => a.cat.localeCompare(b.cat, "fr") || a.n.localeCompare(b.n, "fr"));
  let c = null; $("#res").innerHTML = l.map(t => (t.cat !== c ? (c === null ? "" : "</ul>") + `<h2>${h(c = t.cat)}</h2><ul>` : "") + ligneSimple(t, t.on === false ? "En pause" : rythme(t))).join("") + (l.length ? "</ul>" : `<p class="vide">Aucune tâche trouvée.</p>`);
}

/* ---------- Première ouverture ---------- */
function depart() {
  $("#titre").textContent = "Qu'y a-t-il chez toi ?";
  page.innerHTML = `<div id="depart"><p style="margin:20px 0 14px">Coche ce que tu as. Je prépare les tâches qui vont avec, et tu pourras tout changer ensuite.</p>
  <div class="choix">${EQUIPEMENTS.map(([k, n, on]) => `<button data-eq="${k}" aria-pressed="${!!on}"><i>${OK}</i>${h(n)}</button>`).join("")}</div>
  <h2 style="margin-bottom:12px">Qui s'en occupe ?</h2><div class="deux"><label>Ton prénom<input id="p1" autocomplete="given-name"></label><label>L'autre prénom<input id="p2" autocomplete="off"></label></div>
  <div class="colle"><button class="b p" id="creer"></button></div></div>`;
  compter();
}
const choisis = () => new Set(["", ...[...document.querySelectorAll('[data-eq][aria-pressed=true]')].map(b => b.dataset.eq)]);
const compter = () => { const c = choisis(); $("#creer").textContent = "Créer ma liste (" + CATALOGUE.filter(x => c.has(x[0])).length + " tâches)"; };
function creerListe() {
  const c = choisis(), a = auj(), taches = {}; let i = 0;
  // en fin de mois, une tâche prévue « ce mois-ci » attend sa prochaine saison
  const des = +a.slice(8) > 20 ? iso(new Date(+a.slice(0, 4), +a.slice(5, 7), 1)) : a;
  CATALOGUE.forEach(([eq, cat, n, ry, note, avance], rang) => {
    if (!c.has(eq)) return; const t = { n, cat, note, on: true }; if (avance) t.avance = avance;
    if (ry.startsWith("m:")) { t.r = { mois: ry.slice(2).split(",").map(Number) }; t.next = moisApres(t.r.mois, des, true); }
    else {
      const [, k, u, de, fi] = ry.match(/^(\d+)([jsma])(?:@(\d+)-(\d+))?$/); t.r = { n: +k, u }; if (de) { t.de = +de; t.a = +fi; }
      const jours = k * { j: 1, s: 7, m: 30, a: 365 }[u];
      if (jours < 365) t.next = calerSaison(t, plusJ(a, i++ * 5 % Math.min(jours, 84))); // étalées pour ne pas tout avoir le même jour
    }
    taches["t" + String(rang).padStart(3, "0")] = t;
  });
  const gens = [...new Set([$("#p1").value.trim(), $("#p2").value.trim()].filter(Boolean))]; moi = $("#p1").value.trim(); garde("moi", moi);
  vue = "faire"; ecrire({ taches, gens }); scrollTo(0, 0);
}

/* ---------- Fiches ---------- */
const ouvrir = html => { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; };
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener("close", () => { if (!dlg.open) dlg.innerHTML = ""; });
const sel = (id, o, v) => `<select id="${id}">${o.map(([k, n]) => `<option value="${h(k)}" ${String(k) === String(v ?? "") ? "selected" : ""}>${h(n)}</option>`).join("")}</select>`;
function voir(id) {
  const t = E.taches[id]; if (!t) return dlg.close(); const hist = Object.entries(t.hist || {}).sort((a, b) => a[1].d < b[1].d ? 1 : -1), tel = (t.tel || "").replace(/[^\d+]/g, "");
  ouvrir(`<div>${FERME}<h2>${h(t.n)}</h2>${t.note ? `<p>${h(t.note)}</p>` : ""}
  <dl><dt>Prochaine fois</dt><dd>${t.on === false ? "En pause" : h(quand(t))}</dd><dt>Rythme</dt><dd>${h(rythme(t))}</dd>${t.qui ? `<dt>Qui</dt><dd>${h(t.qui)}</dd>` : ""}${t.contact ? `<dt>Contact</dt><dd>${h(t.contact)}</dd>` : ""}</dl>
  ${tel ? `<a class="b" href="tel:${h(tel)}">Appeler le ${h(t.tel)}</a>` : ""}
  ${!t.next ? `<button class="b p" data-date1="${h(id)}">Indiquer la dernière fois</button>` : `<button class="b p" data-fait="${h(id)}">C'est fait</button><div class="deux"><button class="b" data-report="${h(id)}" data-n="7">Reporter à dans 1 semaine</button><button class="b" data-report="${h(id)}" data-n="30">Reporter à dans 1 mois</button></div>`}
  <button class="b" data-modif="${h(id)}">Modifier</button>
  <div><h3>Historique</h3>${hist.length ? `<ul>${hist.map(([k, x]) => `<li><button class="ouvre" style="width:100%" data-passage="${h(id)}" data-k="${h(k)}"><b>${h(dit(x.d))}</b><span>${h([x.par, x.prix && (+x.prix).toLocaleString("fr-FR", { style: "currency", currency: "EUR" }), x.note].filter(Boolean).join(" · ") || "Ajouter un prix ou une note")}</span></button></li>`).join("")}</ul>` : `<p class="g">Pas encore de passage noté.</p>`}</div></div>`);
}
function fait(id) {
  const t = E.taches[id]; if (!t) return; const avant = t.next ?? null, k = "h" + Date.now().toString(36), p = "taches/" + id;
  const next = suivante(t, auj()); if (dlg.open) dlg.close();
  ecrire({ [p + "/next"]: next, [p + "/on"]: true, [p + "/hist/" + k]: { d: auj(), ...(moi && { par: moi }) } });
  avis("Fait. Prochaine fois\u00a0: " + quand(E.taches[id]).replace(/^./, c => c.toLowerCase()), ["Annuler", () => ecrire({ [p + "/next"]: avant, [p + "/on"]: t.on !== false, [p + "/hist/" + k]: null })], ["Détails", () => passage(id, k)]);
}
function passage(id, k) {
  const x = E.taches[id]?.hist?.[k]; if (!x) return;
  ouvrir(`<form data-f="passage" data-id="${h(id)}" data-k="${h(k)}">${FERME}<h2>${h(E.taches[id].n)}</h2><label>Fait le<input type="date" id="fd" required max="${auj()}" value="${h(x.d)}"></label><label>Prix payé, en euros<input id="fp" inputmode="decimal" value="${h(x.prix)}" placeholder="Laisser vide si gratuit"></label><label>Note<textarea id="fn" placeholder="Entreprise, quantité, à prévoir…">${h(x.note)}</textarea></label><button class="b p">Enregistrer</button><button type="button" class="b d" data-oter="${h(id)}" data-k="${h(k)}">Effacer ce passage</button></form>`);
}
function dater(id, enchaine) {
  const t = E.taches[id]; if (!t) return dlg.close();
  ouvrir(`<form data-f="dater" data-id="${h(id)}" ${enchaine ? "data-suite" : ""}>${FERME}<h2>${h(t.n)}</h2><p>${h(rythme(t))}. C'était quand, la dernière fois ? Une date approximative suffit.</p><label>Dernière fois<input type="date" id="fd" max="${auj()}" required></label><button class="b p">Enregistrer</button><div class="deux"><button type="button" class="b" data-saitpas="${h(id)}">Je ne sais pas</button><button type="button" class="b" data-pause="${h(id)}">Pas concerné</button></div><p class="g">« Je ne sais pas » : je te le rappelle dans un mois, pour vérifier.</p></form>`);
}
const daterSuivante = () => { const t = actives().find(t => !t.next); t ? dater(t.id, true) : dlg.close(); };
let brouillon;
function modifier(id) {
  const t = id ? E.taches[id] : { n: "", cat: "Maison", r: { n: 1, u: "m" }, next: auj(), on: true }; if (!t) return;
  brouillon = { mois: new Set(t.r.mois || [new Date().getMonth() + 1]), id, vierge: !t.r.mois };
  const cats = [...new Set(["Maison", ...liste().map(x => x.cat)])].sort((a, b) => a.localeCompare(b, "fr")), M = [["", "Toute l'année"], ...MOIS.map((m, i) => [i + 1, m])];
  ouvrir(`<form data-f="modifier">${FERME}<h2>${id ? "Modifier" : "Nouvelle tâche"}</h2><label>Quoi<input id="fn" required maxlength="80" value="${h(t.n)}"></label>
  <label>Revient ${sel("ft", [["i", "Tous les… (jours, semaines, mois, ans)"], ["m", "Chaque année, à certains mois"]], t.r.mois ? "m" : "i")}</label>
  <div id="fi" class="deux" ${t.r.mois ? "hidden" : ""}><label>Tous les<input id="fk" type="number" min="1" max="99" value="${h(t.r.n || 1)}"></label><label>Unité${sel("fu", Object.entries(UNITE).map(([k, v]) => [k, v[1]]), t.r.u || "m")}</label><label>De${sel("fde", M, t.de)}</label><label>À${sel("fa", M, t.a)}</label></div>
  <div id="fm" class="mois" ${t.r.mois ? "" : "hidden"}>${COURT.map((m, i) => `<button type="button" data-m="${i + 1}" aria-pressed="${brouillon.mois.has(i + 1)}">${m}</button>`).join("")}</div>
  <label id="fxl" ${t.r.mois ? "hidden" : ""}>Prochaine fois<input type="date" id="fx" value="${h(t.next)}"></label>
  <label>Me prévenir${sel("fv", [[0, "Au moment venu"], [7, "1 semaine avant"], [14, "2 semaines avant"], [30, "1 mois avant"], [60, "2 mois avant"]], t.avance || 0)}</label>
  <label>Qui s'en occupe${sel("fq", [["", "Peu importe"], ...[...new Set([...E.gens, t.qui].filter(Boolean))].map(g => [g, g])], t.qui)}</label>
  <label>Rubrique<input id="fc" list="cats" required value="${h(t.cat)}"><datalist id="cats">${cats.map(c => `<option value="${h(c)}">`).join("")}</datalist></label>
  <label>Contact<input id="fco" value="${h(t.contact)}" placeholder="Nom de l'artisan ou du livreur"></label><label>Téléphone<input id="fte" type="tel" value="${h(t.tel)}"></label>
  <label>Conseil ou note<textarea id="fno">${h(t.note)}</textarea></label>
  ${id ? `<label class="inter" style="display:flex"><input type="checkbox" id="fon" ${t.on === false ? "" : "checked"}>Tâche active</label>` : ""}
  <button class="b p">Enregistrer</button>${id ? `<button type="button" class="b d" data-suppr="${h(id)}">Supprimer la tâche</button>` : ""}</form>`);
}
const REGLES = '{\n  "rules": {\n    "foyers": {\n      "$code": {\n        ".read": "$code.length > 20",\n        ".write": "$code.length > 20"\n      }\n    }\n  }\n}';
const lienPartage = () => location.href.split("#")[0] + "#foyer=" + encodeURIComponent(lien.url.replace("https://", "") + "|" + lien.code);
function reglages() {
  ouvrir(`<div>${FERME}<h2>Réglages</h2><form data-f="gens" style="padding:0"><label>Qui vit ici<small>Les prénoms, séparés par des virgules</small><input id="fg" value="${h(E.gens.join(", "))}"></label><label>Ce téléphone est à${sel("fmoi", [["", "Personne en particulier"], ...E.gens.map(g => [g, g])], moi)}</label><button class="b">Enregistrer les prénoms</button></form>
  <h3 style="font-size:22px">La même liste sur deux téléphones</h3>
  ${lien ? `<p id="statut">${h(phraseLien())}</p><p>Envoie ce lien à l'autre personne. Garde-le pour vous : il permet de voir et de modifier la liste.</p><code>${h(lienPartage())}</code><button class="b p" data-copie="lien">Copier le lien</button><button class="b d" data-debranche>Ne plus partager sur ce téléphone</button>`
  : `<p>Pour l'instant, la liste est seulement sur ce téléphone. Il faut une petite base en ligne, gratuite, à créer une seule fois avec ton compte Google.</p>
  <ol><li>Va sur <a href="https://console.firebase.google.com" target="_blank" rel="noopener" style="color:var(--action)">console.firebase.google.com</a> et crée un projet, par exemple « maison ».</li><li>Dans le menu, ouvre « Realtime Database », puis crée la base en Belgique, en mode verrouillé.</li><li>Onglet « Règles » : remplace tout par ce texte, puis publie.<code>${h(REGLES)}</code><button class="b" data-copie="regles" style="margin-top:8px">Copier les règles</button></li><li>Onglet « Données » : copie l'adresse de la base et colle-la ici.</li></ol>
  <form data-f="base" style="padding:0"><label>Adresse de la base<input id="fb" inputmode="url" autocapitalize="off" placeholder="https://…firebasedatabase.app" required></label><p id="ferr" class="r" style="color:var(--retard)" role="alert" hidden></p><button class="b p">Brancher le partage</button></form>`}
  <h3 style="font-size:22px">Sauvegarde</h3><div class="deux"><button class="b" data-sauve>Enregistrer un fichier</button><label class="b" style="cursor:pointer;display:block">Reprendre un fichier<input type="file" id="frep" accept=".json" style="position:absolute;opacity:0;width:1px;min-height:0;height:1px;padding:0"></label></div></div>`);
}
function confirmer(q, oui, f) { ouvrir(`<div>${FERME}<h2>${h(q)}</h2><button class="b p" id="oui">${h(oui)}</button><button class="b" data-ferme>Annuler</button></div>`); $("#oui").onclick = () => { dlg.close(); f(); }; }

let chrono;
function avis(m, ...b) {
  const a = $("#avis"); a.innerHTML = `<span>${h(m)}</span>` + b.map(x => `<button>${h(x[0])}</button>`).join(""); a.hidden = false; if (!b.length) a.style.paddingBlock = "14px"; else a.style.paddingBlock = "";
  a.querySelectorAll("button").forEach((el, i) => el.onclick = () => { a.hidden = true; b[i][1](); }); clearTimeout(chrono); chrono = setTimeout(() => a.hidden = true, b.length ? 8000 : 4000);
}
async function copier(t) { try { await navigator.clipboard.writeText(t); avis("Copié."); } catch { avis("Copie impossible ici : sélectionne le texte à la main."); } }

/* ---------- Gestes ---------- */
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset, T = id => "taches/" + id;
  if ("ferme" in d) dlg.close();
  else if (d.vue) { vue = d.vue; cherche = ""; page.innerHTML = ""; dessiner(); scrollTo(0, 0); }
  else if (d.fait) { if (b.classList.contains("coche")) { b.classList.add("ok"); setTimeout(() => fait(d.fait), 180); b.disabled = true; } else fait(d.fait); }
  else if (d.voir) voir(d.voir);
  else if (d.modif) modifier(d.modif);
  else if ("neuf" in d) modifier();
  else if ("dater" in d) daterSuivante();
  else if (d.date1) dater(d.date1);
  else if (d.saitpas) { const s = "suite" in b.form.dataset; ecrire({ [T(d.saitpas) + "/next"]: plusJ(auj(), 30) }); s ? daterSuivante() : dlg.close(); }
  else if (d.pause) { const s = "suite" in b.form.dataset; ecrire({ [T(d.pause) + "/on"]: false }); s ? daterSuivante() : dlg.close(); }
  else if (d.report) { const n = plusJ(auj(), +d.n); dlg.close(); ecrire({ [T(d.report) + "/next"]: n }); avis("Reporté au " + dit(n) + "."); }
  else if (d.passage) passage(d.passage, d.k);
  else if (d.oter) { ecrire({ [T(d.oter) + "/hist/" + d.k]: null }); voir(d.oter); }
  else if (d.suppr) confirmer("Supprimer « " + E.taches[d.suppr].n + " » et son historique ?", "Supprimer", () => ecrire({ [T(d.suppr)]: null }));
  else if ("filtre" in d) { filtre = d.filtre; dessiner(); }
  else if (d.eq) { b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"); compter(); }
  else if (d.m) { const m = +d.m, s = brouillon.mois; if (brouillon.vierge) { brouillon.vierge = false; s.clear(); dlg.querySelectorAll("[data-m]").forEach(x => x.setAttribute("aria-pressed", false)); } s.has(m) ? s.size > 1 && s.delete(m) : s.add(m); b.setAttribute("aria-pressed", s.has(m)); }
  else if (b.id === "creer") creerListe();
  else if (b.id === "reglages") reglages();
  else if (d.copie) copier(d.copie === "lien" ? lienPartage() : REGLES);
  else if ("debranche" in d) confirmer("Arrêter le partage sur ce téléphone ? Ta liste reste ici.", "Arrêter", () => { lien = null; attente = []; garde("lien", null); garde("attente", null); flux?.close(); });
  else if ("sauve" in d) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(E, null, 1)], { type: "application/json" })); a.download = "maison-" + auj() + ".json"; a.click(); }
});
document.addEventListener("input", e => { if (e.target.id === "cherche") { cherche = e.target.value; toutes(); } });
document.addEventListener("change", async e => {
  const c = e.target; if (c.id === "ft") { const m = c.value === "m"; $("#fm").hidden = !m; $("#fi").hidden = $("#fxl").hidden = m; }
  if (c.id === "frep" && c.files[0]) { try { const x = JSON.parse(await c.files[0].text()); if (!x.taches || typeof x.taches !== "object") throw 0; confirmer("Remplacer la liste actuelle par ce fichier ?", "Remplacer", () => ecrire({ taches: x.taches, gens: x.gens || [] })); } catch { avis("Ce fichier n'est pas une sauvegarde de Maison à jour."); } }
});
document.addEventListener("submit", async e => {
  e.preventDefault(); const f = e.target, v = id => $("#" + id).value.trim(), id = f.dataset.id;
  if (f.dataset.f === "modifier") {
    const vieux = brouillon.id ? E.taches[brouillon.id] : {}, t = { n: v("fn"), cat: v("fc"), on: $("#fon")?.checked ?? true };
    for (const [k, c] of [["note", "fno"], ["qui", "fq"], ["contact", "fco"], ["tel", "fte"]]) if (v(c)) t[k] = v(c);
    if (+v("fv")) t.avance = +v("fv"); if (vieux.hist) t.hist = vieux.hist;
    if (v("ft") === "m") { t.r = { mois: [...brouillon.mois].sort((a, b) => a - b) }; t.next = String(vieux.r?.mois) === String(t.r.mois) && vieux.next || moisApres(t.r.mois, auj(), true); }
    else { t.r = { n: Math.max(1, Math.min(99, Math.round(+v("fk")) || 1)), u: v("fu") }; if (v("fde") && v("fa")) { t.de = +v("fde"); t.a = +v("fa"); } if (v("fx")) t.next = calerSaison(t, v("fx")); }
    dlg.close(); ecrire({ ["taches/" + (brouillon.id || "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6))]: t }); avis("Enregistré.");
  }
  if (f.dataset.f === "passage") {
    const t = E.taches[id], k = f.dataset.k, prix = parseFloat(v("fp").replace(/\s/g, "").replace(",", ".")), x = { ...t.hist[k], d: v("fd"), prix: prix > 0 ? prix : null, note: v("fn") || null };
    for (const c in x) x[c] == null && delete x[c];
    const m = { ["taches/" + id + "/hist/" + k]: x }, dernier = Object.entries(t.hist).every(([q, y]) => q === k || y.d <= x.d);
    if (dernier && x.d !== t.hist[k].d && !t.r.mois) m["taches/" + id + "/next"] = suivante(t, x.d); ecrire(m); voir(id);
  }
  if (f.dataset.f === "dater") { const d = v("fd"), s = "suite" in f.dataset, t = E.taches[id]; ecrire({ ["taches/" + id + "/next"]: suivante(t, d), ["taches/" + id + "/hist/h" + Date.now().toString(36)]: { d } }); s ? daterSuivante() : voir(id); }
  if (f.dataset.f === "gens") { moi = v("fmoi"); const g = [...new Set(v("fg").split(",").map(x => x.trim()).filter(Boolean))]; if (!g.includes(moi)) moi = ""; garde("moi", moi); if (!g.includes(filtre)) filtre = ""; ecrire({ gens: g }); reglages(); avis("Enregistré."); }
  if (f.dataset.f === "base") {
    const err = m => { $("#ferr").textContent = m; $("#ferr").hidden = false; }; let u; try { u = new URL(v("fb")); } catch { return err("Colle l'adresse complète, qui commence par https://"); }
    if (!hoteOk(u)) return err("Ce n'est pas une adresse Firebase. Elle finit par firebasedatabase.app ou firebaseio.com.");
    const l = { url: u.origin, code: [...crypto.getRandomValues(new Uint8Array(28))].map(x => "abcdefghijkmnpqrstuvwxyz23456789"[x % 32]).join("") };
    try { const r = await fetch(l.url + "/foyers/" + l.code + ".json?print=silent", { method: "PUT", body: JSON.stringify(E) }); if (!r.ok) return err(r.status === 401 ? "La base refuse : colle les règles de l'étape 3, puis publie-les." : "La base ne répond pas à cette adresse (erreur " + r.status + ")."); } catch { return err("Impossible de joindre la base. Vérifie l'adresse et ta connexion."); }
    lien = l; attente = []; garde("lien", lien); garde("attente", attente); ecouter(); reglages();
  }
});
const hoteOk = u => u.protocol === "https:" && /\.(firebasedatabase\.app|firebaseio\.com)$/.test(u.hostname) || u.hostname === "localhost" && location.hostname === "localhost";

/* ---------- Arrivée par le lien de partage ---------- */
function rejoindre() {
  if (!location.hash.startsWith("#foyer=")) return;
  let u, code; try { const [a, c] = decodeURIComponent(location.hash.slice(7)).split("|"); u = new URL(a.includes("://") ? a : "https://" + a); code = c; } catch {}
  history.replaceState(null, "", location.pathname + location.search);
  if (!u || !hoteOk(u) || !/^[a-z2-9]{28}$/.test(code || "")) return avis("Ce lien de partage est incomplet. Demande qu'on te le renvoie.");
  if (lien?.code === code) return;
  const go = async () => {
    try { const r = await fetch(u.origin + "/foyers/" + code + ".json"), x = r.ok && await r.json(); if (!x?.taches) throw 0;
      lien = { url: u.origin, code }; attente = []; garde("lien", lien); garde("attente", attente); poser("", x); garde("etat", E); page.innerHTML = ""; dessiner(); ecouter();
      if (E.gens.length) { ouvrir(`<div><h2>Qui es-tu ?</h2>${E.gens.map(g => `<button class="b" data-ferme data-moi="${h(g)}">${h(g)}</button>`).join("")}</div>`); dlg.querySelectorAll("[data-moi]").forEach(b => b.onclick = () => { moi = b.dataset.moi; garde("moi", moi); }); }
    } catch { avis("Impossible d'ouvrir la liste partagée. Vérifie ta connexion et rouvre le lien."); }
  };
  Object.keys(E.taches).length ? confirmer("Remplacer la liste de ce téléphone par la liste partagée ?", "Oui, rejoindre la liste", go) : go();
}
dessiner(); rejoindre(); addEventListener("hashchange", rejoindre); if (lien) { ecouter(); envoyer(); }
let dernierJour = auj(); setInterval(() => { if (auj() !== dernierJour) { dernierJour = auj(); dessiner(); } }, 60000);
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
}
