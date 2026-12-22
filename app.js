'use strict';

/* ==========================================================================
   Ciel de classe : suivi des conséquences et des étoiles, par classe et par heure.
   Un seul fichier de logique, sans bibliothèque. Les données passent par deux
   « adaptateurs » interchangeables : Local (navigateur) et Cloud (Firebase).
   ========================================================================== */

/* ---------- Constantes ---------- */

const PAR_COMETE = 5;                       // 5 étoiles = 1 comète (affichage)
const CRENEAUX = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8'];
const COULEURS_PALIERS = ['#e9a62a', '#ee8434', '#df5a3a', '#b8324f', '#7d2a6b', '#51338a'];
const MAX_PALIERS = 6;
const MAX_HISTORIQUE = 200;                 // lignes d'historique gardées par élève
const COMETE = '💫';
const ETOILE = '⭐';

const PALIERS_DEFAUT = [
  { id: 'p1', libelle: "Perte de l'étoile", perdEtoile: true },
  { id: 'p2', libelle: 'Mise à l\u2019écart des apprentissages', perdEtoile: false },
  { id: 'p3', libelle: 'Observation', perdEtoile: false },
  { id: 'p4', libelle: 'Exclusion de cours', perdEtoile: false }
];

/* ---------- Outils ---------- */

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function aujourdhui() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function dateFr(iso) {
  const [a, m, j] = iso.split('-');
  return j + '/' + m + '/' + a;
}

const collateur = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
const trierEleves = (liste) => liste.sort((a, b) => collateur.compare(a.prenom, b.prenom));

/* ---------- État ---------- */

function metaParDefaut() {
  return { id: 'reglages', paliers: JSON.parse(JSON.stringify(PALIERS_DEFAUT)) };
}

const DB = { meta: metaParDefaut(), classes: {}, seances: {} };

const ui = Object.assign(
  { vue: 'cours', classeId: null, creneau: 'H1' },
  (() => { try { return JSON.parse(localStorage.getItem('gdc-ui') || '{}'); } catch (e) { return {}; } })()
);
ui.date = aujourdhui();
ui.histoOuvert = {};
ui.mode = 'local';          // 'local' ou 'cloud'
ui.utilisateur = null;       // courriel affiché quand on est connecté
ui.attenteConnexion = false;

function memoriserUi() {
  localStorage.setItem('gdc-ui', JSON.stringify({ vue: ui.vue, classeId: ui.classeId, creneau: ui.creneau }));
}

/* ---------- Adaptateur Local ---------- */

const Local = {
  nom: 'local',
  lire() {
    try { return JSON.parse(localStorage.getItem('gdc-v1') || '{}'); } catch (e) { return {}; }
  },
  possedeDonnees() {
    const d = this.lire();
    return Boolean(Object.keys(d.classes || {}).length);
  },
  start(onChange) {
    const d = this.lire();
    if (d.meta) onChange('meta', 'reglages', d.meta);
    Object.values(d.classes || {}).forEach((c) => onChange('classes', c.id, c));
    Object.values(d.seances || {}).forEach((s) => onChange('seances', s.id, s));
    return Promise.resolve();
  },
  persister() {
    localStorage.setItem('gdc-v1', JSON.stringify({ meta: DB.meta, classes: DB.classes, seances: DB.seances }));
  },
  save() { this.persister(); },
  remove() { this.persister(); },
  stop() {}
};

/* ---------- Adaptateur Cloud (Firebase) ---------- */

const VERSION_FIREBASE = '10.12.2';

