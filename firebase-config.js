// Configuration Firebase de l'application.
//
// Tant que la valeur reste `null`, l'appli fonctionne en mode local : les données
// restent dans le navigateur, avec sauvegarde par fichier (onglet Réglages).
//
// Pour activer la synchronisation en ligne, créer un projet Firebase (voir lisez-moi.md),
// puis remplacer `null` par l'objet de configuration web fourni par Firebase :
//
// window.FIREBASE_CONFIG = {
//   apiKey: "...",
//   authDomain: "...firebaseapp.com",
//   projectId: "...",
//   appId: "..."
// };
//
// Ces valeurs ne sont pas secrètes : elles identifient le projet. La protection des
// données repose sur les règles de sécurité (fichier firestore.rules).

window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyDqaZFomJ36L6t8XhSaBKBCzaS8UOXi8y4",
  authDomain: "gestion-de-classe-e58a9.firebaseapp.com",
  projectId: "gestion-de-classe-e58a9",
  storageBucket: "gestion-de-classe-e58a9.firebasestorage.app",
  messagingSenderId: "562571327349",
  appId: "1:562571327349:web:cacf70b6631690a3b1853c"
};
