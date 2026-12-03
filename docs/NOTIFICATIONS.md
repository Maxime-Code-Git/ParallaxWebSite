# Notifications internes

L'administration des notifications est accessible depuis le tableau de bord. Toutes les alertes sont désactivées par défaut. Enregistrez les destinataires, activez les événements souhaités et utilisez le bouton de test SMTP séparément.

Le superviseur vérifie les événements toutes les 30 secondes. Un événement est enregistré durablement avec une identité unique et une livraison par destinataire. Les premières visites et les premiers téléchargements terminés sont détectés dans l'historique fiable, uniquement à partir de l'activation. Les navigateurs exclus ne déclenchent pas ces alertes ni celles de validation. Les alertes d'expiration sont uniques par galerie et échéance. Le stockage est contrôlé par volume, et une nouvelle alerte devient possible lorsque l'espace libre repasse au-dessus du seuil puis redescend.

Les livraisons sont espacées d'au moins 30 secondes. Les échecs SMTP certains sont retentés après une minute, puis cinq minutes, jusqu'à trois tentatives. Un envoi interrompu dont le résultat est inconnu apparaît comme incertain et n'est pas répété automatiquement. Les réglages sont revérifiés avant chaque envoi. Les 50 derniers résultats sont visibles dans l'administration.

En développement et avec `preview:local`, y compris le test SMTP explicite, le transport est simulé. Le site en production réutilise la configuration SMTP du formulaire de contact. La migration 11 conserve les données des galeries existantes.
