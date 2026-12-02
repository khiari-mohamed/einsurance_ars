# Application ARS Réassurance — bilan du module Affaires et validations requises

**Document destiné à la Direction ARS Tunisie**

**Première version : 22 novembre 2026 — mise à jour des réponses et du code : 1 décembre 2026**

**Objet :** décrire le fonctionnement observable du module Affaires, faire le rapprochement avec le cahier des charges et les décisions de réunion, distinguer le livré du partiel et du non arbitré, puis recueillir les décisions et exemples nécessaires à la finalisation.

> **Important — portée du bilan.** Les constats et le score de §1–§5 décrivent l’état au 22 novembre, avant réception des réponses reproduites en §10. Ils sont historiques et ne doivent pas être lus comme l’état actuel sans tenir compte de l’addendum. « Implémenté » signifie que le comportement a été retrouvé dans le code ou dans l’interface et, lorsque cela est indiqué, couvert par une validation technique. Cela ne certifie ni la recette métier ni le déploiement client.

## 1. Synthèse

Le module permet de créer une affaire facultative ou un traité, d’enregistrer les informations contractuelles et financières, de saisir les participations et commissions des réassureurs et de faire évoluer l’affaire dans les statuts **En cotation → Prévision → Placement réalisé**. Le parcours de création comporte trois étapes. Le numéro de police cédante est facultatif. Les affaires non proportionnelles disposent d’un tableau multi-couches et multi-réassureurs. Depuis la mise à jour du 1er décembre, le PMD positif est exigé pour chaque couche XOL, les factures générées enregistrent une ligne globale distincte, et l’écran sinistre permet de choisir l’exercice de référence des règlements.

**Le périmètre n’est pas prêt pour une certification métier finale.** Le score **80/100** de la première version est une estimation au 22 novembre et est désormais périmé; il n’a pas été recalculé. Les validations techniques du 1er décembre et les écarts encore ouverts figurent en §10.

Les réserves confirmées après réponses client sont :

1. Les capitaux détaillés sont réservés aux facultatives; l’écran ne doit pas en déduire une règle pour les traités. La garantie/couverture reste distincte des capitaux.
2. « Date des faits » désigne la date d’effet de couverture selon la réponse client; la date d’échéance et la date de survenance restent distinctes.
3. Les parts facultatives sont des points du risque total et leur somme égale le taux de cession.
4. Le client confirme le cours moyen interbancaire BCT et la normalisation à une unité. La date source BCT, les alertes, le fuseau et les données de taux historiques restent à contrôler pour l’exploitation.
5. Une ligne globale XOL est maintenant persistée dans chaque facture XOL générée et imprimée; elle n’est pas une couche de prime indépendante dans le dossier Affaire.
6. Le remplacement crée un nouveau numéro/version et référence l’original. Les écritures inverses/de remplacement restent en brouillon pour validation autorisée; l’opération est bloquée si la période comptable de l’écriture existante est clôturée.
7. L’exercice N est maintenant sélectionnable sur la fiche sinistre; les paiements de tous les autres exercices, y compris ultérieurs, sont montrés dans le cumul. Les parts historiques par version de placement ne sont pas encore gérées.
8. Le regroupement, les périodes inclusives et les documents séparés par devise sont confirmés; la recette sur données persistées et PDF client reste à faire.
9. Schéma Prisma, 36 tests ciblés, builds frontend/backend et migration locale sont validés au 1er décembre. Le parcours persistant complet jusqu’à la balance comptable n’a pas été testé de bout en bout.

### Écarts fermés depuis la première version de ce bilan

- Prime 100 % facultative saisie une seule fois au niveau de l’affaire et utilisée pour tous les réassureurs; leurs taux de commission cédante restent propres à chaque ligne.
- Étape 2 regroupe les paramètres financiers et les placements par réassureur; l’étape 3 est un récapitulatif distinct.
- Numéro de police cédante facultatif transmis par les formulaires création/modification et persisté par le serveur.
- Génération de bordereaux de sinistres au niveau d’une cédante, à partir de toutes ses affaires facultatives placées, regroupés par réassureur, année de survenance et devise; filtrage par dates de paiement.
- Synchronisation BCT configurée sur la page officielle du marché interbancaire; cours moyen et unité lue par devise, puis normalisée à une unité étrangère. Le parseur a retourné 20 cours de la page en direct. La date affichée par la BCT n’est pas encore extraite : `dateEffet` reste le premier jour du mois de synchronisation.
- Au 22 novembre, la migration `20261122120000_add_currency_quote_unit` était appliquée localement; elle ajoute une colonne non nullable avec `DEFAULT 1` sans supprimer ni modifier les lignes existantes. Au 1 décembre, 34 migrations locales sont appliquées. La migration de l’unité ne normalise pas rétroactivement les anciens taux; leur convention historique reste à vérifier avant usage d’audit/comptabilité.
- Défaut TypeScript du parcours de récapitulatif corrigé; précision flottante de la conversion d’unité normalisée.

Le détail ci-dessous est conçu pour permettre une réponse point par point avant de terminer les règles dont l’implémentation dépend d’une décision métier.

## 2. Sources utilisées et règle de rapprochement

| Source | Utilisation dans ce bilan |
|---|---|
| [Application Réassurance ARS TUNISIE v1.pdf](<./Application Réassurance ARS TUNISIE v1.pdf>), cahier des charges préparé le 05/02/2025, 23 pages | **Référence fonctionnelle officielle prioritaire**, notamment pp. 3–6 (formes et processus), pp. 10–12 (Affaires et Sinistres), pp. 13–17 (Finances/comptes) et pp. 18–22 (états et exemples). |
| [PR 24-Procédure de la gestion de la réassurance.pdf](<./PR 24-Procédure de la gestion de la réassurance.pdf>), révision 02, février 2024, 14 pages | Procédure opérationnelle officielle examinée sur ses 14 pages. Le PDF est scanné; OCR local et vérification des passages lisibles ont été utilisés. Les tableaux de rôles et certaines colonnes de diagramme sont imparfaitement extraits : les responsabilités détaillées ne sont donc pas certifiées à partir de l’OCR seul. |
| [ARS_Cahier_des_Charges_Final.docx](./ARS_Cahier_des_Charges_Final.docx), version 1.0 datée du 2 mars 2026 | Source secondaire de travail citée dans le bilan précédent; son statut officiel n’est pas établi par les deux PDFs transmis. Toute divergence est signalée, et ce DOCX ne remplace pas les PDFs dans le présent rapprochement. |
| Notes de réunion reproduites et corrigées dans les échanges avec ARS | Clarifications postérieures : contenu de l’écran, garantie libre, commissions par réassureur, synchronisation mensuelle, lignes XOL, paiements multiples et règles de bordereaux. Elles ne remplacent pas silencieusement les exigences officielles. |
| Exemples et chiffres communiqués dans les échanges | Contrôles arithmétiques ciblés pour les bordereaux facultatifs, XOL et sinistres. Ils ne remplacent pas un test d’intégration sur des enregistrements persistés. |
| Code actuel et [REUNION_NOTES_TRACEABILITY_REVIEW.md](./REUNION_NOTES_TRACEABILITY_REVIEW.md) | Vérification de l’interface, du schéma, des services, calculs et tests disponibles au 22 novembre 2026. |