const Cloud = {
  nom: 'cloud',
  uid: null,
  desabonner: [],

  chargerScript(src) {
    return new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = () => ko(new Error('Chargement impossible : ' + src));
      document.head.appendChild(s);
    });
  },

  async init(config) {
    const base = 'https://www.gstatic.com/firebasejs/' + VERSION_FIREBASE + '/';
    await this.chargerScript(base + 'firebase-app-compat.js');
    await Promise.all([
      this.chargerScript(base + 'firebase-auth-compat.js'),
      this.chargerScript(base + 'firebase-firestore-compat.js')
    ]);
    firebase.initializeApp(config);
    this.auth = firebase.auth();
    this.db = firebase.firestore();
    try { await this.db.enablePersistence({ synchronizeTabs: true }); } catch (e) { /* hors connexion non garanti */ }
  },

  surConnexion(rappel) { this.auth.onAuthStateChanged(rappel); },
  connecter() { return this.auth.signInWithPopup(new firebase.auth.GoogleAuthProvider()); },
  deconnecter() { return this.auth.signOut(); },

  col(nom) { return this.db.collection('users').doc(this.uid).collection(nom); },

  start(uidUtilisateur, onChange, quandPret) {
    this.uid = uidUtilisateur;
    const noms = ['meta', 'classes', 'seances'];
    let premiers = 0;
    let recus = 0;
    noms.forEach((nom) => {
      let premier = true;
      const arreter = this.col(nom).onSnapshot((snap) => {
        snap.docChanges().forEach((ch) => {
          recus++;
          onChange(nom, ch.doc.id, ch.type === 'removed' ? null : ch.doc.data(), snap.metadata.hasPendingWrites);
        });
        if (premier) {
          premier = false;
          premiers++;
          if (premiers === noms.length && quandPret) quandPret(recus);
        }
      }, (erreur) => toast('Synchronisation interrompue : ' + erreur.message));
      this.desabonner.push(arreter);
    });
  },

  save(nom, id, objet) {
    return this.col(nom).doc(id).set(JSON.parse(JSON.stringify(objet)))
      .catch((e) => toast("Échec de l'enregistrement en ligne : " + e.message));
  },
  remove(nom, id) {
    return this.col(nom).doc(id).delete()
      .catch((e) => toast('Échec de la suppression en ligne : ' + e.message));
  },
  stop() { this.desabonner.forEach((f) => f()); this.desabonner = []; }
};

let adaptateur = Local;

/* ---------- Accès aux données ---------- */

function appliquerChangement(collection, id, objet) {
  if (collection === 'meta') {
    DB.meta = objet || metaParDefaut();
  } else if (objet) {
    DB[collection][id] = objet;
  } else {
    delete DB[collection][id];
  }
}

function enregistrer(collection, id) {
  const objet = collection === 'meta' ? DB.meta : DB[collection][id];
  adaptateur.save(collection, id, objet);
}

function supprimer(collection, id) {
  delete DB[collection][id];
  adaptateur.remove(collection, id);
}

const paliers = () => DB.meta.paliers;
const listeClasses = () => Object.values(DB.classes).sort((a, b) => a.ordre - b.ordre);

function classeCourante() {
  const liste = listeClasses();
  if (!liste.length) return null;
  const c = DB.classes[ui.classeId] || liste[0];
  ui.classeId = c.id;
  return c;
}

/** Le niveau 0 = rien de coché. Le niveau k = les k premières cases cochées. */
function perdEtoile(niveau) {
  return paliers().slice(0, niveau).some((p) => p.perdEtoile);
}

function niveauDe(seance, eleveId) {
  return Math.min(seance.niveaux[eleveId] || 0, paliers().length);
}

function seanceCourante(classe) {
  const id = classe.id + '_' + ui.date + '_' + ui.creneau;
  return DB.seances[id] || {
    id, classeId: classe.id, date: ui.date, creneau: ui.creneau,
    absents: [], niveaux: {}, cloture: false
  };
}

function modifierSeance(classe, fn) {
  const s = seanceCourante(classe);
  fn(s);
  DB.seances[s.id] = s;
  enregistrer('seances', s.id);
  rendre();
}

/* ---------- Étoiles : solde et historique ---------- */

function ajusterSolde(classe, eleve, delta, texte, seanceId) {
  eleve.solde = (eleve.solde || 0) + delta;
  eleve.hist = eleve.hist || [];
  eleve.hist.unshift({ id: uid(), t: Date.now(), delta, texte, seanceId: seanceId || null });
  eleve.hist = eleve.hist.slice(0, MAX_HISTORIQUE);
}

function affichageSolde(solde) {
  if (solde <= 0) return '<span class="aucune">aucune étoile</span>';
  const cometes = Math.floor(solde / PAR_COMETE);
  const etoiles = solde % PAR_COMETE;
  const partieCometes = cometes > 6
    ? '<span class="gros">' + COMETE + '</span> <span class="fois">× ' + cometes + '</span>'
    : COMETE.repeat(cometes);
  return '<span class="pile">' + partieCometes + ETOILE.repeat(etoiles) + '</span>';
}

function resumeSolde(solde) {
  const c = Math.floor(solde / PAR_COMETE);
  const e = solde % PAR_COMETE;
  const morceaux = [];
  if (c) morceaux.push(c + (c > 1 ? ' comètes' : ' comète'));
  if (e) morceaux.push(e + (e > 1 ? ' étoiles' : ' étoile'));
  return morceaux.join(' et ') || '0 étoile';
}

function modifierEleve(classeId, eleveId, fn) {
  const classe = DB.classes[classeId];
  const eleve = classe && classe.eleves.find((e) => e.id === eleveId);
  if (!eleve) return;
  fn(classe, eleve);
  enregistrer('classes', classe.id);
  rendre();
}

/* ---------- Rendu ---------- */

