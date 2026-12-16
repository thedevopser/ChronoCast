# Architecture

ChronoCast est une application Electron entièrement locale. Un noyau TypeScript porte tout le métier, une coquille Electron l'installe sur Windows, un serveur HTTP local sert quatre pages web, et un client EventSub écoute Twitch.

Ce document décrit les couches, les flux et les décisions qui les expliquent. Pour travailler dans le code, lire ensuite [DEVELOPER.md](DEVELOPER.md).

---

## 1. Le principe directeur

**`src/core/**` n'importe jamais `electron`, et une règle ESLint le refuse.**

Tout ce qui touche à la plateforme passe par des ports injectés, déclarés dans `src/core/app/ports.ts` : `PathProvider` (où sont les données), `SecretStore` (comment on chiffre), `Clock`, `BrowserOpener` (ouvrir une page dans le navigateur système) et `SystemSettingsOpener` (mener l'utilisateur aux réglages de démarrage de Windows). Le noyau reçoit des implémentations, il n'en choisit aucune.

Ce n'est pas de la pureté d'architecture pour elle-même. C'est ce qui rend le produit **testable dans un conteneur Linux sans Chromium**, alors que sa cible est un paquet MSIX Windows. Sans cette séparation, l'immense majorité du code ne pourrait être éprouvée qu'à la main, sur un poste, après un build de plusieurs minutes.

Le principe est poussé jusqu'au bout : **trois fichiers seulement importent `electron`** — `main/main.ts`, `main/windows.ts`, `main/tray.ts` — et **aucun ne prend de décision**. Quelle navigation aboutit, ce que propose le menu du tray, quelle page recharger après une autorisation : tout cela vit dans des modules purs, testés. Ces trois fichiers sont nommément exclus de la couverture, ce qui rend la discipline mécanique plutôt que déclarative.

## 2. Les couches

```mermaid
graph TD
    subgraph Plateforme
        MAIN["main/ — Electron<br/>fenêtre, tray, DPAPI"]
        HEADLESS["headless/ — Node nu<br/>outil de développement"]
    end

    subgraph "core/ — le noyau, sans Electron"
        APP["app/ — composition, bus, ports"]
        COUNTER["counter/ — réducteurs purs, barème"]
        TWITCH["twitch/ — OAuth, Helix, EventSub"]
        SERVER["server/ — HTTP, WebSocket, routes"]
        STORAGE["storage/ — écriture atomique"]
        CONFIG["config/ — schéma Zod"]
        LOG["logging/ — journalisation, rédaction"]
        CHAT["chat/ — commandes de chat"]
        HISTORY["history/ — historique des événements"]
        GOALS["goals/ — objectifs, progression en points"]
    end

    subgraph "web/ — servi au navigateur"
        OVERLAY["overlay/ — Browser Source OBS"]
        GOAL["goal/ — Browser Source des objectifs"]
        SUPPORTERS["supporters/ — Browser Source des soutiens"]
        ADMIN["admin/ — panneau"]
        SETUP["setup/ — assistant"]
    end

    MAIN --> APP
    HEADLESS --> APP
    APP --> COUNTER
    APP --> TWITCH
    APP --> SERVER
    APP --> STORAGE
    APP --> CONFIG
    APP --> LOG
    APP --> CHAT
    APP --> HISTORY
    APP --> GOALS
    SERVER -.sert.-> OVERLAY
    SERVER -.sert.-> ADMIN
    SERVER -.sert.-> SETUP
```

**`core/app/application.ts` est la racine de composition** : le seul endroit qui connaît tout le monde. Il fabrique les services, les câble entre eux, et rend un objet dont l'interface tient en quelques méthodes. Les deux points d'entrée — Electron et headless — ne diffèrent que par les ports qu'ils lui passent.

**`core/chat/` illustre le principe jusqu'au bout.** Reconnaître un préfixe `!`, lire un nombre de secondes, décider si l'auteur est diffuseur ou modérateur, refuser une durée au-delà du plafond : tout cela est pur, sans horloge ni réseau, et se vérifie en conteneur. Le service ne connaît ni le WebSocket qui lui a apporté le message, ni le compteur qu'il fera bouger — il rend un événement de domaine, une action à exécuter, ou une raison d'avoir écarté le message.

**Toutes les commandes ne créditent pas du temps.** `!pause` et `!reprendre` sont des **actions d'état** : elles n'ont pas de récompense et ne traversent pas le barème. C'est la raison pour laquelle le service rend une union à trois branches plutôt qu'un événement de domaine forcé qui ne créditerait rien. L'application les confie au service des gestes manuels, qui les consigne comme tels, signées de leur auteur. Elles se lisent aussi sur une porte d'autorisation plus étroite : le badge `broadcaster` seul, là où `!addtime` accepte aussi les modérateurs.

**`core/goals/` compte les promesses, jamais les secondes.** Un subathon tient sur une échelle de paliers nommés — « à 50 subs je me rase la tête » — que le compteur seul ne dit pas. Deux modules purs s'en chargent : l'un traduit un événement en points gagnés, selon un barème de points indépendant du barème de temps, l'autre traduit un compte en position sur l'échelle et rend les paliers qu'un événement traverse. Un don groupé de cent abonnements franchit plusieurs promesses d'un coup, et elles doivent toutes pouvoir être annoncées.

**Les objectifs ne créditent aucune seconde.** Le barème reste le seul juge du temps ; les objectifs se branchent après lui, sur le même événement déjà dédupliqué, et ce qu'il a refusé ne fait pas non plus avancer la barre. La progression vit dans son propre fichier : le compteur est remis à zéro à chaque subathon, une promesse lui survit.

**`web/` est du code navigateur.** Il n'importe du noyau que des **types**, jamais de valeur : une règle ESLint le garantit, et `src/web/shared/protocol.ts` redéclare le contrat du WebSocket plutôt que de le ré-exporter — contrainte de `rootDir` en TypeScript, tenue par un test qui fait échouer la compilation dès qu'un champ diverge.

## 3. Le flux d'un événement Twitch

C'est le chemin critique du produit : d'un sub jusqu'aux pixels d'OBS.

```mermaid
sequenceDiagram
    participant T as Twitch EventSub
    participant C as eventsub-client
    participant M as event-mapper
    participant D as dedup-cache
    participant S as CounterService
    participant B as bus applicatif
    participant W as ws-hub
    participant O as Overlay OBS

    T->>C: notification (message_id, type, payload)
    C->>M: charge utile brute
    M->>M: validation Zod → DomainEvent
    M->>D: identité de l'événement
    alt déjà vu
        D-->>C: écarté, aucun crédit
    else nouveau
        D->>S: DomainEvent
        S->>S: barème → secondes
        S->>S: persistance immédiate
        S->>B: counter:changed, counter:event-applied
        B->>W: diffusion
        W->>O: message WebSocket
        O->>O: chiffres + bulle d'annonce
    end
```

**La déduplication est indispensable, pas défensive.** Twitch retransmet les notifications tant qu'il n'a pas eu son accusé, et surtout **plusieurs flux décrivent le même fait** : un sub Prime apparaît dans `channel.subscribe` *et* dans `channel.chat.notification`. Sans dédoublonnage, le compteur crédite deux fois — un bug qui ne se voit qu'en direct, avec des spectateurs qui comptent.

L'ordre du catalogue de souscriptions en découle : `channel.chat.notification` est déclaré **en premier** parce que c'est le seul flux qui distingue un Prime d'un Tier 1. En cas de doublon sémantique, c'est donc lui qui aura fixé le palier.

## 4. Le serveur local

Un seul serveur HTTP, sur `127.0.0.1:3777` par défaut, avec le WebSocket **attaché au même écouteur**. Il n'y a jamais eu de second port, et un réglage qui le promettait a été retiré du schéma parce qu'il ne produisait aucun effet.

| Chemin | Contenu |
| --- | --- |
| `/overlay` | La page pour OBS. Aucun jeton CSRF : elle ne mute rien |
| `/goal` | La barre d'objectif, seconde Browser Source. Aucun jeton non plus, et indépendante de la première |
| `/supporters` | Les derniers soutiens et le top des contributeurs, troisième Browser Source. Aucun jeton |
| `/admin` | Le panneau. Jeton CSRF injecté à la volée |
| `/setup` | L'assistant de première configuration |
| `/custom.css` | La feuille personnelle, si elle est activée |
| `/api/*` | L'API du panneau |
| `/` | Redirige vers `/setup` ou `/admin` selon l'avancement |

**Un second serveur existe, éphémère** : celui du rappel OAuth, sur le port fixe **37771**. Il n'est armé que le temps d'une autorisation et s'éteint dès le rappel reçu. Son port est fixe parce que Twitch exige une correspondance exacte avec l'URL déclarée, alors que le port applicatif est configurable et peut se replier s'il est déjà pris — les deux ne pouvaient pas être le même.

Ce serveur écoute **sur les deux adresses de bouclage**, `127.0.0.1` et `::1`. Twitch n'accepte une redirection en HTTP que vers le **nom** `localhost`, et un nom se résout : sous Windows il mène souvent à `::1` d'abord. N'écouter que l'IPv4 ferait échouer le rappel **après** que l'utilisateur a donné son accord — le pire moment pour échouer.

## 5. Le bus applicatif

Producteurs et consommateurs ne se connaissent pas. Le catalogue est un type unique, `core/app/app-events.ts`, et le typage impose la bonne charge utile de part et d'autre.

| Événement | Émis quand |
| --- | --- |
| `counter:changed` | Le compteur change de valeur ou d'état |
| `counter:finished` | Le plancher est atteint. Une seule fois |
| `counter:event-applied` | Un événement Twitch a été évalué par le barème |
| `counter:persist-failed` | L'état n'a pas pu être écrit. Le compteur continue |
| `twitch:status` | La connexion EventSub change d'état |
| `twitch:revocation` | Twitch a retiré une souscription |
| `twitch:subscription-failed` | Une souscription n'a pas pu être créée |
| `oauth:settled` | Un flux d'autorisation s'achève, quelle qu'en soit l'issue |

`oauth:settled` mérite un mot : c'est par lui que la fenêtre Electron revient au premier plan à la fin d'une autorisation, le flux s'étant entièrement déroulé dans le navigateur système. Il est **distinct de `twitch:status`** à dessein — celui-ci change à chaque reconnexion, y compris en plein direct, et y accrocher le retour au premier plan ferait passer la fenêtre par-dessus OBS.

## 6. La persistance

| Fichier | Écriture |
| --- | --- |
| `config.json` | À chaque modification, atomique |
| `counter.json` | Mutations immédiates, érosion toutes les 5 s |
| `goals.json` | À chaque abonnement compté, atomique |
| `update-notice.json` | Quand une mise à jour a remis la barre d'objectif aux valeurs de départ, et à l'acquittement de l'annonce. Un état, comme le suivant |
| `happy-hour-schedule.json` | À la pose, à l'annulation et à chaque transition de la plage programmée du Happy Hour, atomique. Un état et non un réglage : il n'est ni exporté ni importé avec la configuration |
| `freeze-schedule.json` | À la pose, à l'annulation et à chaque transition de la plage de gel, atomique, avec la propriété de la pause. Un état, comme le précédent |
| `secrets.json` | Chiffré par DPAPI, jamais en clair |
| `history/*.jsonl` | Une ligne par soutien reçu ou par geste manuel |
| `logs/*.log` | Journalisation |

**L'écriture atomique** — temporaire, `fsync`, `.bak`, `rename` — et le repli en cascade à la lecture sont détaillés dans [CRASH-RECOVERY.md](CRASH-RECOVERY.md).

**L'historique est en JSON Lines** et non en JSON : une ligne corrompue n'emporte pas les autres, et l'ajout ne demande pas de relire le fichier entier.

**Une ligne d'historique a une nature** : `support` pour un événement Twitch, `action` pour un geste manuel. Une ligne écrite avant l'apparition des gestes n'a pas de nature et se relit comme un soutien. Un geste — pause, ajout de temps, compte de la barre écrit, Happy Hour programmé, test de l'overlay, et leurs pareils — ne devient jamais un `DomainEvent` : il déclencherait le barème et la barre d'objectif, ce qu'un ajustement ne doit pas faire. `core/app/manual-action-service.ts` applique le geste sur le service concerné puis le consigne avec son auteur (le panneau, ou le compte Twitch qui a tapé la commande) et son effet. Sa table de gestionnaires est indexée sur l'union fermée des gestes : un geste ajouté sans gestionnaire ne compile pas. Un geste qui ne change rien ne laisse aucune ligne, et une ligne qui ne s'écrit pas n'empêche jamais le geste. Une plage de gel est le troisième auteur possible : `core/freeze/freeze-schedule.ts` pose et lève la pause par ce même service, signée `schedule`. Il retient si la pause lui appartient, et l'auteur de chaque geste consigné lui est transmis : une pause, une reprise ou une remise à zéro d'un autre auteur lui retire la main, si bien qu'une reprise programmée ne lève jamais une pause manuelle.

**Le bilan du subathon se recalcule à chaque lecture, il n'est jamais persisté.** `GET /api/summary` lit l'historique depuis le démarrage du compteur (`listSince(startedAt)`, qui n'ouvre que les fichiers des jours concernés) et le confie à `core/summary/subathon-summary.ts`, un module pur. Un agrégat tenu à jour serait un état de plus à persister, à migrer et à désynchroniser, pour quelques milliers de lignes au plus. Chaque soutien enregistre à son arrivée les points qu'il a rapportés à la barre (`goalPoints`, calculé par `pointsGained` avec le barème alors en vigueur) : le classement additionne ces points, sans jamais réécrire la règle de la barre ni convertir des bits cumulés. Une ligne écrite avant n'a pas ce champ, et ses points se recalculent au barème actuel.

**La page `/supporters` n'a aucun état propre : le serveur recalcule et diffuse.** `core/app/supporters-service.ts` garde le dernier résultat de `core/summary/supporters-feed.ts` — les dix derniers soutiens et les dix premiers du classement de `summarizeSubathon`, une vue de l'historique jamais persistée — et le refait après chaque soutien consigné, après un test de l'overlay, une remise à zéro ou une valeur de départ. Les recalculs rapprochés sont regroupés, au plus un toutes les 1,5 s, le dernier d'une rafale étant toujours servi. Le hub envoie ce résultat à chaque connexion et le diffuse sur le canal `supporters` (protocole 4) ; la page ne lit que ce canal et `config`. Une route HTTP publique aurait demandé d'ouvrir l'API sans jeton, et un cumul tenu en mémoire aurait été une seconde façon de compter, à côté du bilan.

## 7. Le magasin de secrets

Deux implémentations, deux comportements assumés et opposés.

**Electron** (`main/safe-storage-secret-store.ts`) s'appuie sur `safeStorage`, donc sur DPAPI, qui lie le chiffrement au compte Windows. Deux règles absolues : il **ne se replie jamais en clair** — si le chiffrement est indisponible, l'écriture échoue franchement plutôt que de donner l'illusion contraire — et **un blob indéchiffrable rend `null`, jamais une exception**. Ce cas arrive pour de vrai, quand un répertoire de données est recopié depuis un autre compte : l'utilisateur doit retomber sur l'assistant, pas sur un écran de crash.

**Headless** (`headless/aes-secret-store.ts`) chiffre en AES avec une clé locale. Il est honnêtement dégradé et le dit : c'est un outil de développement, pas un livrable.

## 8. Les choix qu'il ne faut pas rouvrir

**EventSub WebSocket, jamais de webhooks.** Un webhook exigerait un nom de domaine et un port ouvert sur Internet — impensable pour une application qui tourne sur le PC d'un streamer.

**Aucune plateforme de dons tierce**, corollaire direct du choix précédent. Streamlabs, StreamElements, Ko-fi et les autres notifient par webhook, ou exigent une connexion sortante permanente vers leurs serveurs avec un jeton de compte. La première voie est fermée par le choix ci-dessus ; la seconde romprait la promesse « la seule communication sortante va vers Twitch », et ajouterait un protocole propriétaire par plateforme, chacun à suivre dans le temps. La commande de chat `!addtime`, réservée au diffuseur et aux modérateurs, couvre le besoin sans rien de tout cela : c'est le seul chemin où le nombre de secondes vient de l'extérieur plutôt que du barème, et il est borné par un plafond.

**Aucune valeur métier codée en dur.** Tout passe par le schéma Zod de `core/config/schema.ts`, ce qui rend tout réglable depuis le panneau. Le schéma est en mode `strip` : une clé inconnue est écartée silencieusement, ce qui permet à une configuration d'une autre version d'être acceptée plutôt que rejetée — et neutralise au passage la pollution de prototype.

**Le compteur est une machine à état pure.** Les réducteurs de `core/counter/` ne connaissent ni le temps réel, ni le disque, ni le réseau : ils prennent un état et une action, ils rendent un état. C'est ce qui permet de tester des scénarios de plusieurs heures en quelques millisecondes.

**Deux horloges.** `now()` pour les horodatages, `monotonicMs()` pour mesurer des durées. C'est la seconde qui fait décompter le compteur : avec la première, le passage à l'heure d'hiver offrirait une heure de subathon.

**Un seul port.** Voir plus haut : le WebSocket est attaché au serveur HTTP, sans alternative.

## 9. Sécurité

L'application affiche du contenu **choisi par des tiers non fiables** — pseudonymes, messages de cheer — dans une page. Les contrôles correspondants sont décrits dans [SECURITY.md](SECURITY.md), et tenus par une suite de tests dédiée.