**Règle appliquée :** les deux PDFs transmis comme documents originaux sont la référence prioritaire. Lorsqu’une note de réunion ou un exemple client précise le CDC, le conflit est exposé. Le procès-verbal de réunion ne suffit pas à réécrire une règle chiffrée officielle lorsqu’il reste une ambiguïté.

**Rectification du bilan précédent :** celui-ci attribuait au CDC une règle « total facultatif = 100 % ». La page 11 du PDF officiel présente quatre parts totalisant **17 %** et une ligne « TOTAL 17,00 % ». Cette citation provenait du DOCX secondaire, pas du PDF officiel. La règle à 100 % ne doit donc pas être présentée comme une exigence du CDC original.

## 3. Fonctionnement actuel du module Affaires

### 3.1 Création d’une affaire

L’écran de création est un assistant en trois étapes dans [AffaireCreateModal.tsx](../frontend/src/features/affaires/AffaireCreateModal.tsx).

1. **Étape 1 — informations générales, contractuelles et capitaux**
   - Le type d’affaire est facultatif ou traité.
   - L’affaire est rattachée à une cédante; une affaire facultative est également rattachée à un assuré.
   - Les informations de contrat comprennent notamment la branche, le produit, la couverture/garantie, la devise et les dates de couverture.
   - Pour une affaire facultative, un tableau permet d’ajouter des détails de capitaux assurés 100 % et d’en calculer le total.
   - **Limite constatée :** ce tableau de capitaux n’est pas proposé dans le formulaire de création d’un traité. La clarification de réunion décrit la première page de façon générale, mais le CDC ne définit pas expressément un tableau de capitaux pour les traités.
   - Le numéro d’affaire est généré par le système; le champ « nom de l’affaire » est facultatif. Le numéro de police cédante est également facultatif et est maintenant saisi dans les formulaires de création/modification.

2. **Étape 2 — données financières et placements par réassureur**
   - En facultatif, la Prime 100 % est saisie une fois pour l’affaire; le taux de prime reste optionnel et le taux de cession est saisi. Le mode de commission ARS peut être calculable ou forfaitaire.
   - En traité, l’écran présente notamment la prime prévisionnelle, la PMD, la commission à la liquidation, le seuil de notification, les rubriques comptables et l’échéancier PMD.
   - Pour une devise étrangère, le ROE est présenté comme taux mensuel figé à la réservation, avec possibilité de saisie/surcharge.
   - Des réassureurs peuvent être ajoutés ou retirés; chaque ligne saisit la part, le statut leader et le taux de commission cédante propre à ce réassureur.
   - La commission de courtage ARS est calculée au taux ou saisie comme forfait selon le mode sélectionné.
   - Une affaire facultative est validée lorsque le total des parts est égal au taux de cession, conformément à la réponse Q3. Le traité exige actuellement 100 %; ce point n’a pas reçu de règle distincte du client.

3. **Étape 3 — récapitulatif avant enregistrement**
   - Le récapitulatif reprend les données de l’affaire, les capitaux, la couverture et les résultats calculés par réassureur. La création n’est lancée qu’après validation de cette étape.

À l’enregistrement, le serveur crée l’affaire au statut **En cotation**. Les transitions métier sont contrôlées par [workflow.service.ts](../server/src/modules/affaires/workflow.service.ts) : **En cotation → Prévision → Placement réalisé**. « Placement réalisé » est terminal dans le workflow actuel; les modifications financières/XOL sont alors restreintes.

### 3.2 Calculs disponibles

Le calculateur commun est [commission-calculator.service.ts](../server/src/modules/affaires/commission-calculator.service.ts).

- Pour une participation proportionnelle, la prime brute d’un réassureur est calculée à partir de la prime 100 % et de sa part.
- La commission cédante est calculée avec le taux propre au réassureur.
- En mode calculable, la commission ARS est calculée avec le taux ARS; en mode forfaitaire, le montant ARS fourni est utilisé comme montant fixe.
- La prime nette réassureur retranche la commission cédante **et** la commission ARS. La prime nette cédante suit l’exemple client : prime brute moins commission cédante.
- Les valeurs intermédiaires ne sont pas arrondies avant le résultat final à trois décimales dans les calculateurs concernés.

**Limite de saisie :** depuis la réponse Q6, le serveur et l’interface refusent toute couche XOL dont le PMD n’est pas strictement positif. La règle d’ajustement annuel PMD/EPI et l’usage attendu du taux pour cet ajustement ne sont pas encore définis.

### 3.3 Affaires non proportionnelles (XOL)

Le composant [NonProportionalLinesManager.tsx](../frontend/src/components/affaires/NonProportionalLinesManager.tsx) est accessible dans les données financières d’un traité et d’une affaire facultative non proportionnelle. Il utilise un tableau à défilement horizontal, organisé par couche puis par réassureur.

Pour chaque couche, il présente les champs **priorité, PMD, portée, EPI, taux de prime** et prime de base calculée. Pour chaque réassureur, il présente **part d’ordre, taux/commission cédante, taux/commission ARS, déduction totale et net réassureur**. On peut ajouter plusieurs couches et des échéances de tranches; les montants de tranche sont affichés, et une ligne « TOTAL / GLOBAL » somme les montants par réassureur.

Calcul actuel : **une couche doit avoir un PMD positif et la prime de base enregistrée est le PMD**; prime pour l’ordre = prime de base × part de ce réassureur sur cette couche; déductions = commissions cédante et ARS; net = prime pour l’ordre moins les déductions. Priorité et portée décrivent la couche et servent aux calculs de récupération de sinistre, elles ne sont pas multipliées dans la prime. La formule d’ajustement annuel reste à confirmer.

**Limite :** le total global à l’écran est calculé à partir des couches, non stocké comme couche Affaire. À la génération d’une facture XOL, une ligne globale distincte par réassureur est maintenant enregistrée dans le bordereau et imprimée; elle n’est pas comptée une seconde fois dans les totaux.

### 3.4 Consultation après création

L’écran [AffaireDetail.tsx](../frontend/src/features/affaires/AffaireDetail.tsx) comporte les onglets Vue d’ensemble, Données financières, Réassureurs, Renouvellement/négociation et Sinistres & Bordereaux.

- Les données financières facultatives comprennent le total de capitaux; en l’absence de détail, l’écran affiche **AS PLACEMENT DETAILS**.
- Le gestionnaire de capitaux utilise encore les noms de stockage historiques `GuaranteeLine` et `garantie`, mais l’interface les présente comme un libellé/placement de capital indépendant de la couverture.
- L’onglet Réassureurs montre les résultats par réassureur. Le tableau financier détaillé XOL est affiché sur l’onglet Données financières pour les affaires non proportionnelles.
- L’onglet associé permet de consulter sinistres et bordereaux rattachés.

### 3.5 Sinistres et sorties dépendant d’une affaire

Les développements récents ajoutent la sélection d’affaires éligibles à partir de la date de survenance, ainsi que l’enregistrement de paiements distincts avec date et exercice. Les paiements et participations par paiement sont persistés et les bordereaux sont filtrés selon la période de paiement tout en conservant l’année de survenance.

**Réserve fonctionnelle :** l’écran détail permet maintenant de choisir l’exercice N et calcule les autres règlements, y compris ceux des exercices postérieurs. Toutefois, les colonnes persistées `reglementExerciceN`/`cumulReglementAnterieurs` et leurs consommateurs serveur restent calculés selon l’année machine; le choix d’exercice n’est pas encore propagé aux états comptables/exports. Les parts historiques par version de placement ne sont pas gérées.