const racine = document.getElementById('app');
const barre = document.getElementById('haut');

function rendre() {
  document.body.classList.toggle('nuit', ui.vue === 'etoiles' && !ui.attenteConnexion);
  barre.innerHTML = rendreBarre();
  if (ui.attenteConnexion) { racine.innerHTML = vueConnexion(); return; }
  const vues = { cours: vueCours, etoiles: vueEtoiles, classes: vueClasses, reglages: vueReglages };
  racine.innerHTML = (vues[ui.vue] || vueCours)();
}

function rendreBarre() {
  const onglets = [
    ['cours', 'Cours'], ['etoiles', 'Étoiles'], ['classes', 'Classes'], ['reglages', 'Réglages']
  ];
  const etat = ui.mode === 'cloud'
    ? '<span class="pastille en-ligne" title="Données synchronisées">● ' + esc(ui.utilisateur || 'en ligne') + '</span>'
    : '<span class="pastille" title="Données conservées dans ce navigateur">● local</span>';
  return '<div class="marque">✨ Ciel de classe</div><nav>' +
    onglets.map(([id, nom]) =>
      '<button class="onglet' + (ui.vue === id ? ' actif' : '') + '" data-action="vue" data-vue="' + id + '">' + nom + '</button>'
    ).join('') + '</nav>' + etat;
}

function puces(classes, actif) {
  return '<div class="puces" role="tablist">' + classes.map((c) =>
    '<button class="puce' + (c.id === actif ? ' actif' : '') + '" data-action="classe" data-id="' + c.id + '">' + esc(c.nom) + '</button>'
  ).join('') + '</div>';
}

function aucuneClasse() {
  return '<section class="vide"><h2>Aucune classe pour l\u2019instant</h2>' +
    '<p>Commence par créer une classe et y coller ta liste de prénoms.</p>' +
    '<button class="primaire" data-action="vue" data-vue="classes">Créer une classe</button></section>';
}

/* --- Vue Cours --- */

function vueCours() {
  const classe = classeCourante();
  if (!classe) return aucuneClasse();
  const seance = seanceCourante(classe);
  const liste = paliers();
  const eleves = trierEleves(classe.eleves.slice());

  const entete = '<th class="col-etoile"></th><th class="col-nom">Prénom</th>' + liste.map((p, i) =>
    '<th class="col-palier" style="--c:' + COULEURS_PALIERS[i % COULEURS_PALIERS.length] + '"><span>' + (i + 1) + '</span>' +
    esc(p.libelle) + (p.perdEtoile ? ' <small>' + ETOILE + '</small>' : '') + '</th>'
  ).join('') + '<th class="col-absent">Présence</th>';

  let aCrediter = 0;
  const lignes = eleves.map((e) => {
    const absent = seance.absents.includes(e.id);
    const niveau = niveauDe(seance, e.id);
    const garde = !absent && !perdEtoile(niveau);
    if (garde) aCrediter++;
    const cases = liste.map((p, i) =>
      '<td><input type="checkbox" class="case" style="--c:' + COULEURS_PALIERS[i % COULEURS_PALIERS.length] + '" ' +
      'data-change="palier" data-eleve="' + e.id + '" data-k="' + (i + 1) + '" ' +
      (niveau > i ? 'checked ' : '') + (absent || seance.cloture ? 'disabled ' : '') +
      'aria-label="' + esc(e.prenom + ' : ' + p.libelle) + '"></td>').join('');
    const etoile = absent ? '' : '<span class="etoile' + (garde ? '' : ' perdue') + '" title="' +
      (garde ? 'Étoile conservée' : 'Étoile perdue') + '">' + ETOILE + '</span>';
    return '<tr class="' + (absent ? 'absent' : '') + '"><td class="col-etoile">' + etoile + '</td>' +
      '<td class="col-nom">' + esc(e.prenom) + '</td>' + cases +
      '<td class="col-absent"><button class="discret" data-action="absent" data-eleve="' + e.id + '"' +
      (seance.cloture ? ' disabled' : '') + '>' + (absent ? 'Absent·e, rétablir' : 'Absent·e') + '</button></td></tr>';
  }).join('');

  const creneaux = CRENEAUX.map((c) =>
    '<option value="' + c + '"' + (c === ui.creneau ? ' selected' : '') + '>' + c + '</option>').join('');

  const pied = seance.cloture
    ? '<div class="cloture fait">✓ Heure clôturée : les étoiles conservées ont été ajoutées aux soldes. ' +
      '<button class="discret" data-action="rouvrir">Annuler la clôture</button></div>'
    : '<div class="cloture"><span>' + aCrediter + (aCrediter > 1 ? ' étoiles' : ' étoile') +
      ' à ajouter aux soldes en fin d\u2019heure.</span>' +
      '<button class="primaire" data-action="cloturer">Clôturer l\u2019heure</button></div>';

  return '<section class="cours">' +
    '<div class="outils">' + puces(listeClasses(), classe.id) +
    '<label>Date <input type="date" value="' + ui.date + '" data-change="date"></label>' +
    '<label>Heure <select data-change="creneau">' + creneaux + '</select></label></div>' +
    (eleves.length
      ? '<div class="tableau"><table><thead><tr>' + entete + '</tr></thead><tbody>' + lignes + '</tbody></table></div>' + pied
      : '<p class="vide-liste">Cette classe n\u2019a pas encore d\u2019élèves. Ajoute-les dans l\u2019onglet Classes.</p>') +
    '</section>';
}

/* --- Vue Étoiles --- */

function vueEtoiles() {
  const classe = classeCourante();
  if (!classe) return aucuneClasse();
  const eleves = trierEleves(classe.eleves.slice());
  const fiches = eleves.map((e) => {
    const solde = e.solde || 0;
    const ouvert = ui.histoOuvert[e.id];
    const histo = ouvert ? '<ul class="histo">' + ((e.hist || []).length
      ? e.hist.map((h) =>
        '<li><span class="h-date">' + new Date(h.t).toLocaleDateString('fr-FR') + '</span> ' +
        '<span class="h-texte">' + esc(h.texte) + '</span> ' +
        '<b class="' + (h.delta > 0 ? 'plus' : 'moins') + '">' + (h.delta > 0 ? '+' : '') + h.delta + '</b> ' +
        '<button class="croix" title="Annuler cette ligne" data-action="annuler-ligne" data-eleve="' + e.id + '" data-ligne="' + h.id + '">✕</button></li>').join('')
      : '<li class="rien">Aucun mouvement.</li>') + '</ul>' : '';
    return '<article class="fiche"><h3>' + esc(e.prenom) + '</h3>' +
      '<div class="solde">' + affichageSolde(solde) + '</div>' +
      '<div class="detail">' + esc(resumeSolde(solde)) + '</div>' +
      '<div class="actions">' +
      '<button data-action="ajout" data-eleve="' + e.id + '" title="Ajouter une étoile">+ ' + ETOILE + '</button>' +
      '<button data-action="retrait" data-eleve="' + e.id + '" title="Retirer une étoile (correction d\u2019erreur)"' + (solde < 1 ? ' disabled' : '') + '>− ' + ETOILE + '</button>' +
      '<button class="recompense" data-action="depense-etoile" data-eleve="' + e.id + '" title="Dépenser une étoile"' + (solde < 1 ? ' disabled' : '') + '>Dépenser ' + ETOILE + '</button>' +
      '<button class="recompense" data-action="depense-comete" data-eleve="' + e.id + '" title="Dépenser une comète (' + PAR_COMETE + ' étoiles)"' + (solde < PAR_COMETE ? ' disabled' : '') + '>Dépenser ' + COMETE + '</button>' +
      '</div><button class="lien" data-action="histo" data-eleve="' + e.id + '">' + (ouvert ? 'Masquer l\u2019historique' : 'Historique') + '</button>' + histo + '</article>';
  }).join('');
  return '<section class="etoiles"><div class="outils">' + puces(listeClasses(), classe.id) + '</div>' +
    '<p class="aide">' + PAR_COMETE + ' ' + ETOILE + ' = 1 ' + COMETE + ' (la conversion est automatique). ' +
    'Le bouton « − ' + ETOILE + ' » corrige une erreur ; « Dépenser » enregistre une récompense obtenue.</p>' +
    (eleves.length ? '<div class="grille">' + fiches + '</div>' : '<p class="vide-liste">Aucun élève dans cette classe.</p>') +
    '</section>';
}

/* --- Vue Classes --- */