Les sorties ciblées incluent les informations d’assuré, devise, cédante, ordre/part, réassureur, couverture/période, capitaux ou fallback **AS PLACEMENT DETAILS**, primes et commissions. Le bordereau sinistres peut maintenant regrouper plusieurs affaires d’une cédante selon le réassureur, l’année de survenance et la devise, avec une ligne par paiement dans la période sélectionnée. Le parcours complet avec base persistée, écritures comptables et contrôle d’équilibre n’est pas encore attesté par un test d’intégration de bout en bout.

## 4. Schéma du flux actuellement observable

Les traits pleins représentent des écrans ou règles présents dans le code. Les traits pointillés représentent une décision ou une validation de bout en bout encore nécessaire.

```mermaid
flowchart TD
    A["Créer une affaire"] --> B{"Type"}
    B --> C["Facultative"]
    B --> D["Traité"]

    C --> C1["Étape 1 : cédante, assuré, contrat,<br/>type, dates, pays, branche,<br/>couverture, devise, capitaux"]
    D --> D1["Étape 1 : cédante, référence,<br/>type, dates, zone, branche,<br/>couverture, devise<br/>(pas de tableau capitaux dédié)"]

    C1 --> E["Étape 2 : Prime 100 % globale, taux optionnel,<br/>cession et paramètres de commission"]
    D1 --> F["Étape 2 : prévision, PMD,<br/>échéancier, paramètres traité,<br/>seuil, rubriques"]
    E --> G["Étape 2 : réassureur(s), part et<br/>commissions par réassureur"]
    F --> G
    G --> H["Étape 3 : récapitulatif et résultats calculés"]
    H --> I["Enregistrement : statut EN COTATION"]
    I --> L{"Non proportionnel ?"}
    L -->|Oui| M["Avant le placement : données financières<br/>matrice couche × réassureur<br/>priorité, PMD, portée, EPI,<br/>part, taux, commissions, net"]
    L -->|Non| N["Données financières proportionnelles<br/>et résultats par réassureur"]
    M --> J["Workflow : PRÉVISION"]
    N --> J
    J -.->|Retour possible| I
    J --> K["PLACEMENT RÉALISÉ<br/>(statut terminal)"]
    K --> O["Sinistre rattaché à une affaire<br/>selon date de survenance et période"]
    O --> P["Paiements sinistre par date/exercice<br/>et allocations réassureurs"]
    P --> Q["Bordereaux liés à la période de paiement,<br/>groupés par cédante, réassureur,<br/>année de survenance et devise"]

    Q -.-> R["Écritures de comptabilisation /<br/>contrepassation selon le statut"]
    R -.-> S["Test intégré : données persistées,<br/>journaux et balance équilibrée"]
    M -.-> T["La facture XOL stocke et imprime une ligne<br/>globale distincte par réassureur"]
    C1 -.-> U["Capitaux détaillés réservés<br/>aux facultatives (confirmé)"]
```

## 5. Rapprochement CDC, décisions de réunion et état du code

| Exigence / référence | État observé | Commentaire / action |
|---|---|---|
| CDC p. 10 — numéro d’affaire et statuts | **Implémenté** | Numéro système créé à l’enregistrement; statut initial En cotation; transitions vers Prévision puis Placement réalisé. |
| CDC pp. 10–11 — champs facultatifs et première page de réunion | **Partiel** | Les champs descriptifs et le capital sont visibles en étape 1 pour le parcours facultatif; les deux modes de règlement (« par affaire » / « par situation ») sont représentés. Le parcours traité n’a pas le tableau de capitaux. Le nom d’affaire et le numéro de police cédante sont facultatifs. |
| CDC p. 10 — capital 100 % multi-lignes associé à la garantie | **Partiel** | Le total et les lignes dynamiques existent en création/édition et consultation des facultatives. La réunion ultérieure sépare le texte de couverture des lignes de capitaux, alors que le CDC indique « associés au garantie »; confirmer si le lien est descriptif seulement ou doit être matérialisé. |
| CDC p. 10 — garantie / couverture | **Implémenté selon la clarification** | Un champ texte libre Garantie/Couverture est conservé; les lignes de capitaux ne définissent pas une formule de garantie. Les premières notes demandaient de supprimer la garantie, mais le CDC officiel et les exemples client ultérieurs comportent une couverture; l’interprétation actuelle est donc de garder un champ unique. |
| CDC pp. 10–11 — taux de prime facultatif / taux XOL | **Partiel** | Le taux reste optionnel en facultatif. Une couche XOL exige maintenant un PMD positif; l’ajustement annuel reste à préciser (Q6). |
| CDC p. 11 / réunion — Prime 100 % et commissions par réassureur | **Implémenté, recette métier à confirmer** | La Prime 100 % est saisie une fois et sert de base commune; le taux de commission cédante et la commission ARS sont présentés/calculés par réassureur. |
| CDC p. 11 — parts des réassureurs | **Règle facultative confirmée** | Le code facultatif exige le total égal au taux de cession, confirmé en Q3; le traité exige 100 % selon la convention actuelle. |
| CDC pp. 11–12 — données contractuelles traité | **Partiel** | Référence, période, forme/type, branche, devise, rubriques, périodicité et éléments financiers sont présents. Les capitaux détaillés 100 % ne sont pas proposés dans le parcours traité. Les écarts opérationnels spécifiques aux traités figurent en Q9. |
| Réunion — calculs XOL / couches illimitées | **Partiel** | Plusieurs couches, PMD obligatoire, parts par réassureur, commissions, nets et échéances sont disponibles; le résumé global est stocké/imprimé dans les factures générées. L’ajustement annuel et l’historique des placements restent ouverts. |
| CDC pp. 11–12, 20 — sélection d’affaires dans Sinistres | **Implémenté sur la sélection; workflow partiel** | Les affaires éligibles sont extraites avec la date de survenance comprise dans la période de couverture. Les processus complets de déclaration/validation/transmission doivent être considérés séparément. |
| CDC pp. 11–12 — paiements/cumuls de sinistres; exemple client ultérieur | **Partiel, intégration complète à valider** | L’écran permet de choisir l’exercice N; les colonnes serveur existantes restent liées à l’année machine, et les parts par version de placement ne sont pas historisées. |
| CDC p. 8 — ROE et change (table BCT mensuelle ou journalière, conversion TND, gain/perte au règlement) | **Partiel** | La synchronisation utilise la table officielle BCT du marché interbancaire, le cours moyen et l’unité affichée par devise; le taux stocké est normalisé par unité étrangère. Conversion vers TND et brouillon comptable de gain/perte existent. La décision client sur la source exacte, le parcours de règlement et la migration cible reste à valider. |
| Réunion — synchronisation au début du mois | **Implémenté techniquement; exploitation à confirmer** | Une tâche serveur s’exécute le premier jour du mois à 05 h. Le parseur a été exécuté sur la page officielle et a retourné 20 cours interbancaires avec unités normalisées. La date source affichée par la BCT n’est pas extraite; le code attribue le premier du mois comme date d’effet. En cas d’échec, l’erreur est journalisée et le dernier cours enregistré n’est pas supprimé; aucune alerte utilisateur n’est attestée. |
| Bordereaux — champs et fallback | **Implémenté pour les modèles ciblés** | Le fallback est « AS PLACEMENT DETAILS ». Les tests existants couvrent des calculs et rendus ciblés, mais pas toute la chaîne de production sur des données réelles persistées. |
| Bordereau « annule et remplace » | **Partiel** | Le nouveau document reçoit un nouveau numéro/version et référence l’original. Les écritures de correction restent en brouillon pour validation; une période comptable clôturée bloque la réémission. Le choix de période/autorité n’est pas entièrement arbitré. |
| CDC pp. 11–12 et PR24 pp. 12–14 — workflow complet de sinistre | **Partiel / non attesté de bout en bout** | Les paiements, allocations et sorties ont été développés; les étapes humaines distinctes, relances, validations, récupération directe/netting et comptabilisation demandent une validation d’intégration et de procédures. |
| CDC pp. 13–17 — finances et comptabilité | **Partiel; validation complète non effectuée** | Les routes et services de génération de journaux existent. Leur exactitude sur les différents flux, le lettrage et la balance ne sont pas déclarés conformes sur la seule base des builds et tests ciblés. |
| Note de réunion — suppression d’un debug client | **À confirmer visuellement** | La recherche de code front-end n’a pas révélé de panneau de debug explicitement nommé. Une capture de l’écran où le debug apparaît est nécessaire pour confirmer qu’il a été supprimé du parcours client. |