function vueClasses() {
  const liste = listeClasses();
  const classe = classeCourante();
  let edition = '';
  if (classe) {
    const eleves = trierEleves(classe.eleves.slice());
    edition = '<div class="carte"><h2>Classe « ' + esc(classe.nom) + ' »</h2>' +
      '<div class="ligne"><label>Nom de la classe <input type="text" value="' + esc(classe.nom) + '" data-change="renommer-classe"></label>' +
      '<button class="danger" data-action="supprimer-classe">Supprimer cette classe</button></div>' +
      '<label class="bloc">Ajouter des prénoms <small>(un par ligne, ou séparés par des virgules ; le tri alphabétique est automatique ; ' +
      'pour deux élèves du même prénom, ajoute une initiale : « Lucas M. »)</small>' +
      '<textarea id="saisie-eleves" rows="5" placeholder="Camille&#10;Élodie&#10;Lucas M."></textarea></label>' +
      '<button class="primaire" data-action="ajouter-eleves">Ajouter à la classe</button>' +
      '<h3>' + eleves.length + (eleves.length > 1 ? ' élèves' : ' élève') + '</h3>' +
      (eleves.length ? '<ul class="liste-eleves">' + eleves.map((e) =>
        '<li><span>' + esc(e.prenom) + '</span>' +
        '<button class="croix" title="Renommer" data-action="renommer-eleve" data-eleve="' + e.id + '">✎</button>' +
        '<button class="croix" title="Retirer de la classe" data-action="retirer-eleve" data-eleve="' + e.id + '">✕</button></li>').join('') + '</ul>' : '') +
      '</div>';
  }
  return '<section class="classes"><div class="carte"><h2>Mes classes</h2>' +
    (liste.length ? puces(liste, classe && classe.id) : '<p>Aucune classe pour l\u2019instant.</p>') +
    '<div class="ligne"><input type="text" id="nouvelle-classe" placeholder="Nom de la nouvelle classe (ex. 5e B)">' +
    '<button class="primaire" data-action="creer-classe">Créer la classe</button></div></div>' + edition + '</section>';
}

/* --- Vue Réglages --- */

function vueReglages() {
  const liste = paliers();
  const lignes = liste.map((p, i) =>
    '<li class="palier" style="--c:' + COULEURS_PALIERS[i % COULEURS_PALIERS.length] + '">' +
    '<span class="num">' + (i + 1) + '</span>' +
    '<input type="text" value="' + esc(p.libelle) + '" data-change="palier-libelle" data-i="' + i + '" aria-label="Libellé du palier ' + (i + 1) + '">' +
    '<label class="coche"><input type="checkbox" data-change="palier-etoile" data-i="' + i + '"' + (p.perdEtoile ? ' checked' : '') + '> fait perdre l\u2019étoile</label>' +
    '<button class="croix" data-action="palier-monter" data-i="' + i + '" title="Monter"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
    '<button class="croix" data-action="palier-descendre" data-i="' + i + '" title="Descendre"' + (i === liste.length - 1 ? ' disabled' : '') + '>↓</button>' +
    '<button class="croix" data-action="palier-supprimer" data-i="' + i + '" title="Supprimer"' + (liste.length <= 1 ? ' disabled' : '') + '>✕</button></li>'
  ).join('');

  let synchro;
  if (ui.mode === 'cloud') {
    synchro = '<p>Connectée en ligne avec <b>' + esc(ui.utilisateur || '') + '</b>. Tes données sont synchronisées.</p>' +
      '<button class="discret" data-action="deconnecter">Se déconnecter</button>';
  } else if (window.FIREBASE_CONFIG) {
    synchro = '<p>Mode local. La synchronisation en ligne est disponible.</p>' +
      '<button class="primaire" data-action="passer-en-ligne">Se connecter avec Google</button>';
  } else {
    synchro = '<p>Mode local : tes données restent dans ce navigateur. Pour les retrouver sur tous tes appareils, ' +
      'la synchronisation en ligne doit être activée (voir le fichier lisez-moi.md).</p>';
  }

  return '<section class="reglages">' +
    '<div class="carte"><h2>Cases de conséquences</h2>' +
    '<p class="aide">Les cases se cochent dans l\u2019ordre, de la première à la dernière. Tu peux renommer, réordonner, ajouter ou supprimer un palier. ' +
    'La case marquée « fait perdre l\u2019étoile » retire l\u2019étoile de l\u2019heure à l\u2019élève dès qu\u2019elle est cochée.</p>' +
    '<ol class="paliers">' + lignes + '</ol>' +
    '<button class="discret" data-action="palier-ajouter"' + (liste.length >= MAX_PALIERS ? ' disabled' : '') + '>+ Ajouter un palier</button></div>' +
    '<div class="carte"><h2>Synchronisation</h2>' + synchro + '</div>' +
    '<div class="carte"><h2>Sauvegarde par fichier</h2>' +
    '<p>Un fichier contenant toutes tes classes, étoiles et heures. Utile comme filet de sécurité.</p>' +
    '<div class="ligne"><button class="discret" data-action="exporter">Télécharger la sauvegarde</button>' +
    '<label class="fichier">Restaurer une sauvegarde <input type="file" accept=".json,application/json" data-change="importer"></label></div></div>' +
    '</section>';
}