### 5.1 Rapprochement détaillé avec les documents officiels

| Document officiel et exigence | Constat dans l’application | Verdict |
|---|---|---|
| Cahier des charges, pp. 10–11 — affaire facultative : numéro, statut, paiement, données contractuelles, assuré/cédante, dates, renouvellement, branche/produit/garantie, devise, réassureurs, parts et leader | Le parcours, le statut initial et les transitions existent. Le nom d’affaire et le numéro de police cédante sont facultatifs; le numéro de police est saisi à la création/modification et persisté. La couverture reste un texte libre conformément aux clarifications client. | **Partiel** |
| CDC, pp. 10–11 — capital assuré 100 % multi-lignes, prime 100 %, taux de prime, taux de cession et résultats par réassureur | La table de capitaux existe pour l’affaire facultative; les champs de prime/cession et les commissions sont calculés. Le détail de capital n’est pas disponible pour les traités. La lecture en grille éditable des participations facultatives reste moins intégrée que la matrice XOL. | **Partiel à proche** |
| CDC, p. 11 — exemple facultatif : parts 8 % + 3 % + 3 % + 3 % = **17 %** | Le serveur et le formulaire exigent que le total des parts facultatives égale le taux de cession. Cela correspond à l’exemple officiel de total 17 %, et aux exemples client ultérieurs où le taux d’ordre est une fraction de la prime 100 %. Aucun texte du PDF original ne fixe explicitement une règle générale de total à 100 %. | **Conforme à l’exemple officiel; règle à entériner** |
| CDC, p. 11 — commissions cédante et courtage par réassureur, primes nettes cédante/réassureur | Les taux propres à chaque réassureur sont saisissables; le net réassureur retranche les commissions cédante et ARS. Les chiffres communiqués vérifient l’arithmétique. | **Implémenté; recette à compléter** |
| CDC, p. 3 — XOL : priorité, portée, prime annuelle fixe calculée sur EPI × taux | Le tableau multi-lignes XOL expose priorité, portée, PMD, EPI, taux, part par réassureur, commissions et échéances. La règle postérieure du client utilise PMD si présent, sinon EPI × taux. L’ajustement annuel PMD/EPI et le cas sans base exploitable ne sont pas documentés dans le CDC et restent à arbitrer. | **Partiel** |
| CDC, pp. 11–12 — données de sinistre, paiements de l’exercice N, cumul antérieur, réserves, parts et SAP | Les affaires éligibles, événements et paiements multiples sont implémentés. Le défaut d’exercice de référence dans le calcul des cumuls (année machine) peut classer incorrectement un paiement historique ou futur. Les règles SAP/avis des traités sont présentes en partie, mais l’exercice et l’automatisation doivent être validés. | **Partiel; écart technique à corriger/valider** |
| CDC, p. 12 — traités : paramètres contractuels, périodicité, rubriques, seuil d’avis, transferts et compensation | La plupart des champs et services de traité existent; un seuil peut créer une tâche d’avis. Les périodicités et processus de transmission/compensation ne sont pas démontrés de bout en bout avec les rôles financiers. | **Partiel** |
| CDC, pp. 13–17 — règlements client/fournisseur, situation débit-crédit et flux bancaires | Le schéma comptable et les routes de génération de journaux existent. La conformité des scénarios distincts (paiement client, paiement cédante par affaire ou situation, paiement réassureur, solde net et banque) n’a pas été prouvée par une recette de flux complet. | **Partiel; intégration non attestée** |
| CDC, pp. 18–19 — bordereaux cédante/réassureur : assuré, monnaie, cédante, ordre, couverture, période, capitaux, prime, déduction, net, montant en lettres/date | Les services génèrent des bordereaux séparés et les données de calcul/fallback existent. La correspondance visuelle champ par champ avec les deux modèles officiels et leurs montants en lettres doit être acceptée sur PDF de sortie. | **Partiel à proche** |
| CDC, p. 20 et exemple client ultérieur — compte sinistre, une ligne par paiement, période de paiement, regroupement cédante/réassureur/année de survenance/période | Le parcours de génération accepte une cédante, lit ses affaires facultatives placées, filtre les paiements par période et produit des groupes par réassureur, année de survenance et devise. Le mode historique par affaire reste disponible. La génération multi-affaires doit encore être validée sur une base d’essai et avec un PDF d’acceptation. | **Implémenté côté code; recette à effectuer** |
| CDC, p. 21 — état de compte traité périodique; CDC, p. 22 — facture XOL avec ordres différents par ligne et tranches | Les modèles/services couvrent situations traitées et facture XOL, et le composant XOL accepte des taux/parts par ligne. La fidélité de la sortie PDF et le scénario complet de rapprochement ne sont pas encore prouvés. | **Partiel à proche** |
| PR24, pp. 2–10 — prospection/renouvellement, collecte dossier, appels de cotation, offres, négociation, ordre, slips signés, bordereaux et suivi statistique avec intervenants | L’application couvre principalement l’enregistrement d’une affaire et son cycle court **En cotation → Prévision → Placement réalisé**. La prospection, les demandes/offres de marché, les validations humaines, les responsabilités par Direction et les indicateurs PR24 ne sont pas un workflow applicatif complet. | **Partiel; périmètre fonctionnel manquant** |
| PR24, pp. 11–14 — transferts financiers, avis de sinistre, déclaration aux réassureurs, suivi, recouvrement, SAP annuel traité non proportionnel | Plusieurs actions/événements et tâches existent dans le code; les rôles et étapes ne sont pas vérifiés visuellement sur la procédure scannée ni testés en recette. Le SAP annuel et les transferts selon délai/role restent à confirmer. | **Partiel; non certifié** |
| PR24, p. 2 — revue annuelle de la procédure; version révision 02, février 2024 | Le document transmis est daté de février 2024 et prévoit sa revue annuelle. Aucun document plus récent n’a été fourni dans ce dossier. | **Confirmation client requise** |

### 5.2 Estimation pondérée de l’implémentation

> **Historique uniquement :** l’estimation ci-dessous a été faite le 22 novembre 2026, avant les réponses client et les corrections du 1er décembre. Elle n’est pas une estimation de l’état actuel.