function vueConnexion() {
  return '<section class="vide connexion"><h2>✨ Ciel de classe</h2>' +
    '<p>Connecte-toi avec ton compte Google pour retrouver tes classes sur cet ordinateur.</p>' +
    '<button class="primaire" data-action="connecter">Se connecter avec Google</button>' +
    '<button class="lien" data-action="continuer-local">Continuer sans connexion (données locales)</button></section>';
}

/* ---------- Messages ---------- */

let minuteurToast;
function toast(texte) {
  const el = document.getElementById('toast');
  el.textContent = texte;
  el.classList.add('visible');
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => el.classList.remove('visible'), 4500);
}

/* ---------- Actions (clics) ---------- */

const actions = {
  vue(el) { ui.vue = el.dataset.vue; memoriserUi(); rendre(); },

  classe(el) { ui.classeId = el.dataset.id; memoriserUi(); rendre(); },

  absent(el) {
    const classe = classeCourante();
    modifierSeance(classe, (s) => {
      const i = s.absents.indexOf(el.dataset.eleve);
      if (i >= 0) s.absents.splice(i, 1); else s.absents.push(el.dataset.eleve);
    });
  },

  cloturer() {
    const classe = classeCourante();
    const seance = seanceCourante(classe);
    let n = 0;
    classe.eleves.forEach((e) => {
      const garde = !seance.absents.includes(e.id) && !perdEtoile(niveauDe(seance, e.id));
      if (garde) {
        ajusterSolde(classe, e, 1, 'Étoile de l\u2019heure (' + dateFr(seance.date) + ', ' + seance.creneau + ')', seance.id);
        n++;
      }
    });
    enregistrer('classes', classe.id);
    modifierSeance(classe, (s) => { s.cloture = true; });
    toast(n + (n > 1 ? ' étoiles ajoutées' : ' étoile ajoutée') + ' aux soldes.');
  },

  rouvrir() {
    const classe = classeCourante();
    const seance = seanceCourante(classe);
    let impossibles = 0;
    classe.eleves.forEach((e) => {
      const ligne = (e.hist || []).find((h) => h.seanceId === seance.id);
      if (!ligne) return;
      if ((e.solde || 0) - ligne.delta < 0) {
        impossibles++;
        e.solde = 0;
      } else {
        e.solde -= ligne.delta;
      }
      e.hist = e.hist.filter((h) => h.id !== ligne.id);
    });
    enregistrer('classes', classe.id);
    modifierSeance(classe, (s) => { s.cloture = false; });
    toast(impossibles
      ? 'Clôture annulée. Pour ' + impossibles + ' élève(s), des étoiles avaient déjà été dépensées : le solde a été ramené à 0.'
      : 'Clôture annulée : les étoiles de cette heure ont été retirées.');
  },

  ajout(el) {
    modifierEleve(ui.classeId, el.dataset.eleve, (c, e) => ajusterSolde(c, e, 1, 'Ajout manuel'));
  },
  retrait(el) {
    modifierEleve(ui.classeId, el.dataset.eleve, (c, e) => {
      if ((e.solde || 0) >= 1) ajusterSolde(c, e, -1, 'Retrait (correction)');
    });
  },
  'depense-etoile'(el) {
    modifierEleve(ui.classeId, el.dataset.eleve, (c, e) => {
      if ((e.solde || 0) >= 1) ajusterSolde(c, e, -1, 'Récompense : 1 ' + ETOILE);
    });
  },
  'depense-comete'(el) {
    modifierEleve(ui.classeId, el.dataset.eleve, (c, e) => {
      if ((e.solde || 0) >= PAR_COMETE) ajusterSolde(c, e, -PAR_COMETE, 'Récompense : 1 ' + COMETE);
    });
  },
  histo(el) {
    ui.histoOuvert[el.dataset.eleve] = !ui.histoOuvert[el.dataset.eleve];
    rendre();
  },
  'annuler-ligne'(el) {
    modifierEleve(ui.classeId, el.dataset.eleve, (c, e) => {
      const ligne = e.hist.find((h) => h.id === el.dataset.ligne);
      if (!ligne) return;
      if ((e.solde || 0) - ligne.delta < 0) {
        toast('Impossible : annuler cette ligne ferait passer le solde sous zéro.');
        return;
      }
      e.solde -= ligne.delta;
      e.hist = e.hist.filter((h) => h.id !== ligne.id);
    });
  },

  'creer-classe'() {
    const champ = document.getElementById('nouvelle-classe');
    const nom = champ.value.trim();
    if (!nom) { toast('Donne un nom à la classe.'); return; }
    const id = uid();
    DB.classes[id] = { id, nom, ordre: Date.now(), eleves: [] };
    enregistrer('classes', id);
    ui.classeId = id;
    memoriserUi();
    rendre();
  },
  'supprimer-classe'() {
    const c = classeCourante();
    if (!c || !confirm('Supprimer la classe « ' + c.nom + ' », ses élèves et leurs étoiles ? Cette action est définitive.')) return;
    Object.values(DB.seances).filter((s) => s.classeId === c.id).forEach((s) => supprimer('seances', s.id));
    supprimer('classes', c.id);
    ui.classeId = null;
    rendre();
  },
  'ajouter-eleves'() {
    const c = classeCourante();
    const texte = document.getElementById('saisie-eleves').value;
    const noms = texte.split(/[\n,;\t]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!noms.length) { toast('Rien à ajouter.'); return; }
    const connus = new Set(c.eleves.map((e) => e.prenom.toLowerCase()));
    const doublons = [];
    noms.forEach((n) => {
      if (connus.has(n.toLowerCase())) { doublons.push(n); return; }
      connus.add(n.toLowerCase());
      c.eleves.push({ id: uid(), prenom: n, solde: 0, hist: [] });
    });
    trierEleves(c.eleves);
    enregistrer('classes', c.id);
    rendre();
    toast(doublons.length
      ? 'Déjà présents, ignorés : ' + doublons.join(', ') + '. Pour des homonymes, ajoute une initiale.'
      : 'Élèves ajoutés.');
  },
  'retirer-eleve'(el) {
    const c = classeCourante();
    const e = c.eleves.find((x) => x.id === el.dataset.eleve);
    if (!e || !confirm('Retirer ' + e.prenom + ' de la classe (ses étoiles seront perdues) ?')) return;
    c.eleves = c.eleves.filter((x) => x.id !== e.id);
    enregistrer('classes', c.id);
    rendre();
  },
  'renommer-eleve'(el) {
    const c = classeCourante();
    const e = c.eleves.find((x) => x.id === el.dataset.eleve);
    const nom = e && prompt('Nouveau prénom :', e.prenom);
    if (!nom || !nom.trim()) return;
    e.prenom = nom.replace(/\s+/g, ' ').trim();
    enregistrer('classes', c.id);
    rendre();
  },

  'palier-ajouter'() {
    if (paliers().length >= MAX_PALIERS) return;
    paliers().push({ id: uid(), libelle: 'Nouvelle étape', perdEtoile: false });
    enregistrer('meta', 'reglages');
    rendre();
  },
  'palier-supprimer'(el) {
    if (paliers().length <= 1) return;
    const i = Number(el.dataset.i);
    if (!confirm('Supprimer l\u2019étape « ' + paliers()[i].libelle + ' » ?')) return;
    paliers().splice(i, 1);
    enregistrer('meta', 'reglages');
    rendre();
  },
  'palier-monter'(el) { deplacerPalier(Number(el.dataset.i), -1); },
  'palier-descendre'(el) { deplacerPalier(Number(el.dataset.i), 1); },

  exporter() {
    const contenu = JSON.stringify({ format: 'ciel-de-classe', version: 1, meta: DB.meta, classes: DB.classes, seances: DB.seances }, null, 2);
    const lien = document.createElement('a');
    lien.href = URL.createObjectURL(new Blob([contenu], { type: 'application/json' }));
    lien.download = 'ciel-de-classe-' + aujourdhui() + '.json';
    lien.click();
    URL.revokeObjectURL(lien.href);
  },

  async connecter() {
    try { await Cloud.connecter(); } catch (e) { toast('Connexion impossible : ' + e.message); }
  },
  async deconnecter() { await Cloud.deconnecter(); },
  'continuer-local'() { ui.choixLocal = true; passerEnLocal(); },
  'passer-en-ligne'() { ui.choixLocal = false; demarrerCloud(true); }
};