Le pourcentage ci-dessous est une **estimation de couverture fonctionnelle**, pas une certification du CDC. Chaque domaine est pondéré selon son importance dans le périmètre (100 points). Les sous-scores reflètent les comportements effectivement trouvés dans le code; un écran ou service présent mais non validé en parcours complet reçoit un score partiel. Les tests de build ne valent pas recette métier.

| Domaine | Points possibles | Points estimés | Motif principal |
|---|---:|---:|---|
| Données Affaire, contrats et workflow | 20 | 18 | Création/statuts, nom et numéro de police optionnel, saisie globale de Prime 100 % et récapitulatif existent; capitaux des traités non arbitrés. |
| Calculs facultatifs, XOL, commissions et change | 25 | 22 | Formules, commissions par réassureur et unités BCT normalisées; ligne globale non persistée et cas PMD/EPI restent à arbitrer. |
| Sinistres, paiements, allocations et avis | 20 | 15,5 | Paiements distincts, sélection d’affaires et tâches présentes; cumuls fondés sur l’année système et règles SAP/années de souscription à sécuriser. |
| Bordereaux, finances et comptabilité | 25 | 19 | Modèles, services, versions, regroupement multi-affaires des paiements et génération de journaux existent; contrepassation, flux et fidélité exacte des PDF non recettés. |
| Documents PR24, GED et validation de bout en bout | 10 | 5 | Checklist et pièces existent; rôles, circuit complet et essai intégré avec balance restent à prouver. |
| **Total estimé** | **100** | **79,5 / 100 ≈ 80 %** | **Fourchette indicative : 73–87 %** tant que les décisions et la recette client manquent. |

**Lecture du score :** la saisie/calcul des Affaires est plus avancée que l’automatisation du processus complet PR24. Le score ne signifie pas que 80 % des exigences sont acceptées : il signifie qu’environ 80 points pondérés sur 100 ont une implémentation identifiable, avec des points partiels pour les domaines non recettés.

### Exemples client dont les chiffres sont repris

Les exemples ci-dessous étayent les calculs ciblés et les tests de fixture; ils ne constituent pas une recette intégrée complète :

- **Facultative GAT / Oil Libya :** 532,120 × 40 % = 212,848; déduction de 30 % = 63,854; net cédante = 148,994. Côté réassureur, 12 % = 63,854; commission totale 35 % = 22,349; net = 41,505.
- **Facultative LANDOR / Aveni Re :** prime 183 145,92 et ordre 10 %; commission totale indiquée 6 867,97 à 37,5 %; net indiqué 11 446,62.
- **XOL STAR / Oman Re :** 3 360 et 176 de primes sur deux lignes; deuxième tranche totale 1 768; déduction 10 % = 176,8; net = 1 591,2.
- **Sinistres :** exemples de calcul des parts à 6 % et 8 %, dont 1 695,294 × 8 % = 135,624; le document de paiement est filtré selon la période de paiement, non uniquement l’année du sinistre.

## 6. Décisions demandées au client

Merci de répondre à chaque question, même si la réponse est « à confirmer ultérieurement ». Les choix marqués « recommandé » sont des propositions de travail et ne seront pas traités comme des décisions validées sans votre accord.

### Q1 — Signification de « date des faits »

La note de réunion associe « Date des faits » à « échéance », mais le CDC distingue date d’effet et date d’échéance, et les sinistres ont une date de survenance distincte.

Pour l’écran **Affaire**, « date des faits » doit-elle désigner :

- [ ] la **date d’effet** de la couverture;
- [ ] la **date d’échéance** de la couverture;
- [ ] une autre date de contrat (à nommer);
- [ ] uniquement la **date de survenance** d’un sinistre, sans champ équivalent sur l’affaire.

Merci de joindre un exemple réel/anonymisé avec date d’effet, date d’échéance et date de survenance. **Proposition de sécurité :** conserver ces trois données distinctes tant que la règle n’est pas tranchée.

### Q2 — Capitaux assurés sur les traités

Le tableau de capitaux existe pour les facultatives, proportionnelles et non proportionnelles. Le CDC détaille les capitaux dans la partie facultative; la clarification de réunion parle de la première page de l’affaire en général.

- [ ] Le tableau de capitaux s’applique aux facultatives uniquement.
- [ ] Il s’applique à toutes les affaires, y compris les traités (préciser si traité proportionnel, non proportionnel ou les deux).
- [ ] Autre règle : ____________________.

Si oui pour les traités, préciser si les capitaux se saisissent à l’affaire, à chaque réassureur, à chaque ligne de rubrique, ou à chaque couche XOL; préciser également la règle de totalisation.

### Q3 — Signification de la part et total attendu en facultatif

Le CDC officiel p. 11 montre des parts facultatives de 8 %, 3 %, 3 % et 3 %, soit **17 % au total**. Les exemples client ultérieurs (cession 40 %, ordre d’un réassureur 12 %) suivent également la lecture « points du risque total ». Le document DOCX secondaire dit autre chose et ne doit pas être traité comme une règle officielle sans confirmation.

- [ ] Pour les affaires facultatives, confirmer la règle actuelle : parts exprimées en **points du risque total**, somme égale au taux de cession.
- [ ] Pour les traités, confirmer si la somme des parts de réassureurs doit être 100 % ou suivre une autre convention.
- [ ] Autre formule / règle selon la forme : ____________________.

Merci de confirmer le sens du 12 % dans l’exemple GAT/Oil Libya. La règle facultative actuelle est cohérente avec l’exemple officiel, mais la règle générale et celle des traités ne sont pas explicitement énoncées dans le PDF.

### Q4 — Cours de change BCT et ROE