function deplacerPalier(i, sens) {
  const j = i + sens;
  const liste = paliers();
  if (j < 0 || j >= liste.length) return;
  [liste[i], liste[j]] = [liste[j], liste[i]];
  enregistrer('meta', 'reglages');
  rendre();
}

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const f = actions[el.dataset.action];
  if (f) f(el);
});

/* ---------- Changements (champs, cases) ---------- */

const changements = {
  palier(el) {
    const classe = classeCourante();
    const k = Number(el.dataset.k);
    modifierSeance(classe, (s) => { s.niveaux[el.dataset.eleve] = el.checked ? k : k - 1; });
  },
  date(el) { if (el.value) { ui.date = el.value; rendre(); } },
  creneau(el) { ui.creneau = el.value; memoriserUi(); rendre(); },
  'renommer-classe'(el) {
    const c = classeCourante();
    if (!el.value.trim()) { rendre(); return; }
    c.nom = el.value.trim();
    enregistrer('classes', c.id);
    rendre();
  },
  'palier-libelle'(el) {
    const p = paliers()[Number(el.dataset.i)];
    if (!p) return;
    p.libelle = el.value.trim() || p.libelle;
    enregistrer('meta', 'reglages');
    rendre();
  },
  'palier-etoile'(el) {
    const p = paliers()[Number(el.dataset.i)];
    if (!p) return;
    p.perdEtoile = el.checked;
    enregistrer('meta', 'reglages');
  },
  importer(el) {
    const fichier = el.files[0];
    if (!fichier) return;
    const lecteur = new FileReader();
    lecteur.onload = () => {
      try {
        const d = JSON.parse(lecteur.result);
        if (d.format !== 'ciel-de-classe') throw new Error('fichier non reconnu');
        if (!confirm('Remplacer toutes les données actuelles par celles de cette sauvegarde ?')) return;
        Object.keys(DB.classes).forEach((id) => supprimer('classes', id));
        Object.keys(DB.seances).forEach((id) => supprimer('seances', id));
        DB.meta = d.meta || metaParDefaut();
        enregistrer('meta', 'reglages');
        Object.values(d.classes || {}).forEach((c) => { DB.classes[c.id] = c; enregistrer('classes', c.id); });
        Object.values(d.seances || {}).forEach((s) => { DB.seances[s.id] = s; enregistrer('seances', s.id); });
        ui.classeId = null;
        rendre();
        toast('Sauvegarde restaurée.');
      } catch (e) {
        toast('Restauration impossible : ' + e.message);
      }
    };
    lecteur.readAsText(fichier);
  }
};

document.addEventListener('change', (ev) => {
  const el = ev.target.closest('[data-change]');
  if (!el) return;
  const f = changements[el.dataset.change];
  if (f) f(el);
});

/* ---------- Démarrage : local ou en ligne ---------- */

function reinitialiserDonnees() {
  DB.meta = metaParDefaut();
  DB.classes = {};
  DB.seances = {};
}

let rendu;
function planifierRendu() {
  clearTimeout(rendu);
  rendu = setTimeout(rendre, 60);
}

function surChangementDistant(collection, id, objet, echoLocal) {
  appliquerChangement(collection, id, objet);
  if (!echoLocal) planifierRendu();
}

async function passerEnLocal() {
  Cloud.stop();
  adaptateur = Local;
  ui.mode = 'local';
  ui.utilisateur = null;
  ui.attenteConnexion = false;
  reinitialiserDonnees();
  await Local.start(appliquerChangement);
  rendre();
}

let cloudInitialise = false;

async function demarrerCloud(depuisReglages) {
  try {
    if (!cloudInitialise) {
      await Cloud.init(window.FIREBASE_CONFIG);
      cloudInitialise = true;
      Cloud.surConnexion((utilisateur) => {
        if (utilisateur) {
          adaptateur = Cloud;
          ui.mode = 'cloud';
          ui.utilisateur = utilisateur.email || utilisateur.displayName || 'connecté';
          ui.attenteConnexion = false;
          reinitialiserDonnees();
          Cloud.stop();
          Cloud.start(utilisateur.uid, surChangementDistant, (recus) => proposerMigration(recus));
          rendre();
        } else {
          // Personne n'est connecté : au démarrage, ou après une déconnexion.
          if (ui.mode === 'cloud') {
            Cloud.stop();
            ui.mode = 'local';
            ui.utilisateur = null;
            adaptateur = Local;
            reinitialiserDonnees();
          }
          if (!ui.choixLocal) { ui.attenteConnexion = true; }
          rendre();
        }
      });
    }
    if (depuisReglages && !Cloud.auth.currentUser) await Cloud.connecter();
  } catch (e) {
    toast('Mode en ligne indisponible (' + e.message + '). Passage en local.');
    await passerEnLocal();
  }
}

/** Si l'espace en ligne est vide et qu'il existe des données locales, propose de les y copier. */
function proposerMigration(recus) {
  if (recus > 0 || !Local.possedeDonnees()) return;
  if (!confirm('Ton espace en ligne est vide, mais ce navigateur contient déjà des classes. Les copier en ligne ?')) return;
  const d = Local.lire();
  DB.meta = d.meta || metaParDefaut();
  enregistrer('meta', 'reglages');
  Object.values(d.classes || {}).forEach((c) => { DB.classes[c.id] = c; enregistrer('classes', c.id); });
  Object.values(d.seances || {}).forEach((s) => { DB.seances[s.id] = s; enregistrer('seances', s.id); });
  rendre();
}

async function demarrer() {
  await Local.start(appliquerChangement);
  rendre();
  if (window.FIREBASE_CONFIG) await demarrerCloud(false);
}

demarrer();