Le synchroniseur récupère la page officielle [BCT — cours des devises](https://www.bct.gov.tn/bct/siteprod/cours.jsp), sélectionne le tableau des **cours moyens interbancaires** et normalise chaque cours selon son unité. Le parseur a été testé sur la réponse HTTP réelle et a retourné 20 cours; l’extrait consulté cote EUR par 1, JPY par 1 000 et MAD par 10. Les conversions sont stockées comme TND par une unité de devise étrangère. La tâche est planifiée le premier de chaque mois à 05 h, selon le fuseau configuré sur le serveur.

**Réserve de date et d’historique :** le site affichait une journée de cours au 19/11/2026, mais le code n’extrait pas cette date et enregistre la synchronisation au premier jour du mois. Les anciennes lignes de cours ne sont pas recalculées rétroactivement par l’ajout de l’unité; la migration doit être déployée et l’historique vérifié avant d’utiliser ces cours en production.

1. Confirmez-vous l’utilisation du cours moyen interbancaire et la normalisation à une unité telle qu’implémentée?
2. Quelle date d’effet faut-il appliquer : la date affichée sur la page BCT ou le premier jour du mois comptable? L’exemple consulté porte la date du 19/11/2026 alors que le code attribue le 01/11/2026.
3. Confirmez-vous la synchronisation le premier jour du mois à 05 h? Quel fuseau doit être utilisé?
4. En cas d’indisponibilité BCT, faut-il conserver le dernier taux et afficher une alerte? Qui doit la recevoir? Le système journalise l’échec; aucune alerte utilisateur n’est actuellement attestée.
5. Confirmez-vous que le ROE d’une affaire est figé au taux disponible à la réservation, avec surcharge manuelle journalisée?
6. Au règlement, quelle source/donnée donne le taux de règlement et l’utilisateur peut-il le modifier?

Cette réponse est nécessaire pour appliquer le CDC p. 8 (table mensuelle ou journalière des cours BCT, conversion des affaires en devise vers TND et gain/perte entre réalisation et règlement). Le CDC ne spécifie ni colonne BCT (moyen/achat/vente) ni unité par devise.

### Q5 — Bordereau remplacé et comptabilisé

Le code attribue actuellement un nouveau numéro de version lors d’un remplacement et conserve l’ancien comme annulé. Merci de confirmer :

- [ ] le nouveau bordereau conserve le **même numéro** avec un indice de révision;
- [ ] le nouveau bordereau reçoit un **nouveau numéro** et référence le précédent;
- [ ] autre règle : ____________________.

Si l’écriture de l’ancien bordereau est déjà validée :

1. Une contrepassation automatique est-elle obligatoire?
2. Dans quel exercice/période enregistrer la contrepassation si l’exercice original est fermé?
3. La nouvelle écriture doit-elle être créée en brouillon ou validée selon une autorisation?
4. Qui autorise la réémission et la contrepassation?

### Q6 — Prime XOL : cas sans PMD/taux et ajustement annuel

Merci de préciser :

1. Si PMD est vide, EPI est nul/absent ou le taux est nul/absent, le système doit-il bloquer l’enregistrement, afficher une prime nulle ou accepter la ligne en attente de données?
2. Confirmez-vous : prime par couche = PMD si renseigné, sinon EPI × taux / 100?
3. Un ajustement de prime PMD/EPI en fin d’année est-il requis? Si oui, fournir formule, période de calcul et un exemple avant/après.
4. Le montant réparti en tranches doit-il être égal exactement au total de prime/commissions, avec le reliquat d’arrondi affecté à la dernière tranche?

### Q7 — Ligne globale XOL

Aujourd’hui, une ligne d’agrégat affiche les totaux monétaires par réassureur; elle n’est pas enregistrée comme une couche.

- [ ] Une ligne globale **d’affichage uniquement** suffit.
- [ ] Il faut également enregistrer/exporter une ligne globale distincte.
- [ ] Si ligne persistée : priorité/portée doivent afficher « divers », rester vides ou suivre une autre règle?
- [ ] Quels champs doivent être totalisés et lesquels doivent rester vides dans cette ligne?

### Q8 — Garantie et libellé de remplacement

La garantie est un champ texte libre de couverture et les capitaux sont décrits indépendamment selon la clarification récente. Le CDC p. 10 dit toutefois que les capitaux 100 % sont « associés » à la garantie. Le fallback actuel des documents est **AS PLACEMENT DETAILS**.

1. Confirmez-vous que ce fallback est exact pour tous les bordereaux, toutes les affaires et toutes les langues?
2. Confirmez-vous qu’il remplace uniquement l’affichage du capital lorsque le détail des capitaux est absent, sans remplacer la couverture?
3. Le libellé de couverture doit-il être identique sur les bordereaux cédante et réassureur?
4. Les capitaux doivent-ils rester associés à une couverture (comme l’indique le CDC), ou doivent-ils être une liste autonome de placements/valeurs?

### Q9 — Règles des traités et workflow des sinistres à confirmer

Le CDC pp. 11–12 et PR24 pp. 12–14 prévoient des traitements propres aux traités : seuil de notification, transfert des avis aux réassureurs, compensation des sinistres et réserves, états SAP de fin d’exercice pour les traités non proportionnels et suivi des recouvrements.

Merci de confirmer pour la version à livrer :

- les cas qui exigent un avis immédiat, trimestriel, semestriel ou annuel;
- les destinataires et validations obligatoires de chaque étape;
- les règles de calcul SAP (sinistres réglés + réserves) et la date d’arrêté;
- le traitement des recouvrements directs versus compensation/netting;
- si les capitaux assurés détaillés sont également requis au niveau traité (voir Q2).

### Q10 — Numéro de police, nom d’affaire et debug

Le numéro d’affaire est généré automatiquement; le nom d’affaire et le numéro de police cédante sont facultatifs. Le numéro de police est maintenant saisi dans les formulaires de création/modification et persisté par le serveur.

- [ ] Le nom d’affaire seul suffit.
- [ ] Le numéro de police doit aussi être disponible dans la recherche/filtrage des affaires.
- [ ] Les deux champs sont nécessaires.

Pour le debug signalé : merci de joindre une capture d’écran et d’indiquer l’écran, l’action effectuée et le rôle de l’utilisateur. La recherche de code n’a pas identifié de panneau front-end explicitement marqué « debug », donc la suppression visuelle doit être confirmée avec cet exemple.

### Q11 — Exercice de référence des règlements et parts historiques

Le CDC appelle « exercice N » l’exercice de référence et sépare le cumul des exercices antérieurs. Aujourd’hui, le calcul du serveur utilise automatiquement l’année civile de la machine comme exercice N; un état historique ne peut donc pas choisir son exercice.

1. L’exercice N doit-il être choisi par l’utilisateur/rapport, ou toujours être l’année civile en cours?
2. Les paiements d’exercices postérieurs à N doivent-ils être exclus du cumul antérieur?
3. La part réassureur applicable doit-elle être celle du panneau de placement lié à l’année de survenance/souscription? Si oui, une affaire correspond-elle toujours à un seul panneau annuel, ou faut-il gérer des versions de placement par exercice?

### Q12 — Statut actuel de la procédure PR24

Le document transmis est la révision 02 de février 2024 et prévoit une revue annuelle. Merci de confirmer qu’il reste la procédure applicable en 2026 ou de transmettre sa version révisée, en particulier les pages décrivant les rôles, validations et délais.

### Q13 — Migrations et base déployée

Au 22 novembre, le dépôt contenait 32 dossiers de migrations Prisma, le dernier étant `20261122120000_add_currency_quote_unit`. Au 1 décembre, l’inventaire local est passé à 34 migrations (voir l’état actualisé en §9); aucun de ces nombres ne prouve quelles migrations sont appliquées à la base du client.

Merci de faire confirmer par l’équipe qui administre l’environnement cible, sans transmettre d’identifiants ni de chaîne de connexion :

1. le résultat de `npx prisma migrate status` exécuté contre la base cible;
2. si le statut signale un écart, la liste des migrations appliquées et en attente ainsi que la procédure de déploiement utilisée;
3. l’environnement auquel ce résultat se rapporte (test, préproduction ou production) et la date de vérification.

### Q14 — Périmètre de regroupement du bordereau sinistres

L’exemple client établit le regroupement par cédante, réassureur, année de survenance et période de paiement. Le code accepte maintenant une cédante, inclut ses affaires facultatives placées et produit un bordereau par réassureur, année de survenance et devise; chaque paiement est une ligne et la période est filtrée par date de paiement. La génération par affaire reste disponible.

La période est appliquée de façon inclusive; la date de fin est normalisée à 23:59:59.999 UTC et l’année de survenance est lue en UTC afin d’éviter que le fuseau du serveur ne change le jour ou l’année. Merci de confirmer que les dates saisies sont des dates calendaires (et non des instants locaux), ainsi que la production de documents distincts par devise et le niveau auquel le numéro/version est attribué.

## 7. Données et pièces demandées pour terminer et valider

Merci de transmettre des données anonymisées si nécessaire. Pour chaque exemple, conserver des montants cohérents entre les fichiers et indiquer les devises et règles d’arrondi.

### 7.1 Exemples métier minimaux

1. **Facultative proportionnelle** complète : cédante, assuré, couverture, dates, capitaux par ligne, prime 100 %, taux de cession, au moins deux réassureurs, parts, taux cédante/ARS et résultat attendu.
2. **Facultative forfaitaire** : montant du forfait ARS, prime cédée, commission cédante et net attendu pour chaque réassureur.
3. **Facultative non proportionnelle** : au moins deux couches; pour chaque couche priorité, PMD ou EPI+taux, portée, parts propres par réassureur, commissions et dates de tranches.
4. **Traité proportionnel et non proportionnel** : fiche contractuelle, rubriques, périodicité, PMD, échéances, participation de plusieurs réassureurs et exemple de calcul.
5. **Sinistre avec paiements multiples** : date de survenance, année de souscription, deux dates/montants de paiement dans des exercices ou périodes différents, réserves, parts applicables, et bordereau consolidé attendu (indiquer plusieurs affaires de la même cédante si le regroupement est multi-affaires).
6. **Remplacement de bordereau** : PDF initial, corrections, nouveau document attendu, numéro souhaité et, si possible, exemple d’écriture comptable liée.
7. **Change** : extrait officiel BCT pour une devise cotée par 1 et une devise potentiellement cotée par 100, avec indication du cours à utiliser et du calcul de conversion vers TND.

### 7.2 Formats et éléments de référence

- Tableur (Excel/CSV) avec les champs d’entrée et les résultats attendus, une ligne par couche, réassureur, paiement ou mouvement.
- Bordereaux clients PDF signés ou modèles vierges annotés, y compris la note de débit cédante si elle doit suivre une mise en page différente.
- Si la vérification comptable est demandée : comptes utilisés, journaux, exemples d’écriture, règles de validation et exemple de balance attendue.
- Captures d’écran du debug éventuel et du parcours client souhaité.

**Colonnes minimales recommandées pour les fixtures :** identifiant affaire, type affaire, cédante, assuré (si applicable), devise, couverture, dates effet/échéance, date survenance, description capital, montant capital, prime 100 %, taux/part, PMD, EPI, taux de prime, priorité, portée, taux cédante, taux ARS ou forfait, date de paiement/tranche, exercice, montant payé, résultat non arrondi et résultat attendu arrondi.

## 8. Plan de finalisation proposé après réception des réponses

1. **Geler les décisions métier et techniques** : consigner les réponses Q1–Q14 et résoudre les différences CDC/réunion/versions de document; vérifier l’état des migrations sur l’environnement cible.
2. **Mettre à jour la matrice de règles et les contrats de données** : notamment capitaux de traités, sémantique des parts, exercice N, parts historiques, taux XOL et change.
3. **Implémenter les écarts approuvés** : recherche par numéro de police si demandée, correction des cumuls par exercice, capital traité/lignes globales si requis, et contrepassations selon décisions.
4. **Ajouter les tests ciblés** : exemples réels fournis, arrondis, unités, exercices historiques et cas limites.
5. **Exécuter le test d’intégration complet** : référentiels → affaire → placement → sinistre avec paiements multiples → bordereaux → écritures comptables → contrôle de balance.
6. **Faire une recette client** : comparer les écrans et documents PDF aux exemples signés et faire approuver les règles finales avant déploiement.

## 9. État de validation technique au moment du bilan

- `npm run build` frontend : réussi (TypeScript et Vite). Avertissements non bloquants : base Browserslist ancienne et bundle principal supérieur à 500 kB.
- `npm run build` backend : réussi après migration. `npm run prisma:generate` : réussi avec le schéma modifié.
- Tests ciblés `commission-calculator.service.spec.ts`, `bct-sync.service.spec.ts` et `bordereau-output.spec.ts` : **3 suites, 11 tests réussis**. Le parseur a également été exécuté contre la page BCT en direct et a retourné 20 cours normalisés. `git diff --check` : réussi; seuls des avertissements de conversion LF/CRLF ont été affichés.
- Le câblage Nest statique est présent : `AffairesModule` importe `ExchangeRatesModule`, qui exporte `ExchangeRatesService`. Le démarrage runtime NestJS n’a pas été réexécuté dans cette validation.
- Le test d’intégration complet (données persistées, génération multi-affaires, écritures et équilibre comptable) n’a pas été exécuté.
- Au contrôle initial, `prisma migrate dev` avait appliqué `20261122120000_add_currency_quote_unit` à `ars_reinsurance` sur `localhost:5432`; `prisma migrate status` indiquait alors **Database schema is up to date** (32 migrations trouvées). La migration SQL est uniquement `ALTER TABLE "Currency" ADD COLUMN "uniteCotation" INTEGER NOT NULL DEFAULT 1`; aucune suppression ou modification de données existantes n’y est effectuée. L’état local ultérieur à 34 migrations est consigné ci-dessous.
- Cette connexion est la base locale de développement lue depuis le `.env` du serveur. Aucune base cliente, préproduction ou production n’a été modifiée ni vérifiée. Les données de taux préexistantes n’ont pas été transformées; il faut confirmer leur convention d’unité avant de les réutiliser dans des calculs historiques.

### Inventaire local des migrations Prisma

Les **34 dossiers** suivants sont présents dans `server/prisma/migrations`. Le dernier par horodatage de nom est `20261201120000_add_bordereau_global_line`. Au 1 décembre, les 34 migrations sont appliquées à la base de développement locale et `prisma migrate status` indique que le schéma local est à jour. Cet inventaire et ce statut local ne prouvent pas l’application des migrations à une autre base; demander le résultat décrit en Q13 pour l’environnement client.

```text
20260507085810_init
20260716142459_update_referentiel_identifiant_resident_audit
20260718020413_confirmed_ref_fixes_dual_code_fx_rate_journal_contact_bank_convention_cocourtier
20260718021150_apply_all_review_fixes_1_to_11
20260718023256_password_reset_token_table
20260718_fix_exchange_rate_taux
20260720172219_add_is_default_to_contact
20260723061740_add_co_courtier_group_key_devise
20260724155300_add_document_ocr_and_share_fields
20260725154916_add_treaty_parameter_version
20260725182353_add_bordereau_payment
20260725183047_add_bordereau_cedante_relation
20260725225921_finances_approval_workflow
20260727174833_sinistre_descriptive_fields
20260729032913_integration_export_batch
20260803042203_add_bordereau_solde_direction
20260915091652_add_traite_liquidation
20260915093922_add_recovery_journal_entry_type
20261011121000_add_affaire_roe
20261011124500_add_affaire_charge_dossier
20261031191500_add_affaire_nom
20261031194500_add_affaire_renewal_negotiations
20261101230000_add_reinsurer_financial_inputs
20261101230500_add_non_proportional_lines
20261101231100_backfill_affaire_names_from_policy_numbers
20261103093000_add_claim_bordereau_fields
20261103094500_backfill_sinistre_payments
20261103101500_add_bordereau_versioning
20261121104000_add_claim_payment_participations
20261121105000_add_bordereau_occurrence_year
20261121110000_add_xol_line_placements
20261122120000_add_currency_quote_unit
20261125120000_add_bordereau_xol_installments
20261201120000_add_bordereau_global_line
```

### Validation technique mise à jour — 1 décembre 2026

- `npx prisma validate` et `npx prisma generate` : réussis.
- `npx prisma migrate deploy` appliqué à la base locale `ars_reinsurance` (`localhost:5432`); `npx prisma migrate status` confirme 34 migrations trouvées et aucune en attente.
- La migration du 1 décembre ajoute seulement `BordereauLine.isGlobal BOOLEAN NOT NULL DEFAULT false`; elle ne supprime ni ne met à jour les anciennes lignes.
- Tests ciblés : **4 suites, 36 tests réussis** (calculs sinistre/exercice, calculs commission XOL, calculs bordereau, rendu PDF).
- `npm run build` serveur et `npm run build` frontend : réussis. Avertissements frontend non bloquants : données Browserslist anciennes et bundle principal volumineux.
- `git diff --check` sur les fichiers de cette mise à jour : réussi. Le contrôle global du dépôt signale une whitespace préexistante dans `frontend/src/components/documents/PDFViewer.tsx`, laissée intacte car hors périmètre.
- Pas de recette web de bout en bout, de validation SMTP/GED, ni de test des écritures de remplacement sur une base d’essai. Aucune base cliente, préproduction ou production n’a été modifiée ou vérifiée.

## 10. Réponses client reçues et état des écarts — 1 décembre 2026

| Question | Réponse retenue | Vérification / état après correction |
|---|---|---|
| Q1 — « Date des faits » | Date d’effet de la couverture. | Les dates d’effet, d’échéance et de survenance restent trois données distinctes. Pas de champ séparé « date des faits » à confondre avec la survenance. |
| Q2 — Capitaux assurés | Tableau de capitaux pour les affaires facultatives uniquement. | Conforme au périmètre facultatif; ne pas ajouter de tableau de capitaux aux traités sans nouvelle instruction. |
| Q3 — Parts facultatives | Parts en points du risque total; somme égale au taux de cession. | La validation serveur et formulaire applique cette règle. Les parts de traité à 100 % restent la convention actuelle du produit, pas une réponse explicite à Q3. |
| Q4 — Change | Cours moyen interbancaire BCT et normalisation à une unité confirmés. | Synchronisation mensuelle/normalisation déjà présentes. Date réellement publiée par la BCT, fuseau attendu, alerte d’échec, taux de règlement et contrôle des anciennes unités restent non arbitrés/à vérifier. |
| Q5 — Remplacement | Nouveau numéro et nouvelle version référençant le précédent; écritures selon autorisation. | La réémission crée des écritures de contrepassation et remplacement en brouillon si l’original est validé. La période clôturée bloque désormais l’opération; le choix d’une autre période et l’autorité de validation détaillée restent à confirmer. |
| Q6 — XOL | Pas de XOL sans PMD. | Le serveur et l’interface exigent un PMD strictement positif et le générateur refuse les anciennes couches sans PMD. L’ajustement annuel PMD/EPI n’a pas de formule fournie. |
| Q7 — Ligne globale XOL | Enregistrer et exporter une ligne globale distincte. | Une ligne globale par réassureur est maintenant enregistrée sur la facture générée, imprimée et différenciée dans le détail du bordereau; elle est exclue des totaux recalculés pour éviter tout double comptage. Le résumé de l’écran Affaire reste calculé à partir des couches. |
| Q8 — Garantie et capitaux | Champs séparés : garantie/type de couverture et capitaux assurés. | Les bordereaux portent `couverture` et `capitaux100` séparément; le fallback de capital reste « AS PLACEMENT DETAILS ». |
| Q9 — Traités/sinistres | Un traité = un compte global; appel au comptant via une fiche d’appel au comptant. | Le workflow cash call dédié existe. La règle « compte unique » doit être rapprochée du modèle actuel, qui permet plusieurs rubriques comptables; seuils/destinataires/validations/SAP/arrêté/recouvrement restent ouverts. |
| Q10 — Identifiants | Le nom d’affaire seul suffit; numéro de police facultatif. | Le nom et le numéro de police sont facultatifs. La suppression du debug reste à vérifier visuellement, faute de capture d’écran. |
| Q11 — Exercice et placements historiques | Exercice N choisi par l’utilisateur; paiements postérieurs inclus dans le cumul des autres exercices; parts selon la version de placement. | L’écran sinistre permet de choisir l’exercice N et calcule les autres exercices, y compris ultérieurs. Le modèle ne conserve pas encore des versions historiques de placements/parts; les parts de sinistre peuvent donc ne pas refléter une ancienne version de placement. |
| Q12 — PR24 | Révision 02 de février 2024 toujours applicable. | Référence retenue; les étapes humaines/rôles PR24 ne sont pas toutes attestées dans l’application. |
| Q13 — Migrations | Aucun statut cible communiqué; question sur le nombre et Prisma. | Le nombre de 34 est un décompte du dépôt local, non une donnée client. Prisma est l’ORM et l’outil de migrations utilisé par le serveur. Seul `migrate status` exécuté contre l’environnement cible par son administrateur peut confirmer l’état client; ne pas transmettre d’identifiants. |
| Q14 — Bordereau sinistres | Dates calendaires, documents distincts par devise et regroupement proposés confirmés. | Les bordereaux sont filtrés sur la période inclusive et groupés par cédante, réassureur, année de survenance et devise; chaque groupe généré reçoit son propre numéro/version. À valider sur un jeu de données et un PDF client. |

### Écarts non fermés avant une déclaration de conformité

1. Historique/version des placements et parts des réassureurs applicable à chaque sinistre (Q11).
2. Détails comptables des traités : portée exacte du « compte global », avis, validations, calcul SAP et recouvrements (Q9).
3. Règle d’ajustement annuel XOL, ainsi que la procédure de tranche/arrondi confirmée métier (Q6).
4. Période d’imputation/autorisation des contrepassations si l’exercice original est fermé (Q5).
5. Date source des cours BCT, fuseau et alerte d’échec; validation des anciens taux avant usage comptable (Q4).
6. Statut de migration de l’environnement cible et recette de bout en bout avec pièces/PDF et journaux réels (Q13 et validation générale).

---

### Références techniques (pour l’équipe projet)

- Assistant de création/édition : [AffaireCreateModal.tsx](../frontend/src/features/affaires/AffaireCreateModal.tsx), [AffaireEditModal.tsx](../frontend/src/features/affaires/AffaireEditModal.tsx)
- Détail et onglets d’une affaire : [AffaireDetail.tsx](../frontend/src/features/affaires/AffaireDetail.tsx)
- Gestionnaire de capitaux : [GuaranteeLinesManager.tsx](../frontend/src/components/affaires/GuaranteeLinesManager.tsx)
- Matrice des couches non proportionnelles : [NonProportionalLinesManager.tsx](../frontend/src/components/affaires/NonProportionalLinesManager.tsx)
- Calculs : [commission-calculator.service.ts](../server/src/modules/affaires/commission-calculator.service.ts)
- Workflow d’affaire : [workflow.service.ts](../server/src/modules/affaires/workflow.service.ts)
- Change : [bct-sync.service.ts](../server/src/modules/exchange-rates/bct-sync.service.ts), [exchange-rates.service.ts](../server/src/modules/exchange-rates/exchange-rates.service.ts), [settlement.service.ts](../server/src/modules/finances/settlement.service.ts), [fx-gain-loss.service.ts](../server/src/modules/finances/fx-gain-loss.service.ts)
- Statut de traçabilité antérieur : [REUNION_NOTES_TRACEABILITY_REVIEW.md](./REUNION_NOTES_TRACEABILITY_REVIEW.md)
