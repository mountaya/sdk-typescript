import type { StudioStrings } from "../../rules/en.js";

/** NameGender is the grammatical gender a French noun carries and its adjective agrees with. */
type NameGender = "feminine" | "masculine";

/** NameAdjective is one adjective of a generated name, in the form each gender takes. */
interface NameAdjective {
  readonly feminine: string;
  readonly masculine: string;
}

/** NameNoun is one noun of a generated name, with the gender its adjective agrees with. */
interface NameNoun {
  readonly gender: NameGender;
  readonly word: string;
}

/**
 * NAME_ADJECTIVES is the bank of adjectives a generated itinerary name draws from, each in both
 * genders. The bundle lists them under their masculine, the form a dictionary gives, and
 * `itineraryForm.friendlyName` reads the form the noun asks for here.
 */
const NAME_ADJECTIVES: readonly NameAdjective[] = [
  { feminine: "Dorée", masculine: "Doré" },
  { feminine: "Brumeuse", masculine: "Brumeux" },
  { feminine: "Sauvage", masculine: "Sauvage" },
  { feminine: "Cachée", masculine: "Caché" },
  { feminine: "Ensoleillée", masculine: "Ensoleillé" },
  { feminine: "Escarpée", masculine: "Escarpé" },
  { feminine: "Venteuse", masculine: "Venteux" },
  { feminine: "Silencieuse", masculine: "Silencieux" },
  { feminine: "Givrée", masculine: "Givré" },
  { feminine: "Émeraude", masculine: "Émeraude" },
  { feminine: "Altière", masculine: "Altier" },
  { feminine: "Vallonnée", masculine: "Vallonné" },
];

/**
 * NAME_NOUNS is the bank of nouns a generated itinerary name draws from. Each carries its gender,
 * which is what `itineraryForm.friendlyName` agrees the adjective with.
 */
const NAME_NOUNS: readonly NameNoun[] = [
  { gender: "feminine", word: "Crête" },
  { gender: "feminine", word: "Traversée" },
  { gender: "masculine", word: "Sommet" },
  { gender: "feminine", word: "Vallée" },
  { gender: "masculine", word: "Sentier" },
  { gender: "masculine", word: "Col" },
  { gender: "masculine", word: "Passage" },
  { gender: "feminine", word: "Ascension" },
  { gender: "feminine", word: "Boucle" },
  { gender: "feminine", word: "Arête" },
  { gender: "feminine", word: "Prairie" },
  { gender: "feminine", word: "Gorge" },
];

/**
 * frStudioStrings is the studio's copy, in French.
 *
 * Annotated with {@link StudioStrings} rather than inferred, and that annotation IS the parity
 * gate: a key English has and this does not, an argument that drifted or a plural arm that went
 * missing is a compile error that names the key, at the declaration, before any test runs.
 *
 * The plural arms read `count <= 1` where English reads `count === 1`, because French counts zero
 * as singular. That is not a detail a shared runtime gets right by accident; it is the reason
 * these are functions.
 *
 * Published from `@mountaya/studio/strings/fr` alone, so a page that never reads French never
 * loads it: a host hands it over among the studio's translations, keyed `fr`.
 */
export const frStudioStrings: StudioStrings = {
  /** The words a dialog's chrome says, for the reason the English bundle's `actions` gives. */
  actions: {
    cancel: "Annuler",
    close: "Fermer",
  },
  agentLock: {
    blockedNav: "Attendez que l'assistant ait terminé avant de quitter.",
    editingThis:
      "Le copilote est en train de modifier cet élément.\nRéessayez une fois qu'il aura terminé.",
    layersLocked: "Les calques sont verrouillés pendant que le copilote travaille.",
    preferencesLocked: "Les préférences sont verrouillées pendant que le copilote travaille.",
    rowLocked: "Le copilote travaille sur cet itinéraire.",
    stop: "Arrêter",
  },
  alerts: {
    geolocate_denied:
      "L'accès à votre position a été refusé. Autorisez-le dans les réglages de votre navigateur.",
    geolocate_unavailable: "Impossible de déterminer votre position. Veuillez réessayer.",
    geolocate_unsupported: "Ce navigateur ne prend pas en charge la géolocalisation.",
  },
  amenities: {
    accommodation: "Hébergement",
    assistance: "Assistance personnelle",
    "cable-car": "Remontée mécanique",
    camping: "Camping",
    drinks: "Boissons",
    "drop-bag": "Sac de délestage",
    "first-aid": "Premiers secours",
    food: "Nourriture",
    "hot-meal": "Repas chaud",
    "luggage-storage": "Consigne",
    medical: "Poste médical",
    "mobile-signal": "Réseau mobile",
    parking: "Stationnement",
    "pet-friendly": "Animaux acceptés",
    picnic: "Aire de pique-nique",
    "power-charging": "Borne de recharge",
    "public-transport": "Transports en commun",
    "rest-area": "Aire de repos",
    shelter: "Abri",
    shop: "Commerce",
    showers: "Douches",
    shuttle: "Navette",
    snacks: "En-cas",
    "timing-checkpoint": "Point de chronométrage",
    toilets: "Toilettes",
    viewpoint: "Point de vue",
    waste: "Poubelles",
    water: "Eau",
    "wheelchair-access": "Accès fauteuil roulant",
    wifi: "Wi-Fi",
  },
  amenityGroups: {
    access: "Accès",
    comfort: "Confort",
    logistics: "Logistique",
    safety: "Aide et sécurité",
    stay: "Hébergement",
    sustenance: "Ravitaillement",
  },
  collab: {
    locked:
      "Un collaborateur est en train de modifier cet élément.\nRéessayez une fois la modification terminée.",
    lockedBy: (name: string): string => `${name} est en train de modifier cet élément.
Réessayez une fois la modification terminée.`,
    peerViewing: (name: string): string => `${name} consulte.`,
    roster: {
      ariaLabel: "Collaborateurs",
      overflow: (count: number, names: string): string =>
        count <= 1
          ? `${count} autre collaborateur\u00a0: ${names}`
          : `${count} autres collaborateurs\u00a0: ${names}`,
      unknownPeer: "Coéquipier",
    },
  },
  confirm: {
    confirm: "Confirmer",
    delete: "Supprimer",
    deleteCollection: {
      body: "Supprimer cette collection\u00a0? Seule la collection est supprimée\u00a0: les itinéraires et les zones qu'elle contient ne sont pas supprimés et restent dans toutes les autres collections auxquelles ils appartiennent. Cette action est irréversible.",
      title: "Supprimer la collection",
    },
    deleteCollectionAcknowledge:
      "Je comprends que cette action supprime définitivement la collection et rend inopérant tout lien de partage ou toute intégration qui pointe vers elle.",
    deleteItinerary: {
      body: "Supprimer cet itinéraire\u00a0? Ses segments et ses emplacements sont supprimés avec lui, et tous les liens de partage et toutes les intégrations qui pointent vers lui cessent de l'afficher. Cette action est irréversible.",
      title: "Supprimer l'itinéraire",
    },
    deleteItineraryAcknowledge:
      "Je comprends que cette action supprime définitivement l'itinéraire ainsi que tous ses segments et emplacements.",
    deleteZone: {
      body: "Supprimer cette zone\u00a0? Toutes les intégrations de collection et tous les liens de partage de collection qui l'affichent cessent de l'afficher. Cette action est irréversible.",
      title: "Supprimer la zone",
    },
    deleteZoneAcknowledge: "Je comprends que cette action supprime définitivement la zone.",
    merge: "Fusionner",
    mergeSegments: {
      body: (first: string, second: string): string =>
        `Fusionner « ${first} » et « ${second} »\u00a0? Ils ne formeront plus qu'un seul segment nommé « ${first} ». Leurs points de passage sont regroupés et l'itinéraire est recalculé de bout en bout. Contrairement au groupement, qui se contente de les présenter ensemble, la fusion supprime définitivement la limite entre eux. Cette action est irréversible.`,
      title: "Fusionner les segments",
    },
    removeSegment: {
      body: "Supprimer ce segment\u00a0? Il est retiré de l'itinéraire, avec la portion de tracé qu'il dessine. Cette action est irréversible.",
      title: "Supprimer le segment",
    },
    removeSegmentAcknowledge: "Je comprends que cette action retire le segment de l'itinéraire.",
    removeWaypoint: {
      body: "Supprimer cet emplacement\u00a0? Il est retiré de l'itinéraire, avec tout ce qu'il indique. Cette action est irréversible.",
      title: "Supprimer l'emplacement",
    },
    removeWaypointAcknowledge:
      "Je comprends que cette action retire l'emplacement de l'itinéraire.",
    serverToolFallback: (name: string): string => `Exécuter l'action « ${name} »\u00a0?`,
    setSegmentMode: {
      body: "Changer le moteur de calcul de ce segment\u00a0? Son tracé est recalculé\u00a0: sa forme actuelle et ses points de passage peuvent changer. Cette action est irréversible.",
      confirm: "Changer de moteur",
      title: "Changer le moteur de calcul",
    },
    split: "Scinder",
    splitSegment: {
      body: (name: string, distance: string): string =>
        `Scinder « ${name} » à ${distance} de son départ\u00a0? Il devient deux segments, qui conservent tous deux la couleur, la vitesse et le groupe de l'original. Cette action est irréversible.`,
      title: "Scinder le segment",
    },
    title: "Confirmer l'action",
    unpublish: "Dépublier",
    unpublishItinerary: {
      body: "Dépublier cet itinéraire\u00a0? Tous les liens de partage et toutes les intégrations qui pointent vers lui cessent de l'afficher. Votre brouillon conserve ses segments, ses emplacements et ses groupes, et vous pourrez le publier à nouveau à tout moment.",
      title: "Dépublier l'itinéraire",
    },
    unpublishItineraryAcknowledge:
      "Je comprends que cette action empêche tous les liens de partage et toutes les intégrations d'afficher cet itinéraire.",
    unpublishZone: {
      body: "Dépublier cette zone\u00a0? Toutes les intégrations de collection et tous les liens de partage de collection qui l'affichent cessent de l'afficher. Votre brouillon conserve sa forme et ses détails, et vous pourrez la publier à nouveau à tout moment.",
      title: "Dépublier la zone",
    },
    unpublishZoneAcknowledge:
      "Je comprends que cette action empêche toutes les intégrations de collection et tous les liens de partage de collection d'afficher cette zone.",
  },
  content: {
    backToList: "Retour aux itinéraires",
    import: {
      description: "Transformez une trace enregistrée en itinéraire modifiable.",
      title: "Importer un itinéraire",
    },
    suggest: {
      description:
        "Indiquez une activité, une distance et un dénivelé, et nous proposons des itinéraires adaptés.",
      title: "Suggérer des itinéraires",
    },
  },
  contextmenu: {
    addPoiWaypoint: "Ajouter aux emplacements",
    coordinates: "Coordonnées",
    copied: "Copié",
    copyCoordinates: "Copier les coordonnées",
    createWaypoint: "Créer un emplacement ici",
    createWaypointFailed: "Cet emplacement n'a pas pu être créé.",
    googleMaps: "Ouvrir dans Google Maps",
    overlayRange: (min: string, max: string): string => `Entre ${min} et ${max}`,
    overlayTime: "Au",
    reachability: "Accessibilité depuis ce point",
    reachabilityFailed: "L'éditeur de zone n'a pas pu être ouvert.",
    streetview: "Ouvrir dans Street View",
    zoneLabel: "Zone",
    zoneWindowFrom: (start: string): string => `Active à partir du ${start}`,
    zoneWindowRange: (start: string, end: string): string => `Active du ${start} au ${end}`,
    zoneWindowUntil: (end: string): string => `Active jusqu’au ${end}`,
    zoomInForDetails: "Zoomez pour voir plus de détails.",
  },
  controls: {
    layers: "Calques",
    pois: {
      categories: "Catégories",
      displayOnMap: "Afficher sur la carte",
      filterWarning:
        "Certains filtres de points d'intérêt sont actifs, donc des points sont masqués. Ajustez-les dans ce menu.",
      groups: {
        food: "Restauration",
        health: "Santé",
        lodging: "Hébergement",
        parking: "Stationnement",
        toilets: "Toilettes",
        viewpoints: "Points de vue",
        water: "Eau",
      },
      status: {
        all: "Tous",
        none: "Aucun",
        some: "Filtrés",
      },
      title: "Points d'intérêt",
    },
    tooltip: {
      poisDescription: "Afficher refuges, points d'eau, abris et plus.",
      poisTitle: "Points d'intérêt publics",
    },
  },
  copilot: {
    close: "Fermer le copilote",
    closeLocked: "Le copilote travaille. Fermer masquerait le bouton Arrêter.",
    errorNoAccess:
      "Le copilote est réservé aux éditeurs de cette organisation. Demandez à un propriétaire ou à un administrateur un rôle autre que lecteur.",
    errorNoResource: "Ouvrez un itinéraire ou une zone pour utiliser le copilote.",
    errorNotConfigured: "Cette organisation n'a pas encore de fournisseur d'IA configuré.",
    errorPersonalResource:
      "Le copilote fonctionne sur les itinéraires et les zones qui appartiennent à une organisation, pas sur ceux de votre espace personnel.",
    itinerary: {
      placeholder: "Ajoutez 300 m de dénivelé, affichez l'ombrage",
    },
    noAccess: {
      body: "Le copilote modifie la carte pour vous\u00a0: il est réservé aux membres ayant un rôle d'éditeur (propriétaire, administrateur ou contributeur) dans cette organisation.",
      headline: "Le copilote requiert un accès en édition",
    },
    noResource: {
      body: "Ouvrez un itinéraire ou une zone, puis demandez au copilote de le créer, l'affiner ou l'adapter.",
      headline: "Ouvrez une ressource pour commencer",
    },
    open: "Demander au copilote",
    personalResource: {
      body: "Le copilote fonctionne sur les itinéraires et les zones qui appartiennent à une organisation, pas sur ceux de votre espace personnel.",
      headline: "Le copilote requiert une organisation",
    },
    setup: {
      askAdmin:
        "Demandez à un propriétaire ou à un administrateur de cette organisation d'ajouter un fournisseur d'IA.",
      body: "Cette organisation apporte ses propres identifiants de fournisseur d'IA pour alimenter le copilote. Ajoutez un fournisseur pour commencer.",
      configure: "Configurer le fournisseur d'IA",
      headline: "Configurer le copilote",
    },
    withheld: "Le copilote ne fait pas partie de votre contrat.",
    zone: {
      placeholder: "Montrez la zone atteignable en 30 min à pied",
    },
  },
  director: {
    activity: "Réalisation du plan de caméra…",
    directing: "Réalisation du plan de caméra…",
    emptyHint:
      "Décrivez les plans que vous voulez et je les mets en scène dans l'aperçu\u00a0: orbites, révélations, pauses et rythme.",
    errorNoOrganization:
      "L'itinéraire est encore en cours de chargement. Réessayez dans un instant.",
    heading: "Assistant",
    placeholder: "Décrivez les mouvements de caméra souhaités…",
    stop: "Arrêter",
  },
  directions: {
    body: "Chaque manœuvre est indiquée avec sa distance et son temps cumulés, et les emplacements rencontrés sont signalés le long de l'itinéraire.",
    description: "Générez une feuille d'indications détaillées imprimable pour cet itinéraire.",
    descriptionSegment: "Générez une feuille d'indications détaillées imprimable pour ce segment.",
    empty:
      "Cet itinéraire n'a pas encore d'indications détaillées. Ajoutez un segment calculé pour les générer.",
    error: "Les indications n'ont pas pu être générées. Veuillez réessayer.",
    errorTitle: "Échec des indications",
    generate: "Imprimer les indications",
    legTo: (distance: string): string => `puis ${distance}`,
    loadError: "Cet itinéraire n'a pas pu être chargé. Veuillez réessayer.",
    scope: {
      label: "À inclure",
      whole: "Itinéraire complet",
    },
    subtitle: "Indications détaillées",
    title: "Imprimer les indications",
    titleSegment: "Imprimer les indications du segment",
  },
  draftProvenance: {
    import: {
      description:
        "Ajustez le tracé, puis créez votre itinéraire pour commencer à ajouter des segments et des emplacements.",
      title: "Brouillon importé - non enregistré",
    },
    suggest: {
      description:
        "Ajustez le tracé, puis créez votre itinéraire pour commencer à ajouter des segments et des emplacements.",
      title: "Itinéraire suggéré - non enregistré",
    },
  },
  duplicate: {
    confirm: "Dupliquer",
    contiguityHint:
      "Seul le premier ou le dernier segment restant peut être retiré, afin que l'itinéraire reste continu.",
    failed: "Cet itinéraire n'a pas pu être dupliqué.",
    loading: "Chargement de l'itinéraire…",
    minSegments: "Conservez au moins un segment.",
    nameError: "Le nom doit comporter entre 2 et 30 caractères.",
    nameLabel: "Nom",
    namePrefill: (name: string): string => `${name} (copie)`,
    segmentsLabel: "Segments",
    segmentsTooMany: "Conservez tous les segments, ou 1 000 au plus.",
    title: "Dupliquer l'itinéraire",
    waypointOutOfRange: "Cet emplacement se situe en dehors des segments conservés.",
    waypointsLabel: "Emplacements",
    waypointsTooMany: "Conservez tous les emplacements, ou 5 000 au plus.",
  },
  editCollection: {
    descriptionLabel: "Description",
    nameError: "Le nom doit comporter entre 2 et 30 caractères.",
    nameLabel: "Nom",
    namePlaceholder: "Ma collection",
    save: "Enregistrer",
    subtitle:
      "Une collection regroupe les itinéraires et les zones d'une même organisation, et chaque membre de cette organisation la voit. Une collection dans votre espace personnel n'appartient qu'à vous.",
    title: "Modifier la collection",
  },
  editing: {
    changedWhileSaving:
      "Vous avez modifié ceci pendant l'enregistrement, l'édition reste donc ouverte. Enregistrez de nouveau pour conserver vos dernières modifications.",
    keys: {
      command: "⌘",
      control: "Ctrl",
      enter: "Entrée",
      escape: "Échap",
      shift: "⇧",
      y: "Y",
      z: "Z",
    },
    routeHazardClosing: "Ajoutez quand même le point, ou placez-le ailleurs pour le contourner.",
    routeHazardConfirm: "Utiliser cet itinéraire",
    routeHazards: {
      forbidden: {
        sentence: "Cet itinéraire passe par une voie fermée à tous.",
        title: "Passage par une voie interdite",
      },
      "local-access": {
        sentence:
          "Cet itinéraire passe par une voie réservée aux personnes qui se rendent sur place, comme les riverains, les clients ou les livraisons.",
        title: "Passage par une voie de desserte",
      },
      permit: {
        sentence: "Cet itinéraire passe par une voie réservée aux titulaires d'une autorisation.",
        title: "Passage soumis à autorisation",
      },
      private: {
        sentence:
          "Cet itinéraire passe par une voie privée, réservée à son propriétaire et à ses invités.",
        title: "Passage par une voie privée",
      },
      restricted: {
        sentence:
          "Cet itinéraire passe par une voie à accès réglementé, sans que la carte précise pour qui.",
        title: "Passage par une voie réglementée",
      },
      service: {
        sentence:
          "Cet itinéraire passe par une voie de service, réservée à l'accès et à l'entretien des propriétés qui la bordent.",
        title: "Passage par une voie de service",
      },
      tollway: {
        sentence: "Cet itinéraire passe par une voie à péage.",
        title: "Passage par une voie à péage",
      },
    },
    routeHazardsTitle: "Passage par des voies réglementées",
    segmentAddPoint: "Cliquez pour ajouter un point",
    segmentEditBeginFailed: "Ce segment n'a pas pu être ouvert pour l'édition.",
    segmentFinishHint: "Entrée pour enregistrer, Échap pour annuler",
    segmentReshape: "Cliquez pour ajouter des points, glissez pour remodeler",
    segmentSaveFailed: "Ce segment n'a pas pu être enregistré.",
    segmentSplitFailed: "Ce segment n'a pas pu être scindé.",
    segmentViaCapCounter: (count: number, max: number): string => `${count} / ${max} points`,
    segmentViaCapReached: (max: number): string => `Maximum de ${max} points atteint`,
    segmentViaCapRefused: (max: number): string =>
      `Un segment calculé contient au maximum ${max} points. Glissez le tracé pour le remodeler.`,
    shortcuts: {
      back: "Retour",
      cancel: "Abandonner",
      commit: "Enregistrer",
      label: "Raccourcis clavier",
      redo: "Rétablir",
      undo: "Annuler",
    },
    splitPickAt: (distance: string): string => `Coupe à ${distance} du départ`,
    splitPickHint: "Cliquez sur l'itinéraire à l'endroit où le scinder",
    splitPickOnEnd: "Trop près de l'extrémité\u00a0: visez plus loin",
    splitPickTooFar: "Rapprochez-vous du tracé",
    suggestPickEnd: "Cliquez sur la carte pour définir le point d'arrivée",
    suggestPickStart: "Cliquez sur la carte pour définir le point de départ",
    waypointClickAPoi: "Cliquez sur un point d'intérêt à capturer",
    waypointClickToCapture: "Cliquez pour capturer ce point d'intérêt",
    waypointClickToDrop: "Cliquez pour le déposer",
    waypointClickToMove: "Cliquez pour le déplacer",
    zoneDraw: "Cliquez pour dessiner la zone",
    zoneFinishHint: "Entrée pour terminer, Échap pour annuler",
    zoneOutlineCrossing: "Le contour ne peut pas se croiser",
    zonePickOrigin: "Cliquez sur la carte pour définir l'origine",
    zoneReshape: "Glissez les poignées pour remodeler la zone",
  },
  editor: {
    editInProgress: "Terminez ou annulez d'abord votre édition en cours.",
    unsavedEdits: {
      body: "Abandonner efface les modifications en cours. Continuez l'édition pour conserver votre travail.",
      continue: "Continuer l'édition",
      discard: "Abandonner et quitter",
      leaveRefused: "Ce brouillon n'a pas pu être abandonné.",
      title: "Modifications non enregistrées",
    },
  },
  embed: {
    allowlist: {
      all: "Tous",
      overlaysPlaceholder: "Sélectionner des calques…",
      // French counts zero and one as singular.
      selectedCount: (count: number): string =>
        count <= 1 ? `${count} sélectionné` : `${count} sélectionnés`,
      specific: "Spécifique",
      terrainsPlaceholder: "Sélectionner des terrains…",
    },
    code: {
      component: {
        description:
          "Un module React à part entière\u00a0: il importe la feuille de styles, crée un client avec votre clé publiable et affiche le tableau.",
        title: "Ajouter le composant",
      },
      copied: "Copié",
      copy: "Copier le code",
      copyCommand: "Copier la commande",
      domainsTitle: "Vérifier vos domaines autorisés",
      iframe: {
        description:
          "Collez-la dans le HTML de votre page, là où la carte doit apparaître. La largeur et la hauteur sont à vous de régler.",
        title: "Coller l'iframe",
      },
      iframeTitle: (name: string): string => `${name} - Mountaya`,
      install: {
        description:
          "Les tableaux sont des composants React et demandent React 19. Gardez tous les paquets @mountaya à la même version\u00a0: ils sont publiés ensemble.",
        title: "Installer les paquets",
      },
      keyTitle: "Choisir une clé publiable",
      otherFrameworks:
        "Vous n'utilisez pas React\u00a0? @mountaya/elements/profile calcule les mêmes lignes, pour votre propre balisage.",
      step: (position: number): string => `Étape ${position}\u00a0:`,
    },
    collection: {
      pickerDescription:
        "Cadrez l'intégration de cet itinéraire au sein d'une collection à laquelle il appartient, pour afficher le contenu de la collection autour de lui.",
      pickerEmpty: "Cet itinéraire n'appartient encore à aucune collection.",
      pickerLabel: "Collection",
      pickerPlaceholder: "Aucune collection",
    },
    columns: {
      filter: {
        description:
          "Laisser les visiteurs réduire le tableau aux emplacements qui proposent tous les services choisis.",
        heading: "Filtre",
        label: "Filtrer par service",
      },
      locked: "Toujours affichée\u00a0: elle nomme chaque ligne.",
      segment: {
        altitude: "L'altitude la plus basse et la plus haute du segment.",
        difficulty: "La difficulté du segment, telle que l'itinéraire l'indique.",
        distance: "La longueur du segment, puis la distance parcourue jusque-là.",
        duration: "Le temps que prend le segment.",
        elevation:
          "Le dénivelé positif et négatif du segment, puis le dénivelé positif cumulé jusque-là.",
        profile: "Le profil de l'itinéraire, avec le segment mis en évidence.",
      },
      waypoint: {
        altitude: "L'altitude à l'emplacement.",
        amenities: "Les services que propose l'emplacement.",
        cutoff: "L'heure limite pour quitter l'emplacement.",
        distance: "La distance depuis le départ.",
        elevation: "Le dénivelé positif et négatif depuis l'emplacement précédent.",
        profile:
          "Le profil de l'itinéraire, avec le tronçon qui mène à l'emplacement mis en évidence.",
        properties: "Les champs personnalisés de l'emplacement.",
      },
    },
    defaultView: {
      bearingLabel: "Orientation",
      capture: "Définir la vue actuelle par défaut",
      centerLabel: "Centre",
      help: "Cadrez l'aperçu comme vous voulez qu'il s'ouvre, puis capturez-le. Les visiteurs arrivent exactement sur cette vue.",
      pitchLabel: "Inclinaison",
      zoomLabel: "Zoom",
    },
    domains: {
      embedListed: (domains: string): string =>
        `Cette carte intégrée ne se charge que sur un site listé\u00a0: ${domains}. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous tout autre site qui l'affiche. Pendant le développement, ajoutez vous-même localhost avec son port à vos domaines autorisés\u00a0: il ne compte pas dans votre limite.`,
      embedLocalOnly: {
        body: (domains: string): string =>
          `Seules des adresses locales sont listées\u00a0: ${domains}. Cette carte intégrée s'y charge pendant le développement, mais encore sur aucun site en ligne. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous chaque site sur lequel vous l'intégrez.`,
        title: "Cette carte intégrée ne se charge encore sur aucun site en ligne",
      },
      embedNone: {
        body: "Une carte intégrée ne se charge que sur un site listé. Sans domaine listé, elle ne se charge sur aucun site hormis celui de Mountaya. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous chaque site sur lequel vous l'intégrez. Pendant le développement, ajoutez vous-même localhost avec son port à vos domaines autorisés, par exemple localhost:5173\u00a0: il ne compte pas dans votre limite.",
        title: "Cette carte intégrée ne se charge encore sur aucun de vos sites",
      },
      embedUnknown:
        "Une carte intégrée ne se charge que sur un site listé dans les domaines autorisés de votre organisation. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous chaque site sur lequel vous l'intégrez. Pendant le développement, ajoutez vous-même localhost avec son port à vos domaines autorisés\u00a0: il ne compte pas dans votre limite.",
      manage: "Gérer les domaines autorisés",
      separator: ", ",
      tableListed: (domains: string): string =>
        `L'API n'accepte votre clé publiable que depuis un site listé\u00a0: ${domains}. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous tout autre site qui affiche le tableau. Pendant le développement, ajoutez vous-même localhost avec son port à vos domaines autorisés\u00a0: il ne compte pas dans votre limite.`,
      tableLocalOnly: {
        body: (domains: string): string =>
          `Seules des adresses locales sont listées\u00a0: ${domains}. Le tableau y fonctionne pendant le développement, mais encore sur aucun site en ligne, car l'API n'accepte votre clé publiable que depuis un site listé. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous chaque site qui affiche le tableau.`,
        title: "Aucun site en ligne ne peut encore utiliser votre clé publiable",
      },
      tableNone: {
        body: "L'API n'accepte votre clé publiable que depuis un site listé\u00a0: sans domaine listé, le tableau ne fonctionne sur aucun de vos sites. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous chaque site qui affiche le tableau. Pendant le développement, ajoutez vous-même localhost avec son port à vos domaines autorisés, par exemple localhost:5173\u00a0: il ne compte pas dans votre limite.",
        title: "Aucun site ne peut encore utiliser votre clé publiable",
      },
      tableUnknown:
        "L'API n'accepte votre clé publiable que depuis un site listé dans les domaines autorisés de votre organisation. Mountaya tient vos sites dans le cadre de votre contrat\u00a0: indiquez-nous chaque site qui affiche le tableau. Pendant le développement, ajoutez vous-même localhost avec son port à vos domaines autorisés\u00a0: il ne compte pas dans votre limite.",
    },
    elements: {
      label: "Élément",
      map: {
        caption: "Une iframe, pour tout site web.",
        description: "La carte interactive et son profil altimétrique, dans une iframe.",
        name: "Carte intégrée",
      },
      "segment-table": {
        caption: "Un composant React.",
        description: "Les segments de l'itinéraire, un par ligne, en composant React.",
        name: "Tableau des segments",
      },
      switcherLabel: "Changer d'élément",
      "waypoint-table": {
        caption: "Un composant React.",
        description: "Les emplacements de l'itinéraire et leurs services, en composant React.",
        name: "Tableau des emplacements",
      },
    },
    fields: {
      preferred_language: "Langue",
      preferred_theme: "Thème",
      preferred_unit_length: "Unités de distance",
      preferred_unit_pace: "Rythme de déplacement",
      preferred_unit_slope: "Unités de pente",
      preferred_unit_temperature: "Unités de température",
      segments_color: "Couleur des segments",
      segments_color_clear: "Effacer la couleur des segments",
      segments_color_placeholder: "Chaque segment garde sa couleur",
      terrain: "Terrain",
      terrain_variant: "Teinte de la carte",
      with_access_restrictions: "Restrictions d'accès",
      with_directions_control: "Bouton des indications",
      with_download_control: "Bouton de téléchargement",
      with_navigation_control: "Boutons de zoom",
      with_overlays: "Calques",
      with_overlays_control: "Curseur temporel",
      with_preferences_control: "Bouton des préférences",
      with_profile_analysis: "Analyse",
      with_profile_characteristics: "Caractéristiques",
      with_profile_elevation: "Graphique d'altitude",
      with_profile_pace_control: "Allure",
      with_streetview_control: "Street View",
      with_terrains: "Terrains",
    },
    fieldsDesc: {
      with_access_restrictions:
        "Afficher les tronçons d'un itinéraire fermés ou réglementés, avec leur icône d'avertissement.",
      with_directions_control: "Laisser imprimer les indications du parcours.",
      with_download_control: "Laisser télécharger l'itinéraire.",
      with_navigation_control: "Afficher les boutons de zoom et la boussole.",
      with_overlays_control:
        "Laisser déplacer les calques dans le passé ou le futur avec le curseur temporel.",
      with_preferences_control: "Laisser changer les unités, le thème et le terrain.",
      with_profile_analysis: "Afficher l'analyse de surface et de type de voie.",
      with_profile_characteristics:
        "Afficher les chiffres clés de l'itinéraire, comme la distance et le dénivelé.",
      with_profile_elevation: "Afficher le graphique d'altitude.",
      with_profile_pace_control:
        "Laisser saisir sa propre allure et lire l'itinéraire recalculé pour elle.",
      with_streetview_control: "Afficher le pegman Street View pour entrer dans les panoramas.",
    },
    gated: {
      noKey: {
        description: "Sélectionnez ou créez une clé publiable pour copier le code d'intégration.",
        title: "Sélectionnez une clé publiable",
      },
    },
    itinerary: {
      pickerDescription:
        "Un tableau présente un seul itinéraire. Choisissez lequel des itinéraires de cette collection il affiche.",
      pickerEmpty: "Cette collection ne contient encore aucun itinéraire.",
      pickerLabel: "Itinéraire",
      pickerPlaceholder: "Choisir un itinéraire",
    },
    key: {
      createCta: "Créer une clé publiable",
      description: "La clé qui autorise la Publication de cartes sur votre site.",
      empty:
        "Aucune clé publiable disponible. Demandez à un administrateur de l'organisation d'en créer une avec la portée Publication de cartes.",
      label: "Clé publiable",
      placeholder: "Choisir une clé",
      sessionToken:
        "Cette organisation exige un jeton de session pour la Publication de cartes. Le script du code d'intégration en demande un à votre page chaque fois que l'intégration en a besoin\u00a0: indiquez-y l'adresse de votre serveur qui génère un jeton avec une clé secrète. Ou assouplissez l'exigence dans les paramètres de sécurité.",
      sessionTokenLink: "Paramètres de sécurité",
      sessionTokenTable:
        "Cette organisation exige un jeton de session pour la Publication de cartes. Le code en demande un à votre propre serveur et le renouvelle\u00a0: indiquez-y l'adresse de votre serveur qui génère un jeton avec une clé secrète. Ou assouplissez l'exigence dans les paramètres de sécurité.",
    },
    notEmbeddable:
      "Cet itinéraire ne peut pas être intégré. Seuls les itinéraires appartenant à une organisation peuvent être intégrés dans un site.",
    notEmbeddableCollection:
      "Cette collection ne peut pas être intégrée. Seules les collections appartenant à une organisation peuvent être intégrées dans un site.",
    notOffered:
      "Les intégrations se configurent dans l'application web Mountaya. Ce studio ne peut ni en prévisualiser ni en créer.",
    options: {
      terrainVariant: {
        dark: "Nuit",
        light: "Jour",
      },
      theme: {
        dark: "Sombre",
        light: "Clair",
      },
    },
    overlaysOther: "Autres",
    preview: {
      loadFailed: "L'itinéraire publié n'a pas pu être chargé. Rechargez la page et réessayez.",
      title: (name: string): string => `Aperçu de ${name}`,
    },
    reset: {
      columns: {
        description: "Afficher de nouveau les colonnes par défaut du tableau.",
        title: "Rétablir les colonnes",
      },
      defaultView: {
        description: "Effacer la vue par défaut et ouvrir sur l'itinéraire.",
        title: "Rétablir la vue par défaut",
      },
      section: {
        description: "Rétablir les valeurs par défaut de l'organisation.",
        title: "Rétablir la section",
      },
    },
    /** Names the control or controls to turn on first, so the tooltip is an instruction. */
    requiresField: (fields: string): string =>
      `Activez d'abord ${fields}. Cet élément s'affiche à côté.`,
    /**
     * Joins the controls named in requiresField, so the sentence reads as one list.
     */
    requiresFieldSeparator: " et ",
    safetyRestricted:
      "Votre organisation a désactivé cette fonctionnalité pour la Publication de cartes. Modifiez-la dans vos paramètres de sécurité.",
    // French counts zero and one as singular.
    sectionChanges: (count: number): string =>
      count <= 1
        ? `${count} changement par rapport aux valeurs par défaut`
        : `${count} changements par rapport aux valeurs par défaut`,
    sectionHelp: {
      appearance: "La langue, les unités et l'aspect avec lesquels la carte s'ouvre.",
      appearanceTable: "La langue et les unités dans lesquelles le tableau est rédigé.",
      code: "Ce dont un site a besoin pour afficher cette carte.",
      codeTable: "Ce dont une application React a besoin pour afficher ce tableau.",
      columns: "Ce que le tableau indique pour chaque ligne.",
      controls: "Les boutons proposés aux visiteurs sur la carte.",
      general: "Qui peut intégrer cet itinéraire, et avec quoi il s'affiche.",
      generalCollection: "Lequel des itinéraires de cette collection le tableau présente.",
      layers: "Les terrains et les calques entre lesquels les visiteurs peuvent basculer.",
      profile: "Ce qu'affiche le panneau sous la carte.",
    },
    sections: {
      appearance: "Apparence",
      code: "Code",
      collection: "Collection",
      columns: "Colonnes",
      controls: "Contrôles de la carte",
      defaultView: "Vue par défaut",
      general: "Général",
      layers: "Calques",
      profile: "Panneau de profil",
    },
    sectionsLabel: "Sections de l'intégration",
    stageLabel: "Aperçu",
    status: {
      map: "Une iframe\u00a0: collez-la là où la carte doit apparaître.",
      noLiveSite:
        "Cette carte intégrée ne se charge encore sur aucun site en ligne\u00a0: voir Code.",
      noSite: "Cette carte intégrée ne se charge sur aucun de vos sites\u00a0: voir Code.",
      table: "Un composant React\u00a0: les étapes d'installation sont sous Code.",
      tableNoLiveSite:
        "Aucun site en ligne ne peut encore utiliser votre clé publiable\u00a0: voir Code.",
      tableNoSite: "Aucun site ne peut encore utiliser votre clé publiable\u00a0: voir Code.",
      unpublished: "Publiez cet itinéraire pour l'intégrer.",
    },
    targetLoadFailed:
      "Le chargement a échoué, l'intégration n'est donc pas encore possible. Rechargez la page et réessayez.",
    title: "Intégrer sur mon site",
  },
  export: {
    description: "Choisissez un format pour télécharger cet itinéraire.",
    descriptionSegment: "Choisissez un format pour télécharger ce segment.",
    download: (format: string): string => `Télécharger en ${format}`,
    error: "L'export n'a pas pu être téléchargé. Veuillez réessayer.",
    errorTitle: "Échec de l'export",
    filenameLabel: "Vous obtiendrez",
    format: {
      csv: "CSV",
      fit: "FIT",
      geojson: "GeoJSON",
      gpx: "GPX",
      kml: "KML",
      kmz: "KMZ",
      tcx: "TCX",
    },
    formatHint: {
      csv: "Tableau de coordonnées pour tableurs et analyse.",
      fit: "Format natif des appareils Garmin, Coros, Wahoo et Whoop.",
      geojson: "Données cartographiques ouvertes pour SIG et cartes web.",
      gpx: "Trace GPS pour montres et applis comme Garmin ou Strava.",
      kml: "Google Earth, Maps et les logiciels cartographiques.",
      kmz: "Fichier Google Earth compressé, plus léger à partager.",
      tcx: "Entraînement pour Garmin Connect, Strava et TrainingPeaks.",
    },
    formatLabel: "Format",
    recommendedBadge: "Le plus compatible",
    segmentUnpublished:
      "Ce segment ne figure pas encore dans l'itinéraire publié. Publiez de nouveau l'itinéraire pour le télécharger.",
    scope: {
      label: "À télécharger",
      whole: "Itinéraire complet",
    },
    title: "Télécharger l'itinéraire",
    titleSegment: "Télécharger le segment",
    variant: {
      activity: "Activité",
      course: "Parcours",
    },
    variantHint: {
      activity: "Une séance terminée à envoyer sur Garmin Connect ou Strava.",
      course: "Un parcours planifié que votre appareil guide virage par virage.",
    },
    variantLabel: "Type de fichier",
  },
  failure: {
    canceled: "Cette opération a été annulée avant la fin.",
    "capability-denied": "Vous n'avez pas accès à cette action.",
    "collab-locked": "Quelqu'un d'autre modifie ceci en ce moment.",
    "confirmation-denied": "Vous avez annulé cette action.",
    "confirmation-timeout": "La confirmation a expiré avant d'obtenir une réponse.",
    conflict: "Ceci a changé depuis son ouverture. Rechargez et réessayez.",
    createInProgress:
      "Un itinéraire est en cours de création. Réessayez une fois qu'il est ouvert.",
    "draft-open": "Enregistrez ou abandonnez d'abord la proposition en cours.",
    "edit-in-progress": "Terminez ou annulez d'abord votre édition en cours.",
    forbidden: "Vous n'avez pas l'autorisation de faire cela.",
    generic: "Une erreur s'est produite. Veuillez réessayer.",
    internal: "Une erreur s'est produite. Veuillez réessayer.",
    "invalid-input": "Certains champs sont invalides. Vérifiez-les et réessayez.",
    "limit-reached": "Vous avez atteint une limite.",
    "no-api": "Le studio n'est pas connecté à votre compte. Rechargez la page et réessayez.",
    "no-map": "La carte n'est pas encore prête. Réessayez dans un instant.",
    "no-session": "Ce n'est plus ouvert. Rouvrez-le et réessayez.",
    "not-found": "Cet élément n'existe plus.",
    "rate-limited": "Trop de requêtes. Patientez un instant et réessayez.",
    "split-on-end":
      "Ce point est tout au début ou tout à la fin du segment. Visez plus loin sur son tracé.",
    "split-too-far": "Vous avez cliqué trop loin du segment. Cliquez sur son tracé.",
    timeout: "Cette opération a été trop longue. Réessayez sur une portion plus courte.",
    unavailable: "Ce n'est pas disponible sur cet appareil ou dans ce navigateur.",
    "unknown-tool": "Cette action n'est pas disponible.",
    "upgrade-required": "Cette action ne fait pas partie de votre contrat.",
    writeMade:
      "Cet élément a été enregistré, mais le studio n'a pas pu le relire. Rechargez pour le voir.",
    writeRunning:
      "Cet élément est encore en cours d'enregistrement. Rechargez dans un instant pour le voir, plutôt que de l'enregistrer à nouveau.",
  },
  formError: {
    canceled: "Cette opération a été annulée avant la fin.",
    "capability-denied": "Vous n'avez pas accès à cette action.",
    "collab-locked": "Quelqu'un d'autre modifie ceci en ce moment.",
    collection: {
      conflict: "Une autre collection porte déjà ce nom. Choisissez-en un autre.",
    },
    "confirmation-denied": "Vous avez annulé cette action.",
    "confirmation-timeout": "La confirmation a expiré avant d'obtenir une réponse.",
    conflict: "Ceci a changé depuis son ouverture. Rechargez et réessayez.",
    createInProgress:
      "Un itinéraire est en cours de création. Réessayez une fois qu'il est ouvert.",
    "draft-open": "Enregistrez ou abandonnez d'abord la proposition en cours.",
    "edit-in-progress": "Terminez ou annulez d'abord votre édition en cours.",
    forbidden: "Vous n'avez pas l'autorisation de faire cela.",
    generic: "Une erreur s'est produite. Veuillez réessayer.",
    internal: "Une erreur s'est produite. Veuillez réessayer.",
    "invalid-input": "Certains champs sont invalides. Vérifiez-les et réessayez.",
    itinerary: {
      conflict: "Un autre itinéraire porte déjà ce nom. Choisissez-en un autre.",
    },
    "limit-reached": "Vous avez atteint une limite.",
    "no-api": "Le studio n'est pas connecté à votre compte. Rechargez la page et réessayez.",
    "no-map": "La carte n'est pas encore prête. Réessayez dans un instant.",
    "no-session": "Ce n'est plus ouvert. Rouvrez-le et réessayez.",
    "not-found": "Cet élément n'existe plus.",
    organization: {
      conflict: "Cette organisation a changé depuis son ouverture. Rechargez et réessayez.",
    },
    "rate-limited": "Trop de requêtes. Patientez un instant et réessayez.",
    "split-on-end":
      "Ce point est tout au début ou tout à la fin du segment. Visez plus loin sur son tracé.",
    "split-too-far": "Vous avez cliqué trop loin du segment. Cliquez sur son tracé.",
    timeout: "Cette opération a été trop longue. Réessayez sur une portion plus courte.",
    unavailable: "Ce n'est pas disponible sur cet appareil ou dans ce navigateur.",
    "unknown-tool": "Cette action n'est pas disponible.",
    "upgrade-required": "Cette action ne fait pas partie de votre contrat.",
    writeMade:
      "Cet élément a été enregistré, mais le studio n'a pas pu le relire. Rechargez pour le voir.",
    writeRunning:
      "Cet élément est encore en cours d'enregistrement. Rechargez dans un instant pour le voir, plutôt que de l'enregistrer à nouveau.",
    zone: {
      conflict: "Une autre zone porte déjà ce nom. Choisissez-en un autre.",
    },
  },
  geolocate: {
    deniedNote:
      "Votre navigateur bloque l'accès à la position. Ouvrez les paramètres du site pour l'activer.",
    enable: "Partager la position",
    modalDescription: "Votre position centre la carte et affiche les itinéraires proches.",
    modalTitle: "Partager votre position",
  },
  import: {
    dropzone: {
      blockedActivity: "Choisissez d'abord une activité",
      blockedLimit: "Vous avez atteint la limite d'itinéraires",
      hint: (formats: string, size: number): string => `${formats} · jusqu’à ${size} Mo`,
      idle: "Déposez une trace ou cliquez",
      rejected: (formats: string, size: number): string =>
        `Ce fichier ne peut pas être importé. Utilisez un fichier ${formats} de moins de ${size} Mo.`,
      timeout:
        "L’analyse de cette trace a été trop longue. Essayez la granularité en segment unique, ou découpez le fichier en traces plus courtes.",
    },
    education: {
      editTitle:
        "La distance et le dénivelé sont mesurés sur le sentier, et chaque segment reste modifiable",
      matchTitle:
        "Nous l'alignons sur le vrai réseau de sentiers\u00a0: une trace qui dérive retrouve le chemin",
      readTitle: "Nous lisons votre trace et son dénivelé",
      title: "Ce qui va se passer",
    },
    fileLabel: "Fichier",
    guide: {
      comparison: {
        fewPointsAlt:
          "La même montée alignée sur les sentiers, avec deux gros points déplaçables aux extrémités du tronçon.",
        fewPointsCaption: "Aligné\u00a0: quelques points à déplacer",
        manyPointsAlt:
          "La même montée enregistrée, dessinée comme une chaîne ininterrompue de centaines de points minuscules, assez dense pour masquer la ligne en dessous.",
        manyPointsCaption: "Enregistré\u00a0: des milliers de points",
        matchedAlt:
          "Le même versant, avec un itinéraire aligné sur le chemin cartographié qui suit proprement la montée.",
        matchedCaption: "Aligné sur les sentiers",
        recordedAlt:
          "Un versant où la trace GPS brute zigzague hors du chemin cartographié et coupe les virages de la montée.",
        recordedCaption: "Votre enregistrement",
      },
      description:
        "Ce que l'alignement d'une trace enregistrée sur le réseau de sentiers vous apporte, et quand garder l'enregistrement.",
      editableBody:
        "Un segment aligné ne porte que quelques points. Déplacez-en un et l'itinéraire suit à nouveau les sentiers jusqu'à lui\u00a0: des dizaines de kilomètres remodelés en deux minutes. Le même tronçon en trace brute en compte des milliers, une ligne que l'on peut conserver, mais que personne ne modifie à la main.",
      editableTitle: "Un itinéraire réellement modifiable",
      exactBody:
        "Hors sentier, sur un terrain que le réseau ne couvre pas, ou pour un enregistrement à préserver tel quel. Ces parties restent sur votre ligne automatiquement lorsque le routage ne peut pas la suivre.",
      exactTitle: "Quand garder votre enregistrement",
      precisionBody:
        "Une trace GPS dérive et coupe les virages. L'aligner sur le réseau de sentiers remet l'itinéraire sur le chemin qui existe\u00a0: un lacet redevient un lacet.",
      precisionTitle: "Un tracé plus précis",
      title: "Tracé de l'itinéraire",
      trigger: "Ce que fait l'alignement",
      yourFile: "Sur votre fichier",
      yourFileMatched: (count: number, total: number): string =>
        count <= 1
          ? `${count} segment sur ${total} a pu être aligné sur le réseau de sentiers.`
          : `${count} segments sur ${total} ont pu être alignés sur le réseau de sentiers.`,
    },
    legend: {
      chosen: "Trait plein\u00a0: ce qui sera créé",
      other: "Tirets\u00a0: l'option non retenue",
      title: "Légende",
    },
    providers: {
      fit: "FIT",
      geojson: "GeoJSON",
      gpx: "GPX",
      kml: "KML",
      kmz: "KMZ",
      tcx: "TCX",
    },
    reason: {
      directionsUnsupported: "Cette activité ne peut pas être routée.",
      offTrail: "Le routage a quitté votre trace ici.",
      routeDeviates: "Le routage diffère de votre trace ici.",
      routeFailed: "Non routable pour cette activité.",
    },
    review: {
      unroutableDetail: (count: number): string =>
        count <= 1
          ? "Aucun réseau de sentiers ne le couvre, il conserve donc votre enregistrement."
          : "Aucun réseau de sentiers ne les couvre, ils conservent donc votre enregistrement.",
      unroutableTitle: (count: number): string =>
        count <= 1
          ? `${count} segment ne peut pas être routé`
          : `${count} segments ne peuvent pas être routés`,
      warningsTitle: "À noter",
    },
    segmentMode: {
      exactTooltip: "Garder la trace exacte",
      snapTooltip: "Aligner sur les sentiers",
    },
    warning: {
      trackEmpty: "Une trace de ce fichier ne contenait rien d'exploitable et a été ignorée.",
      waypointsTruncated:
        "Ce fichier contenait plus de 5 000 emplacements. Seuls les 5 000 premiers ont été conservés.",
    },
  },
  itineraryActions: {
    collections: "Gérer les collections",
    delete: "Supprimer",
    directions: "Imprimer les indications",
    duplicate: "Dupliquer",
    embedInWebsite: "Intégrer sur mon site",
    export: "Télécharger",
    exportAsVideo: "Exporter en vidéo",
    exportAsVideoPersonalHint:
      "Cet itinéraire est personnel. Seuls les itinéraires d'une organisation peuvent être exportés en vidéo.",
    exportDisabledHint: "Ajoutez un segment pour exporter.",
    menu: "Actions de l'itinéraire",
    personalScopeHint:
      "Cet itinéraire est personnel. Seuls les itinéraires d'une organisation peuvent être publiés, téléchargés ou partagés.",
    rename: "Renommer",
    share: "Partager",
  },
  itineraryForm: {
    activityGuide: {
      activity: {
        "backcountry-skiing": "Descentes hors-piste",
        "cross-country-skiing": "Pistes nordiques damées",
        "gravel-bike": "Routes et pistes à revêtement mixte",
        "hiking-and-trail": "Sentiers balisés et chemins",
        "mountain-bike": "Sentiers et singletracks",
        "professional-trail": "Hors sentier, terrain non cartographié",
        "road-cycling": "Routes revêtues et pistes cyclables",
        running: "Routes, parcs et chemins",
        "ski-touring": "Montées et descentes hors-piste",
        "snowshoe-walking": "Sentiers enneigés et pentes douces",
      },
      description:
        "Chaque activité calcule ses itinéraires à sa façon. Choisissez celle qui correspond à votre terrain.",
      detail: {
        "backcountry-skiing":
          "Faces ouvertes et raides, sans ligne tracée. Vous dessinez la descente vous-même, virage après virage.",
        "cross-country-skiing": "Pistes nordiques damées, en station ou dans la vallée.",
        "hiking-and-trail":
          "Sentiers balisés et cartographiés. Placez vos points, l'itinéraire suit les chemins.",
        "professional-trail":
          "Aucun sentier à suivre\u00a0? Placez vos points où vous voulez, vous obtenez quand même un itinéraire. Pensé pour les guides, les traceurs et les organisateurs de course.",
        running:
          "Route et parcs, au plus direct entre vos points. Pour le trail, choisissez Randonnée et trail.",
        "ski-touring":
          "Montées vers les cols et les sommets, loin des sentiers balisés. Calculez les portions sur sentier, tracez le reste vous-même.",
        "snowshoe-walking":
          "Marche hivernale sur neige damée et pentes douces, avec la liberté de sortir du sentier.",
      },
      title: "Comment fonctionnent les activités",
      trigger: "Comment ça marche",
    },
    activityLabel: "Activité",
    activityLocked:
      "L’activité détermine le calcul d’itinéraire et les recommandations. Elle ne peut pas être modifiée après la création.",
    activityPlaceholder: "Choisissez une activité",
    capability: {
      freeline: {
        gloss: "vous tracez la ligne",
        label: "Tracé libre",
        supported: "Vous pouvez tracer ses segments à la main.",
        unsupported:
          "Pas de tracé à la main ici\u00a0: ses itinéraires suivent toujours les chemins.",
      },
      routing: {
        gloss: "nous trouvons les sentiers",
        label: "Routage auto",
        supported: "Les itinéraires suivent les chemins que cette activité peut emprunter.",
        unsupported: "Pas de calcul automatique ici\u00a0: tracez ses segments à la main.",
      },
      zone: {
        gloss: "jusqu'où vous pouvez aller",
        label: "Accessibilité",
        supported: "Vous pouvez voir jusqu'où vous iriez depuis un point.",
        unsupported: "Pas ici\u00a0: il faut une activité que nous savons calculer.",
      },
    },
    collectionAttachWarning: (count: number): string =>
      count <= 1
        ? `L’itinéraire a été créé, mais il n’a pas pu être ajouté à ${count} collection.`
        : `L’itinéraire a été créé, mais il n’a pas pu être ajouté à ${count} collections.`,
    collectionsSelect: {
      create: (name: string): string => `Créer « ${name} »`,
      createIncomplete:
        "La collection a été créée, mais rien n'y a été classé. Ouvrez-la depuis la barre latérale pour l'y ajouter.",
      label: "Collections",
      more: (count: number): string => `+${count} de plus`,
      nothingFound: "Aucune collection",
      placeholder: "Ajouter à une collection",
    },
    create: "Créer et tracer sur la carte",
    createDraft: "Créer l'itinéraire",
    createFailed: "Cet itinéraire n'a pas pu être créé.",
    createFromSuggestion: "Créer l'itinéraire",
    /**
     * A generated name, the noun first and the adjective after it, agreed with the noun: "Crête
     * Dorée", "Sommet Doré". The gender of each noun and the feminine of each adjective are
     * {@link NAME_NOUNS}' and {@link NAME_ADJECTIVES}'. A word neither holds is written as it
     * was given, so an override of a bank whose words need agreeing overrides this beside it.
     */
    friendlyName: (adjective: string, noun: string): string => {
      const gender = NAME_NOUNS.find((entry) => entry.word === noun)?.gender ?? "masculine";
      const forms = NAME_ADJECTIVES.find((entry) => entry.masculine === adjective);

      return `${noun} ${forms?.[gender] ?? adjective}`;
    },
    limit: {
      guard: (limit: number): string => `Vous avez atteint la limite de ${limit} itinéraires.`,
    },
    nameAdjectives: NAME_ADJECTIVES.map((entry) => entry.masculine),
    nameError: "Le nom doit comporter entre 2 et 30 caractères.",
    nameLabel: "Nom",
    nameNouns: NAME_NOUNS.map((entry) => entry.word),
    previewPending: "Mise à jour des segments selon vos modifications…",
  },
  layers: {
    baseMapLocked: "Terminez l'édition du segment pour changer de terrain.",
    overlaysWithheld:
      "Les surcouches, les enrichissements et l'heure font partie de Map Studio. Passez à une organisation dont le contrat l'inclut pour les utiliser.",
    sections: {
      enrichment: "Enrichissement",
      overlays: "Surcouches",
      terrain: "Terrain",
    },
    timestamp: {
      relative: {
        now: "Maintenant",
      },
    },
    timestampHint: "Choisissez l'heure des calques et des zones temporelles.",
    timestampKeyboard: "Utilisez ← → pour ajuster heure par heure.",
    timestampLabel: "Heure",
    timestampMinus2d: "-2 j",
    timestampNote: "Heures dans votre fuseau horaire local.",
    timestampNow: "Maintenant",
    timestampPlus2d: "+2 j",
    timestampPlus5d: "+5 j",
    timestampUnavailable:
      "L'heure actuelle n'a pas pu être lue, l'heure ne peut donc pas être modifiée.",
    title: "Calques",
  },
  manageCollections: {
    create: {
      action: "Créer une nouvelle collection",
      descriptionLabel: "Description",
      descriptionMax: "La description ne doit pas dépasser 100 caractères.",
      incomplete:
        "La collection a été créée, mais rien n'y a été classé. Ouvrez-la depuis la barre latérale pour l'y ajouter.",
      nameLabel: "Nom",
      nameLength: "Le nom doit comporter entre 2 et 30 caractères.",
      scopeError:
        "Impossible de déterminer à quelle organisation cet élément appartient\u00a0: il n'y a donc nulle part où créer une collection. Rechargez la page et réessayez.",
      scopePending: "Chargement de l'organisation à laquelle cet élément appartient.",
      submit: (resource: string): string => `Créer la collection et ajouter ${resource}`,
    },
    description:
      "Choisissez les collections auxquelles cet itinéraire appartient. Seules les collections de la même organisation sont proposées, car une collection ne contient que les itinéraires et les zones de cette organisation.",
    descriptionZone:
      "Choisissez les collections auxquelles cette zone appartient. Seules les collections de la même organisation sont proposées, car une collection ne contient que les itinéraires et les zones de cette organisation.",
    empty:
      "Aucune collection ici pour l'instant. Une collection ne contient que les itinéraires et les zones de la même organisation.",
    emptyHint: "Utilisez « Créer une nouvelle collection » pour ajouter la première.",
    emptyNoWritable:
      "Toutes les collections ici sont en lecture seule pour vous. Y classer un itinéraire ou une zone demande un rôle en écriture dans l'organisation qui les possède.",
    error: "Échec du chargement de vos collections.",
    resource: {
      itinerary: "l'itinéraire",
      zone: "la zone",
    },
    retry: "Réessayer",
    title: "Gérer les collections",
  },
  maneuver: {
    continue: (name: string): string => `Continuez sur ${name}`,
    continuePlain: "Continuez tout droit",
    depart: (name: string): string => `Partez sur ${name}`,
    departPlain: "Partez",
    "enter-roundabout": (name: string): string => `Entrez dans le rond-point sur ${name}`,
    "enter-roundaboutPlain": "Entrez dans le rond-point",
    "exit-roundabout": (name: string): string => `Sortez du rond-point sur ${name}`,
    "exit-roundaboutPlain": "Sortez du rond-point",
    goal: (name: string): string => `Arrivez à destination sur ${name}`,
    goalPlain: "Arrivez à destination",
    "keep-left": (name: string): string => `Restez à gauche sur ${name}`,
    "keep-leftPlain": "Restez à gauche",
    "keep-right": (name: string): string => `Restez à droite sur ${name}`,
    "keep-rightPlain": "Restez à droite",
    roundaboutExit: (exit: number, name: string): string =>
      `Au rond-point, prenez la sortie ${exit} sur ${name}`,
    roundaboutExitPlain: (exit: number): string => `Au rond-point, prenez la sortie ${exit}`,
    "sharp-left": (name: string): string => `Tournez fortement à gauche sur ${name}`,
    "sharp-leftPlain": "Tournez fortement à gauche",
    "sharp-right": (name: string): string => `Tournez fortement à droite sur ${name}`,
    "sharp-rightPlain": "Tournez fortement à droite",
    "slight-left": (name: string): string => `Serrez à gauche sur ${name}`,
    "slight-leftPlain": "Serrez à gauche",
    "slight-right": (name: string): string => `Serrez à droite sur ${name}`,
    "slight-rightPlain": "Serrez à droite",
    "turn-left": (name: string): string => `Tournez à gauche sur ${name}`,
    "turn-leftPlain": "Tournez à gauche",
    "turn-right": (name: string): string => `Tournez à droite sur ${name}`,
    "turn-rightPlain": "Tournez à droite",
    unknown: (name: string): string => `Continuez sur ${name}`,
    unknownPlain: "Continuez",
    uturn: (name: string): string => `Faites demi-tour sur ${name}`,
    uturnPlain: "Faites demi-tour",
    waypoint: (name: string): string => `Passez par ${name}`,
    waypointPlain: "Passez par l'emplacement",
  },
  map: {
    ariaLabel: "Carte interactive",
  },
  newCollection: {
    create: "Créer la collection",
    descriptionLabel: "Description",
    nameError: "Le nom doit comporter entre 2 et 30 caractères.",
    nameLabel: "Nom",
    namePlaceholder: "Ma collection",
    subtitle:
      "Une collection regroupe les itinéraires et les zones d'une même organisation, et chaque membre de cette organisation la voit. Une collection dans votre espace personnel n'appartient qu'à vous.",
    title: "Créer une collection",
  },
  placeEditor: {
    moveBlocked: "Enregistrez ou annulez pour passer à un autre emplacement.",
    summarySection: "Résumé de l'emplacement",
  },
  organizationScope: {
    personalCaption: "Votre espace personnel",
    roles: {
      admin: "Administrateur",
      contributor: "Contributeur",
      owner: "Propriétaire",
      viewer: "Lecteur",
    },
  },
  organizationSelect: {
    helpDescription:
      "Garde vos cartes privées au sein de votre organisation. Le copilote, la collaboration en temps réel et la Publication de cartes fonctionnent sur les itinéraires d'une organisation.",
    helpTitle: "Créez dans votre organisation",
    label: "Organisation",
  },
  panelError: {
    retry: "Recharger le panneau",
    title: "Ce panneau a rencontré un problème.",
  },
  preferences: {
    language: "Langue",
    length: "Distance",
    pace: "Rythme de déplacement",
    slope: "Pente",
    temperature: "Température",
    title: "Préférences",
    units: {
      celsius: {
        name: "Celsius",
        symbol: "°C",
      },
      degrees: {
        name: "Degrés",
        symbol: "°",
      },
      fahrenheit: {
        name: "Fahrenheit",
        symbol: "°F",
      },
      imperial: {
        name: "Impérial",
        symbol: "mi · ft",
      },
      metric: {
        name: "Métrique",
        symbol: "km · m",
      },
      percentage: {
        name: "Pourcentage",
        symbol: "%",
      },
      perDistance: {
        name: "Allure",
        symbol: "min/km",
        symbolImperial: "min/mi",
      },
      perTime: {
        name: "Vitesse",
        symbol: "km/h",
        symbolImperial: "mph",
      },
    },
  },
  privacy: {
    collection: {
      privateHint:
        "Seuls les membres de votre organisation peuvent voir ou modifier cette collection. Son adresse seule n'ouvre rien pour les autres\u00a0: pour qu'une personne extérieure à votre organisation puisse la consulter, partagez un lien depuis le menu de la collection. Une collection personnelle n'appartient qu'à vous et n'a pas de lien de partage\u00a0: les liens de partage appartiennent aux organisations. Dans la Publication de cartes et les Tile et Data API, une clé publiable ne peut jamais la découvrir\u00a0: elle reste absente de toute liste et de toute recherche. La clé de votre propre organisation l'affiche en revanche par son identifiant, ce qui vous permet de l'intégrer sur votre site, et aucune clé d'une autre organisation n'y accède.",
      publicHint:
        "Une collection publique peut être servie par une clé publiable\u00a0: la Publication de cartes et les Tile et Data API peuvent donc l'afficher à des visiteurs anonymes sur votre site. Elle n'est pas repérable\u00a0: elle n'apparaît jamais dans la bibliothèque ou la recherche d'une autre organisation, et la modification nécessite toujours un rôle d'écriture dans votre organisation. Pour l'envoyer à une seule personne, partagez plutôt un lien. Cela fonctionne que la collection soit privée ou publique. Les liens de partage appartiennent aux organisations\u00a0: une collection personnelle n'en a pas.",
    },
    confirm: {
      toPrivate: {
        acknowledge:
          "Je comprends que les autres organisations perdront l'accès à la Publication de cartes.",
        body: "Rendre cet itinéraire privé\u00a0? Seule votre organisation pourra l'intégrer. Toute autre organisation qui l'intègre aujourd'hui, avec une clé publiable, perdra l'accès, et ses intégrations cesseront de le charger.",
        confirm: "Rendre privé",
        title: "Rendre l'itinéraire privé",
      },
      toPublic: {
        acknowledge: "Je comprends que toute organisation disposant d'une clé pourra l'intégrer.",
        body: "Rendre cet itinéraire public\u00a0? Toute organisation disposant d'une clé publiable pourra l'intégrer dans son propre site, et n'importe qui disposant du lien pourra le voir. Il reste hors des bibliothèques et de la recherche des autres organisations.",
        confirm: "Rendre public",
        title: "Rendre l'itinéraire public",
      },
    },
    embedScope: "Enregistré sur l'itinéraire et appliqué à toutes ses intégrations",
    helpLabel: "À propos de la visibilité",
    itinerary: {
      privateHint:
        "Seuls les membres de votre organisation peuvent voir ou modifier cet itinéraire. Un itinéraire personnel n'appartient qu'à vous. Aucune autre organisation ne peut l'ouvrir, même avec le lien. Dans la Publication de cartes et les Tile et Data API, une clé publiable ne peut jamais le découvrir\u00a0: il reste absent de toute liste et de toute recherche. La clé de votre propre organisation l'affiche en revanche par son identifiant, ce qui vous permet de l'intégrer sur votre site, et aucune clé d'une autre organisation n'y accède.",
      publicHint:
        "Un itinéraire public peut être servi par une clé publiable\u00a0: la Publication de cartes et les Tile et Data API peuvent donc l'afficher à des visiteurs anonymes sur votre site. Toute personne disposant de son adresse peut l'ouvrir en lecture seule, depuis n'importe quelle organisation. Il n'est pas repérable\u00a0: il n'apparaît jamais dans la bibliothèque ou la recherche d'une autre organisation, et la modification nécessite toujours un rôle d'écriture dans votre organisation. Pour l'envoyer à une seule personne, partagez plutôt un lien. Cela fonctionne que l'itinéraire soit privé ou public.",
    },
    label: "Visibilité",
    private: "Privé",
    public: "Public",
    zone: {
      confirm: {
        toPrivate: {
          acknowledge:
            "Je comprends que les intégrations de collection cesseront d'afficher cette zone.",
          body: "Rendre cette zone privée\u00a0? Elle est retirée immédiatement de toute intégration de collection, de toute liste et de toute recherche qu'une clé publiable consulte, qu'elle soit publiée ou non. Un lien de partage vers une collection qui la contient affiche toujours sa version publiée.",
          confirm: "Rendre privée",
          title: "Rendre la zone privée",
        },
        toPublic: {
          acknowledge:
            "Je comprends que des visiteurs anonymes verront cette zone une fois qu'elle sera publiée.",
          body: "Rendre cette zone publique\u00a0? Une clé publiable pourra servir sa version publiée\u00a0: une intégration de collection qui la contient l'affiche, et les Tile et Data API l'affichent à des visiteurs anonymes. Toute personne disposant de son adresse peut l'ouvrir en lecture seule. Elle reste absente de la bibliothèque et de la recherche des autres organisations.",
          confirm: "Rendre publique",
          title: "Rendre la zone publique",
        },
      },
      privateHint:
        "Seuls les membres de votre organisation peuvent voir ou modifier cette zone. Une zone personnelle n'appartient qu'à vous. Une clé publiable ne la découvre jamais\u00a0: les intégrations de collection, les listes et la recherche la laissent de côté, qu'elle soit publiée ou non. La clé de votre propre organisation lit toutefois sa version publiée par son identifiant, et un lien de partage vers une collection qui la contient affiche cette version. Aucune clé d'une autre organisation n'y accède.",
      publicHint:
        "Une fois publiée, une zone publique peut être servie par une clé publiable\u00a0: une intégration de collection qui la contient l'affiche, lorsque votre organisation affiche les zones des collections, et les Tile et Data API l'affichent à des visiteurs anonymes sur votre site. Toute personne disposant de son adresse peut l'ouvrir en lecture seule, depuis n'importe quelle organisation. Elle n'est pas repérable\u00a0: elle n'apparaît jamais dans la bibliothèque ou la recherche d'une autre organisation, et la modification nécessite toujours un rôle d'écriture dans votre organisation. Une zone n'a pas de lien propre. Pour la montrer à quelqu'un hors de votre organisation, partagez le lien d'une collection qui la contient.",
      scope: "Enregistré sur la zone dès que vous confirmez, indépendamment du bouton Enregistrer.",
    },
  },
  profile: {
    altitude: "Altitude",
    ascent: "Dénivelé +",
    aspect: "Orientation",
    aspectName: {
      E: "Est",
      N: "Nord",
      NE: "Nord-Est",
      NW: "Nord-Ouest",
      S: "Sud",
      SE: "Sud-Est",
      SW: "Sud-Ouest",
      W: "Ouest",
    },
    /** A profile band's tooltip: its label, then its share of the itinerary. */
    bandShare: (label: string, percent: string): string => `${label}\u00a0: ${percent}`,
    descent: "Dénivelé -",
    distance: "Distance",
    duration: "Durée",
    durationPartial: "Durée (partielle)",
    // The invitation the profile shows while a segment is being authored and nothing has been
    // drawn yet. It is not `empty` below, which is a finished route that carries no altitude:
    // this one is a route that does not exist yet, and its answer is an action rather than a
    // fact.
    draw: {
      description: "Placez vos premiers points sur la carte pour voir ici montées et descentes.",
      title: "Votre profil altimétrique commence ici",
    },
    pending: "Tracé du profil altimétrique\u2026",
    progress: "Progression",
    sheet: {
      handle: "Redimensionner le profil altimétrique",
    },
    slope: "Pente",
    /**
     * The pace field's placeholder: the pace the AUTHOR recorded, which the figures beside it show
     * while the field is empty.
     */
    paceAuthorPlaceholder: (value: string): string => `${value} (allure de l'auteur)`,
    paceUseAuthor: "Utiliser l'allure de l'auteur",
    speed: "Vitesse",
    surface: {
      asphalt: "Asphalte",
      cobblestone: "Pavés ronds",
      "compacted-gravel": "Gravier compacté",
      concrete: "Béton",
      dirt: "Terre",
      "fine-gravel": "Gravier fin",
      grass: "Herbe",
      "grass-paver": "Dalle-gazon",
      gravel: "Gravier",
      ground: "Sol",
      ice: "Glace",
      metal: "Métal",
      paved: "Revêtu",
      "paving-stones": "Pavés",
      sand: "Sable",
      unknown: "Inconnu",
      unpaved: "Non revêtu",
      wood: "Bois",
      woodchips: "Copeaux de bois",
    },
    surfaceLabel: "Surface",
    trailDifficultyLabel: "Difficulté",
    trailDifficultyShort: {
      "alpine-hiking": "T4",
      "demanding-alpine-hiking": "T5",
      "demanding-mountain-hiking": "T3",
      "difficult-alpine-hiking": "T6",
      hiking: "T1",
      "mountain-hiking": "T2",
      "mtb-0": "S0",
      "mtb-1": "S1",
      "mtb-2": "S2",
      "mtb-3": "S3",
      "mtb-4": "S4",
      "mtb-5": "S5",
      "mtb-6": "S6",
      unknown: "Non classé",
    },
    waytype: {
      construction: "Travaux",
      cycleway: "Piste cyclable",
      ferry: "Ferry",
      footway: "Chemin piéton",
      path: "Sentier",
      road: "Route",
      "state-road": "Route nationale",
      steps: "Escaliers",
      street: "Rue",
      track: "Piste",
      unknown: "Inconnu",
    },
    waytypeLabel: "Type de voie",
    waytypeLegend: "Voie",
  },
  prompt: {
    activityDone: "Action terminée",
    activityFailed: "Action échouée",
    activityHide: (name: string): string => `Masquer les détails de ${name}`,
    activityNoResponse: "Pas de réponse à temps",
    activityNotRun: "Action non exécutée",
    activityRunning: "Action en cours",
    activityShow: (name: string): string => `Afficher les détails de ${name}`,
    budgetCost:
      "Cette conversation a atteint sa limite d'utilisation. Démarrez une nouvelle discussion pour reprendre là où vous en étiez.",
    budgetDraftOpen:
      "Un brouillon non enregistré est toujours présent sur la carte. Enregistrez-le ou supprimez-le avant de démarrer une nouvelle discussion, sinon le travail sera perdu.",
    budgetGeneric:
      "Cette conversation a atteint sa limite. Démarrez une nouvelle discussion pour reprendre là où vous en étiez.",
    budgetTurns:
      "Cette conversation a atteint sa limite de longueur. Démarrez une nouvelle discussion pour reprendre là où vous en étiez.",
    checksUnmetTitle: "L'espace de travail ne confirme pas une partie de cette réponse",
    composerAria: "Écrire à l'assistant",
    composerHint: "Entrée pour envoyer · Maj+Entrée\u00a0: saut de ligne",
    confirmApprove: "Approuver",
    confirmDeny: "Refuser",
    confirmTitle: (name: string): string => `Approuver « ${name} »`,
    emptyHint:
      "Décrivez un changement et je l'applique sur l'itinéraire, segments, et emplacements.",
    errorAccessRevoked:
      "L'assistant s'est arrêté\u00a0: vous n'y avez plus accès dans cette organisation.",
    errorGeneric: "L'assistant a rencontré un problème. Veuillez réessayer.",
    errorLooping:
      "L'assistant répétait la même action sans progresser, il s'est donc arrêté. Essayez de reformuler votre demande.",
    errorRateLimited:
      "L'assistant est très sollicité pour le moment. Veuillez réessayer dans un instant.",
    errorTooLarge:
      "L'assistant ne peut pas traiter une demande aussi volumineuse, outils fournis par cette page compris. Essayez un message plus court et, si cela se reproduit, prévenez le responsable de cette page.",
    feedbackDown: "Pas utile",
    feedbackUp: "Utile",
    placeholder: "Ajouter 600 m de dénivelé et garder l'itinéraire à l'ombre",
    questionCaption: "Choisissez une option, ou répondez librement.",
    send: "Envoyer",
    suggestionsCaption: "Survolez pour prévisualiser sur la carte. Choisissez-en un pour l'éditer.",
    suggestionsHint: "Épinglez-en trois max pour la série suivante.",
    suggestionsMore: "Voir d'autres options",
    suggestionsMoreMessage: "Montre-moi d'autres options d'itinéraires.",
    suggestionsPickMessage: (index: number, metrics: string): string =>
      `J'ai choisi l'itinéraire ${index} (${metrics}).`,
    suggestionsPickMessageBare: (index: number): string => `J'ai choisi l'itinéraire ${index}.`,
    suggestionsPinAria: "Épingler cet itinéraire",
    suggestionsRowAria: (index: number): string => `Itinéraire ${index}`,
    suggestionsStageError:
      "Cet itinéraire n'a pas pu être préparé pour l'édition. Choisissez-en un autre ou réessayez.",
    suggestionsTitle: "Itinéraires suggérés",
    thinking: "Réflexion…",
    transcriptLabel: "Conversation",
  },
  publish: {
    action: "Publier",
    actionDirty: "Publier les modifications",
    blockedByAgent: "Le co-pilote travaille sur cet itinéraire.",
    blockedByEdit: "Terminez ou annulez votre édition en cours.",
    blockedByPeer: (name: string): string => `${name} modifie encore une partie de cet itinéraire.`,
    blockedByUnpublished:
      "Publiez d'abord cet itinéraire\u00a0: l'enregistrement capture la version publiée.",
    dirty: "Modifié",
    dirtyHint: "Modifié depuis votre dernière publication.",
    draft: "Brouillon",
    draftHint: "Invisible pour les personnes disposant du lien.",
    errorHint: "Cet itinéraire n'a pas pu être chargé, son état de publication est donc inconnu.",
    failed: "Cet itinéraire n'a pas pu être publié.",
    notice: {
      dirty: "Ceci est l'itinéraire publié. Vos modifications depuis ne sont pas encore en ligne.",
      unpublished:
        "Cet itinéraire n'a jamais été publié. Les visiteurs ne verront rien tant que vous ne l'aurez pas publié.",
    },
    personal: {
      description:
        "Seuls les itinéraires d'une organisation peuvent être publiés, et celui-ci est personnel.",
      hint: "Seuls les itinéraires d'une organisation peuvent être publiés.",
      label: "Personnel",
      title: "Cet itinéraire est personnel",
    },
    preview: {
      unpublishedDescription:
        "Cet itinéraire n'a jamais été publié, il n'y a donc rien à montrer aux visiteurs. Publiez-le pour continuer.",
      unpublishedTitle: "Rien n'est encore publié",
    },
    loading: "Chargement",
    published: "Publié",
    publishedAt: (when: string): string => `Publié pour la dernière fois ${when}.`,
    unavailable: "Indisponible",
    unpublish: "Dépublier",
    upToDate: "À jour",
    zone: {
      blockedByAgent: "Le co-pilote travaille sur cette zone.",
      blockedByEdit: "Enregistrez ou annulez d'abord vos modifications de la forme de la zone.",
      blockedByPeer: (name: string): string => `${name} modifie cette zone.`,
      draftHint:
        "Absente de toute intégration de collection et de tout lien de partage de collection.",
      failed: "Cette zone n'a pas pu être publiée.",
      personalHint: "Seules les zones d'une organisation peuvent être publiées.",
      unpublish: "Dépublier",
    },
  },
  roadAccess: {
    caution:
      "L'accès provient des données de la carte et peut être périmé. Suivez la signalisation sur place.",
    kinds: {
      forbidden: {
        sentence: "Ce tronçon de l'itinéraire passe par une voie fermée à tous.",
        title: "Voie interdite",
      },
      "local-access": {
        sentence:
          "Ce tronçon de l'itinéraire passe par une voie réservée aux personnes qui se rendent sur place, comme les riverains, les clients ou les livraisons.",
        title: "Voie de desserte",
      },
      permit: {
        sentence:
          "Ce tronçon de l'itinéraire passe par une voie réservée aux titulaires d'une autorisation.",
        title: "Autorisation requise",
      },
      private: {
        sentence:
          "Ce tronçon de l'itinéraire passe par une voie privée, réservée à son propriétaire et à ses invités.",
        title: "Voie privée",
      },
      restricted: {
        sentence:
          "Ce tronçon de l'itinéraire passe par une voie à accès réglementé, sans que la carte précise pour qui.",
        title: "Voie réglementée",
      },
      service: {
        sentence:
          "Ce tronçon de l'itinéraire passe par une voie de service, réservée à l'accès et à l'entretien des propriétés qui la bordent.",
        title: "Voie de service",
      },
    },
  },
  search: {
    activitiesAria: "Activités compatibles",
    category: {
      all: "Tout",
      collections: "Collections",
      itineraries: "Itinéraires",
      places: "Lieux",
      pois: "Points d'intérêt",
      ways: "Sentiers & routes",
      zones: "Zones",
    },
    clearAria: "Effacer la recherche",
    empty: {
      description: "Essayez un autre mot-clé ou élargissez la zone.",
      title: "Aucun résultat",
    },
    error: "Service de recherche injoignable. Réessayez.",
    itineraryCount: (count: number): string =>
      count === 0
        ? `Aucun itinéraire`
        : count <= 1
          ? `${count} itinéraire`
          : `${count} itinéraires`,
    labels: {
      highway: {
        bridleway: "Chemin équestre",
        cycleway: "Piste cyclable",
        footway: "Chemin piéton",
        living_street: "Zone de rencontre",
        motorway: "Autoroute",
        path: "Sentier",
        pedestrian: "Rue piétonne",
        primary: "Route principale",
        residential: "Rue résidentielle",
        road: "Route",
        secondary: "Route secondaire",
        service: "Voie de service",
        steps: "Escaliers",
        tertiary: "Route tertiaire",
        track: "Piste",
        trunk: "Voie rapide",
        unclassified: "Route mineure",
        via_ferrata: "Via ferrata",
      },
      placeCategory: {
        ADDRESS: "Adresse",
        ADMINISTRATIVE_AREA: "Zone administrative",
        AMENITY: "Équipement",
        COUNTRY: "Pays",
        NATURAL_FEATURE: "Site naturel",
        OTHER: "Autre",
        POPULATED_PLACE: "Localité",
        TRANSIT_STATION: "Station de transport",
      },
      poiCategory: {
        ACCOMMODATION: "Hébergement",
        AIRPORT: "Aéroport",
        BUS_STATION: "Gare routière",
        CABLE_CAR: "Remontée mécanique",
        CAFE: "Café",
        CAMPSITE: "Camping",
        CARAVAN_SITE: "Aire de camping-car",
        HOSPITAL: "Hôpital",
        HUT: "Refuge",
        PARKING: "Parking",
        PASS: "Col",
        PEAK: "Sommet",
        PHARMACY: "Pharmacie",
        RESTAURANT: "Restaurant",
        SHELTER: "Abri",
        SUPERMARKET: "Supermarché",
        TOILETS: "Toilettes",
        TRAIN_STATION: "Gare",
        VIEWPOINT: "Point de vue",
        WATER_SOURCE: "Point d'eau",
      },
      sacScale: {
        alpine_hiking: "Randonnée alpine",
        demanding_alpine_hiking: "Randonnée alpine exigeante",
        demanding_mountain_hiking: "Randonnée en montagne exigeante",
        difficult_alpine_hiking: "Randonnée alpine difficile",
        hiking: "Randonnée",
        mountain_hiking: "Randonnée en montagne",
      },
      surface: {
        asphalt: "revêtement en asphalte",
        cobblestone: "revêtement en pavés ronds",
        compacted: "revêtement stabilisé",
        concrete: "revêtement en béton",
        dirt: "sol en terre",
        fine_gravel: "revêtement en gravier fin",
        grass: "sol en herbe",
        gravel: "revêtement en gravier",
        ground: "sol naturel",
        paved: "voie revêtue",
        paving_stones: "revêtement en pavés",
        rock: "sol rocheux",
        sand: "sol en sable",
        unpaved: "voie non revêtue",
        wood: "revêtement en bois",
      },
    },
    pickFailed: "Ce résultat n'a pas pu être ouvert.",
    placeholder: "Cherchez un sentier, un itinéraire, un lieu…",
    retry: "Réessayer",
    selectAria: (name: string): string => `Sélectionner ${name}`,
    viewportFallback: "Aucun résultat dans la vue, voici les plus proches.",
    viewportScope: "Chercher dans cette zone",
  },
  segment: {
    allSegments: "Tous les segments",
    label: "Segment",
    none: "Aucun segment",
  },
  segmentEditing: {
    viaPrompt: {
      body: "Repassez par ce point pour fermer une boucle, ou retirez-le du tracé.",
      remove: "Retirer ce point",
      removeRefused:
        "Ce point ne peut pas être retiré\u00a0: un segment a besoin d'au moins deux points, et ceux qui rejoignent les segments voisins sont fixes.",
      repeat: "Repasser par ce point",
      repeatRefused:
        "Ce segment contient déjà le nombre maximal de points qu'un tracé peut porter.",
      title: "Vous avez cliqué sur un point existant",
    },
  },
  segmentEditor: {
    deleteFailed: "Ce segment n'a pas pu être supprimé.",
    deleteNotEdge:
      "Seul le premier ou le dernier segment peut être supprimé, afin que le tracé reste continu. Supprimez depuis une extrémité, ou fusionnez ce segment avec un voisin.",
    editGeometryFailed: "Le tracé de ce segment n'a pas pu être modifié.",
    emptyDescription: "Un segment est une portion calculée ou tracée de votre itinéraire.",
    emptyDescriptionChoice:
      "Un segment est une portion calculée ou tracée de votre itinéraire. Routage intelligent suit les chemins et sentiers, Tracé libre trace une ligne à la main.",
    emptyTitle: "Aucun segment",
    insertFailed: "Un segment n'a pas pu être inséré ici.",
    listLabel: "Segments",
    mergeFailed: "Ces deux segments n'ont pas pu être fusionnés.",
    saveFailed: "Ce segment n'a pas pu être enregistré.",
    setModeFailed: "Ce segment n'a pas pu être calculé le long du tracé dessiné.",
    splitFailed: "Ce segment n'a pas pu être scindé.",
    unsavedRowHint: "Ce segment n'est pas encore enregistré. Terminez ou annulez l'édition.",
  },
  segmentGroup: {
    alreadyGrouped: (name: string): string => `Déjà dans « ${name} »`,
    colorLabel: "Couleur",
    create: "Grouper les segments",
    createFailed: "Ce groupe n'a pas pu être créé.",
    explainerBody:
      "Le groupement donne un nom et une couleur communs à une suite de segments voisins. Chaque segment reste intact\u00a0: ce n’est pas une fusion.",
    extendDown: "Ajouter le segment du dessous",
    extendUp: "Ajouter le segment du dessus",
    minMembers: "Un groupe nécessite au moins deux segments.",
    modalTitleCreate: "Grouper les segments",
    modalTitleEdit: "Modifier le groupe",
    nameError: "Le nom doit comporter entre 2 et 30 caractères.",
    nameLabel: "Nom du groupe",
    openFailed: "Ce groupe n'a pas pu être ouvert.",
    rangeAnnouncement: (count: number, first: string, last: string): string =>
      count <= 1
        ? `${count} segment dans ce groupe\u00a0: « ${first} ».`
        : `${count} segments dans ce groupe, de « ${first} » à « ${last} ».`,
    rangeFailed:
      "Les segments de ce groupe n'ont pas pu être modifiés, aucune modification n'a été enregistrée.",
    rangeLabel: "Segments de ce groupe",
    rangeSummary: (count: number): string =>
      count <= 1 ? `${count} segment` : `${count} segments`,
    save: "Enregistrer",
    saveFailed: "Ce groupe n'a pas pu être enregistré.",
    shrinkDown: "Retirer le dernier segment",
    shrinkUp: "Retirer le premier segment",
    speedPlaceholder: "Vitesse propre à chaque segment",
    ungroup: "Dégrouper",
    ungroupFailed: "Ce groupe n'a pas pu être dissous.",
  },
  segmentMenu: {
    deleteDisabledHint: "Seuls le premier et le dernier segment peuvent être supprimés.",
    editInProgress: "Terminez ou annulez d'abord votre édition en cours.",
    groupDisabledHint:
      "Le groupement nécessite au moins deux segments voisins qui ne sont pas déjà groupés.",
    menuChangeEngine: "Changer de moteur",
    menuDelete: "Supprimer",
    menuEdit: "Modifier",
    menuEditGroup: "Modifier le groupe",
    menuExport: "Télécharger",
    menuGroup: "Grouper les segments",
    menuGroupSection: "Groupe",
    menuInsertAfter: "Insérer un segment après",
    menuInsertBefore: "Insérer un segment avant",
    menuLabel: "Actions du segment",
    menuMergeNext: "Fusionner avec le segment suivant",
    menuMergePrevious: "Fusionner avec le segment précédent",
    menuRemoveFromGroup: "Retirer du groupe",
    menuRename: "Renommer",
    menuSetSpeed: "Définir la vitesse",
    menuSplit: "Scinder",
    menuSplitMerge: "Scinder et fusionner",
    mergeDisabledEngineHint:
      "Seuls des segments voisins utilisant le même moteur peuvent être fusionnés.",
    mergeDisabledGroupHint:
      "Seuls des segments voisins appartenant au même groupe peuvent être fusionnés. Retirez d'abord l'un d'eux de son groupe.",
    mergeDisabledHeadHint: "Le premier segment n'a rien avant lui avec quoi fusionner.",
    mergeDisabledLockedHint: "Quelqu'un d'autre modifie l'un de ces deux segments.",
    mergeDisabledTailHint: "Le dernier segment n'a rien après lui avec quoi fusionner.",
    mergeDisabledWaypointsHint:
      "Ces deux segments comptent trop de points de passage pour être calculés comme un seul. Retirez-en quelques-uns de l'un des deux segments.",
    removeDisabledHint:
      "Seul le premier ou le dernier segment d'un groupe peut être retiré, afin que le groupe reste continu.",
    ungroup: "Dégrouper",
    ungroupHint:
      "Un groupe compte au moins deux segments\u00a0: retirer celui-ci dissout le groupe et supprime son nom, sa couleur et sa vitesse.",
  },
  segmentSeam: {
    editGroup: "Modifier ce groupe",
    insert: "Insérer un segment ici",
    insertFreehand: "Tracé libre",
    insertFreehandHint: "Suit les points que vous placez.",
    insertRouted: "Routage intelligent",
    insertRoutedHint: "Suit les chemins et sentiers.",
    merge: "Fusionner ces deux segments",
  },
  segments: {
    add: "Ajouter un segment",
    addEngineGuide: "Quelle différence\u00a0?",
    addUnavailable: "Aucun segment ne peut être tracé pour cette activité.",
    addFreehand: "Tracé libre",
    addFreehandSub: "Suit les points que vous placez.",
    addRouted: "Routage intelligent",
    addRoutedSub: "Suit les chemins et sentiers.",
    colorHex: "Couleur hexadécimale",
    durationHint: (duration: string): string => `≈ ${duration} à cette vitesse`,
    durationHours: (count: number): string => `${count} h`,
    durationMinutes: (count: number): string => `${count} min`,
    engineFreehand: "Tracé libre",
    engineHeading: "Changer de moteur",
    engineRouted: "Routage intelligent",
    // See paceLabel in en.ts: Vitesse and Allure are the two words the preferences screen
    // offers for the same field, so it carries whichever one the reader picked.
    paceLabel: "Allure",
    recolor: "Changer la couleur du segment",
    renameError: "Le nom doit comporter entre 2 et 30 caractères.",
    renameLabel: "Nom du segment",
    saveSegment: "Enregistrer",
    saveWaypoint: "Enregistrer",
    speedLabel: "Vitesse",
    speedPlaceholder: "Défaut de l'activité",
    speedPlaceholderDefault: (value: string): string => `${value} (défaut de l'activité)`,
    speedSet: "Définir la vitesse",
    speedUnitKmh: "km/h",
    speedUnitMinKm: "min/km",
    speedUnitMinMi: "min/mi",
    speedUnitMph: "mph",
    speedUseDefault: "Vitesse par défaut de l'activité",
  },
  share: {
    collectionNote:
      "Ce lien est actif\u00a0: toute personne qui le possède peut consulter chaque itinéraire et chaque zone de la collection, en lecture seule, sans compte Mountaya.",
    collectionTitle: "Partager la collection",
    collectionViewNote:
      "Vous consultez une collection partagée, en lecture seule. Chaque itinéraire et chaque zone qu'elle contient vous est accessible, et rien ici ne peut être modifié. Transmettez ce lien pour montrer la même chose à quelqu'un d'autre.",
    copied: "Copié",
    copy: "Copier",
    copyAriaLabel: "Copier le lien de partage",
    create: "Créer le lien",
    description:
      "Un lien en lecture seule vers cet itinéraire, toujours le même à chaque ouverture.",
    disable: "Désactiver le lien",
    disableConfirm: {
      body: "Désactiver ce lien de partage\u00a0? Tous les liens existants cesseront de fonctionner et les personnes qui les utilisent perdront l'accès.",
      confirm: "Désactiver",
      title: "Désactiver le lien de partage",
    },
    disableError: "Impossible de désactiver ce lien de partage. Veuillez réessayer.",
    disabled: "Lien de partage désactivé.",
    empty:
      "Il n'existe pas encore de lien de partage. Créez-en un pour que toute personne qui le possède puisse ouvrir cet élément, en lecture seule, sans compte Mountaya.",
    error: "Impossible de créer un lien de partage. Veuillez réessayer.",
    linkLabel: "Lien de partage",
    linkReady: "Le lien de partage est prêt à copier.",
    manageDenied:
      "Partager, réinitialiser ou désactiver ce lien nécessite un rôle d'écriture dans l'organisation propriétaire.",
    manageDeniedPersonal: "Seule la personne qui a créé cet élément peut désactiver son lien.",
    manageUnknown:
      "Impossible de charger l'élément partagé\u00a0: nous ne pouvons pas savoir si vous pouvez le partager. Rechargez la page pour réessayer.",
    noActiveLink: "Aucun lien de partage n'était actif\u00a0: il n'y avait rien à désactiver.",
    note: "Toute personne disposant de ce lien peut consulter la version publiée de l'itinéraire, même s'il est privé. Les modifications non publiées restent masquées.",
    personalNote:
      "Les liens de partage appartiennent aux organisations\u00a0: un itinéraire ou une collection personnels ne peuvent pas en avoir. Tout lien créé auparavant ne s'ouvre plus.",
    readError: "Impossible de charger ce lien de partage. Veuillez réessayer.",
    retry: "Réessayer",
    rotate: "Réinitialiser le lien",
    rotateConfirm: {
      body: "Réinitialiser ce lien de partage\u00a0? Le lien actuel cessera de fonctionner et les personnes qui l'utilisent perdront l'accès.",
      confirm: "Réinitialiser",
      title: "Réinitialiser le lien de partage",
    },
    rotateError: "Impossible de réinitialiser ce lien de partage. Veuillez réessayer.",
    rotated: "Lien de partage réinitialisé.",
    social: {
      email: "Partager par e-mail",
      facebook: "Partager sur Facebook",
      label: "Partager sur",
      linkedin: "Partager sur LinkedIn",
      reddit: "Partager sur Reddit",
      telegram: "Partager sur Telegram",
      whatsapp: "Partager sur WhatsApp",
      x: "Partager sur X",
    },
    title: "Partager l'itinéraire",
    unpublishedDescription:
      "Cet itinéraire n'a pas encore été publié. Dès que son propriétaire le publiera, ce lien affichera la version publiée.",
    unpublishedTitle: "Cet itinéraire n'est pas encore publié",
    viewDescription:
      "Vous consultez un itinéraire que quelqu'un a partagé avec vous, en lecture seule.",
    viewNote:
      "Vous consultez un itinéraire partagé, en lecture seule. Il s'agit de la version publiée, et rien ici ne peut être modifié. Transmettez ce lien pour montrer la même chose à quelqu'un d'autre.",
  },
  subject: {
    loading: "Chargement de l'itinéraire…",
  },
  suggest: {
    ascent: {
      label: "Dénivelé",
      placeholder: "Indifférent",
    },
    distance: {
      label: "Distance",
      placeholder: "Distance visée",
    },
    empty: {
      description:
        "Essayez une distance plus longue, une autre activité ou déplacez le point de départ.",
      title: "Aucun itinéraire trouvé",
    },
    end: {
      label: "Point d'arrivée",
    },
    exhausted: {
      description:
        "Ce sont tous les tracés distincts trouvés pour ces réglages. Ajustez la distance ou le dénivelé pour en découvrir d'autres.",
      title: "Plus de suggestions",
    },
    pinAria: "Épingler cet itinéraire",
    positioning: "Positionnement…",
    resultsHint: "Épinglez-en trois max pour la série suivante.",
    resultsTitle: "Itinéraires suggérés",
    routeType: {
      label: "Forme du tracé",
      loop: "Boucle",
      pointToPoint: "Point à point",
    },
    setOnMap: "Sur la carte",
    start: {
      label: "Point de départ",
    },
    startFrom: "Démarrer depuis cet itinéraire",
    suggest: "Suggérer des itinéraires",
    suggestMore: "Suggérer plus d'itinéraires",
    suggestMoreKeep: (fresh: number, kept: number): string =>
      `Suggérer ${fresh} de plus · ${kept} épinglés`,
    units: {
      feet: "ft",
      kilometers: "km",
      meters: "m",
      miles: "mi",
    },
  },
  tabs: {
    copilot: "Copilote IA",
  },
  video: {
    footer: {
      back: "Précédent",
      next: "Suivant",
    },
    format: {
      length: {
        label: "Durée",
        suggested: (count: number): string => `Suggéré (${count} s)`,
        unit: "s",
      },
      lengthSeconds: (count: number): string =>
        count <= 1 ? `${count} seconde` : `${count} secondes`,
      matrix: {
        aspectLabel: "Format d’image",
        bitrateLabel: "Débit",
        bitrateValue: (count: number): string => `${count} Mbps`,
        formatLabel: "Conteneur",
        formatMp4: "MP4",
        formatWebmVp8: "WebM (VP8)",
        formatWebmVp9: "WebM (VP9)",
        fps24: "24 ips (cinéma)",
        fps30: "30 ips",
        fps60: "60 ips",
        fpsLabel: "Fréquence d’images",
        qualityHigh: "Élevée",
        qualityLabel: "Qualité",
        qualityLow: "Basse",
        qualityMedium: "Moyenne",
        resolutionLabel: "Résolution",
      },
      preset: {
        custom: {
          description: "Définissez conteneur, résolution, fréquence, qualité et format vous-même.",
          title: "Personnalisé",
        },
        groupLabel: "Préréglage",
        specs: (resolution: string, aspect: string, fps: number, bitrate: number): string =>
          `${resolution} · ${aspect} · ${fps} ips · ${bitrate} Mbps`,
        square: {
          description: "Publications de fil.",
          title: "Carré (1:1)",
        },
        vertical: {
          description: "Stories, Reels, Shorts et TikTok.",
          title: "Vertical (9:16)",
        },
        widescreen: {
          description: "YouTube et le web.",
          title: "Paysage (16:9)",
        },
      },
    },
    mode: {
      chase: {
        description:
          "Une caméra de poursuite au ras du sol, juste derrière vous, énergie action-cam.",
        title: "Poursuite",
      },
      cinematic: {
        description: "Des plans ancrés et réactifs qui épousent le terrain.",
        title: "Cinématique",
      },
      director: {
        description: "Décrivez les plans souhaités et laissez l'assistant les composer.",
        title: "Réalisateur IA",
      },
      directorHint: "Choisissez un style de départ, puis affinez-le avec l'assistant ci-dessous.",
      drone: {
        description: "De larges survols aériens le long de l'itinéraire.",
        title: "Drone",
      },
      groupLabel: "Style de caméra",
      helicopter: {
        description:
          "De larges travellings latéraux qui suivent l'itinéraire, façon retransmission TV.",
        title: "Hélicoptère",
      },
      overview: {
        description:
          "Une révélation cartographique\u00a0: tout l'itinéraire vu du ciel, puis une plongée le long du tracé.",
        title: "Vue d'ensemble",
      },
      smart: {
        description: "Le cadrage s'adapte à la pente le long de l'itinéraire.",
        title: "Intelligent",
      },
    },
    preview: {
      empty: "Cet itinéraire n'a pas de tracé à survoler.",
      error: "Cet itinéraire n'a pas pu être chargé.",
      label: "Aperçu",
      loading: "Préparation du vol…",
      loop: "Aperçu en boucle",
      pause: "Mettre en pause",
      play: "Lire l'aperçu",
      scrub: "Parcourir l'aperçu",
      stop: "Arrêter l'aperçu",
    },
    profile: {
      design: {
        graph: {
          description: "Une courbe d'altitude avec un repère mobile, comme un profil d'étape.",
          title: "Graphique",
        },
        minimal: {
          description: "Une simple pastille de distance restante, discrète à l'image.",
          title: "Minimal",
        },
        strip: {
          description: "Un bandeau compact de données en direct le long du bord inférieur.",
          title: "Bandeau",
        },
      },
      designLabel: "Style de l'incrustation",
      enable: "Afficher l'incrustation",
      hint: "Les changements s'affichent en direct sur l'aperçu.",
      languageLabel: "Langue de l'incrustation",
      lengthLabel: "Unités de distance",
      paceLabel: "Rythme de déplacement",
      slopeLabel: "Unités de pente",
    },
    record: {
      done: "Votre vidéo est prête à être téléchargée.",
      doneTitle: "Enregistrement terminé",
      download: "Télécharger la vidéo",
      error: "La vidéo n'a pas pu être enregistrée.",
      errorTitle: "Échec de l'enregistrement",
      phase: {
        encoding: "Encodage…",
        preparing: "Préparation…",
        recording: "Enregistrement…",
      },
      start: "Enregistrer",
    },
    review: {
      edit: "Modifier",
      editSection: (section: string): string => `Modifier ${section}`,
      estimatedSize: "Taille estimée",
      estimatedSizeValue: (count: number): string => `≈ ${count} Mo`,
      fpsValue: (count: number): string => `${count} ips`,
      length: "Durée",
      mode: "Style de caméra",
      off: "Désactivée",
      on: "Activée",
      overlay: "Incrustation de données",
      preset: "Préréglage",
      sections: {
        camera: "Caméra",
        format: "Format",
        overlay: "Incrustation",
      },
      shots: (count: number): string => (count <= 1 ? `${count} plan` : `${count} plans`),
      shotsLabel: "Plans",
    },
    shots: {
      add: "Ajouter un plan à la tête de lecture",
      addHold: "Ajouter une pause",
      addOrbit: "Ajouter une orbite",
      at: "Position",
      bearing: {
        follow: "Suivi",
        locked: "Verrouillé",
        value: "Fixe",
      },
      bearingDeg: "Cap",
      bearingLabel: "Orientation",
      editShot: (index: number): string => `Modifier le plan ${index}`,
      empty:
        "Aucun plan pour l'instant. Décrivez-les à l'assistant, ou ajoutez-en un à la tête de lecture.",
      hold: "Pause",
      holdSummary: (count: number): string => `Pause de ${count}s`,
      jumpTo: (index: number): string => `Prévisualiser le plan ${index}`,
      more: "Autres actions de plan",
      pitch: "Inclinaison",
      remove: (index: number): string => `Supprimer le plan ${index}`,
      speed: "Vitesse d'approche",
      title: "Liste des plans",
      zoom: "Zoom",
    },
    steps: {
      camera: {
        description: "La façon dont la caméra suit l'itinéraire.",
        label: "Caméra",
      },
      format: {
        description: "La forme de l'image et la durée de la vidéo.",
        label: "Format",
      },
      profile: {
        description: "Les données affichées en direct sur la vidéo pendant sa lecture.",
        label: "Incrustation",
      },
      review: {
        description: "Vérifiez chaque réglage, puis enregistrez.",
        label: "Vérification",
      },
    },
    stepsHeading: "Étapes",
    stepsLabel: "Étapes de l'export vidéo",
    title: "Exporter en vidéo",
  },
  waypointDetails: {
    addLink: "Ajouter un lien",
    addPhoto: "Ajouter une photo",
    addProperty: "Ajouter un champ",
    addressLabel: "Adresse",
    addressPlaceholder: "Rue, code postal, ville",
    amenitiesHelp: "Tout ce qu’un visiteur trouve sur place. Cochez chaque service proposé.",
    amenitiesSection: "Services",
    appearanceHelp: "Comment cet emplacement s’appelle et comment il est repéré sur la carte.",
    appearanceSection: "Général",
    bookingUrlLabel: "Page de réservation",
    contactHelp:
      "Comment joindre cet emplacement avant de partir. Chaque ligne est affichée telle quelle.",
    contactSection: "Contact",
    cutoffAtLabel: "Heure de barrière",
    cutoffHelp:
      "L’heure limite pour quitter l’emplacement. Laissez vide s’il n’y a pas de barrière.",
    descriptionInvalid: "Une description ne peut pas dépasser 100 caractères.",
    descriptionLabel: "Description",
    descriptionPlaceholder: "Ce qu’on trouve ici, en une ligne.",
    emailInvalid: "Adresse e-mail invalide.",
    emailLabel: "E-mail",
    emailPlaceholder: "nom@exemple.com",
    emptyDescription: "Services, horaires, photos et vos propres champs s’affichent ici.",
    emptyTitle: "Rien d’enregistré pour l’instant",
    fieldFormat: "Format",
    fieldKey: "Clé",
    fieldLabel: "Libellé",
    fieldValue: "Valeur",
    formats: {
      date: "Date",
      distance: "Distance",
      duration: "Durée",
      number: "Nombre",
      text: "Texte",
      url: "Lien",
    },
    identityCard: "Identité",
    identityHelp: "Comment cet emplacement s’appelle, et la ligne affichée sous ce nom.",
    keyInvalid: "Minuscules, chiffres et tirets.",
    limitReached: (limit: number): string =>
      `Limite de ${limit} atteinte. Supprimez un élément pour en ajouter un autre.`,
    linkLabel: (position: number): string => `Libellé du lien ${position}`,
    linkLabelPlaceholder: "Libellé",
    linksEmpty: "Aucun lien pour l’instant",
    linksHelp:
      "Tout ce qu’un lecteur doit pouvoir ouvrir\u00a0: réservation, suivi en direct, plan. Un lien a besoin d’une adresse et d’un libellé.",
    linksLabel: "Liens",
    linkUrl: (position: number): string => `Adresse du lien ${position}`,
    markCard: "Repère",
    markHelp:
      "Le repère de cet emplacement sur la carte, dans la liste des emplacements et sur le profil altimétrique.",
    mediaHelp: "Les photos et les pages web affichées avec cet emplacement.",
    mediaSection: "Photos et liens",
    menuItem: "Modifier les détails",
    metersSuffix: " m",
    minutesPlaceholder: "Minutes",
    minutesSuffix: " min",
    nameInvalid: "Un nom doit comporter au moins deux caractères.",
    nameLabel: "Nom",
    openingHoursLabel: "Horaires d’ouverture",
    openingHoursPlaceholder: "Lun–ven 8h00–18h00",
    opensInNewTab: "s’ouvre dans un nouvel onglet",
    phoneInvalid: "Utilisez des chiffres, des espaces et + - . ( ) /",
    phoneLabel: "Téléphone",
    phonePlaceholder: "+33 4 50 12 34 56",
    photoCaption: (position: number): string => `Légende de la photo ${position}`,
    photoCaptionPlaceholder: "Légende",
    photoOpen: (position: number): string => `Ouvrir la photo ${position}`,
    photosEmpty: "Aucune photo pour l’instant",
    photosHelp: "Ajoutez chaque photo par son adresse web. Les photos s’affichent dans cet ordre.",
    photosLabel: "Photos",
    photoUrl: (position: number): string => `Adresse de la photo ${position}`,
    position: (index: number, total: number): string => `Emplacement ${index} sur ${total}`,
    propertiesEmpty: "Aucun champ personnalisé pour l’instant",
    propertiesHelp:
      "Vos propres valeurs libellées, comme un contrôle des dossards ou un nombre de lits. La clé permet de retrouver un champ d’un emplacement à l’autre, dans les tableaux et dans l’API.",
    propertiesSection: "Champs personnalisés",
    propertyDatePlaceholder: "Choisir une date et une heure",
    propertyDistancePlaceholder: "Mètres",
    propertyFormat: (position: number): string => `Format du champ ${position}`,
    propertyKey: (position: number): string => `Clé du champ ${position}`,
    propertyKeyPlaceholder: "controle-dossards",
    propertyLabel: (position: number): string => `Libellé du champ ${position}`,
    propertyLabelPlaceholder: "Contrôle des dossards",
    propertyNumberPlaceholder: "Nombre",
    propertyValue: (position: number): string => `Valeur du champ ${position}`,
    propertyValuePlaceholder: "Obligatoire",
    removeLink: (position: number): string => `Supprimer le lien ${position}`,
    removePhoto: (position: number): string => `Supprimer la photo ${position}`,
    removeProperty: (position: number): string => `Supprimer le champ ${position}`,
    save: "Enregistrer",
    saveFailed: "Impossible d’enregistrer les détails de cet emplacement.",
    sectionAttention: "Un champ est à corriger",
    sectionItems: (count: number): string =>
      count <= 1 ? `${count} élément` : `${count} éléments`,
    sectionsLabel: "Sections de l’emplacement",
    stopHelp: "Temps passé sur place, en plus du temps nécessaire pour y arriver.",
    stopLabel: "Arrêt prévu",
    switcherLabel: "Changer d’emplacement",
    timingHelp: "Quand l’emplacement est accessible, et combien de temps y prévoir.",
    timingSection: "Horaires",
    title: "Modifier les détails de l’emplacement",
    urlInvalid: "Doit être une adresse http:// ou https:// complète.",
    urlPlaceholder: "https://…",
    valueFormatInvalid: "Ne correspond pas au format choisi à côté.",
    viewEmptyDescription:
      "Cet emplacement n’a pas encore de services, d’horaires, de coordonnées, de photos ni de champs personnalisés.",
    viewEmptyTitle: "Aucun détail pour l’instant",
    websiteLabel: "Site web",
  },
  waypointEditor: {
    add: "Ajouter un emplacement",
    addDrawPoint: "Dessiner un point",
    addDrawPointSub: "Placez un point personnalisé.",
    addPickPoi: "Choisir depuis un point d'intérêt",
    addPickPoiSub: "Utilisez un point d'intérêt existant.",
    colorLabel: "Couleur",
    deleteFailed: "Cet emplacement n'a pas pu être supprimé.",
    emptyDescription:
      "Un emplacement est un point d'intérêt ou un repère personnalisé épinglé le long de votre itinéraire.",
    emptyTitle: "Aucun emplacement",
    iconCircleLabel: "Modifier la couleur et l'icône",
    iconGroup: {
      access: "Accès",
      facilities: "Services",
      markers: "Repères",
      safety: "Sécurité",
      stay: "Hébergement",
    },
    iconLabel: "Icône",
    iconName: {
      "apartment-building": "Bâtiment",
      bed: "Hébergement",
      bus: "Arrêt de bus",
      "cable-car": "Remontée mécanique",
      "camper-van": "Aire de camping-car",
      camping: "Camping",
      "charging-station": "Borne de recharge",
      "circle-check": "Point de contrôle",
      "circle-info": "Information",
      "circle-warning": "Avertissement",
      climbing: "Passage d'escalade",
      cutlery: "Restauration",
      droplet: "Point d'eau",
      eye: "Point de vue",
      flag: "Drapeau",
      "flag-end": "Arrivée",
      "flag-start": "Départ",
      gate: "Portail",
      helicopter: "Zone d'hélitreuillage",
      hut: "Refuge",
      ladder: "Échelle ou câble",
      "map-pin": "Repère",
      "medical-cross": "Premiers secours",
      megaphone: "Annonce",
      "parking-sign": "Stationnement",
      picnic: "Aire de pique-nique",
      shop: "Commerce",
      shower: "Douches",
      signal: "Borne d'appel",
      toilet: "Toilettes",
      train: "Gare",
      trash: "Point de collecte",
      trophy: "Sommet",
    },
    listLabel: "Emplacements",
    moveFailed: "Cet emplacement n'a pas pu être déplacé.",
    saveFailed: "Cet emplacement n'a pas pu être enregistré.",
  },
  zoneForm: {
    availabilityToggle: "Limiter la période d'activité de la zone",
    collectionAttachWarning: (count: number): string =>
      count <= 1
        ? `La zone a été créée, mais elle n’a pas pu être ajoutée à ${count} collection.`
        : `La zone a été créée, mais elle n’a pas pu être ajoutée à ${count} collections.`,
    create: "Créer la zone",
    createAndDraw: "Créer et tracer sur la carte",
    dateError: "La fin doit être au même moment ou après le début.",
    descriptionError: "La description doit comporter au plus 100 caractères.",
    descriptionLabel: "Description",
    descriptionPlaceholder: "Décrivez la zone",
    endLabel: "Fin",
    inheritedFrom: (name: string): string => `Depuis « ${name} »`,
    levelLabel: "Gravité",
    deleteFailed: "Cette zone n'a pas pu être supprimée.",
    menuDelete: "Supprimer",
    menuLabel: "Actions de la zone",
    levels: {
      danger: "Danger",
      info: "Info",
      resolved: "Résolu",
      warning: "Avertissement",
    },
    measureLabel: "Mesurer par",
    methodHint:
      "Dessinez la zone vous-même, ou calculez jusqu'où vous pouvez aller depuis un point.",
    methodLabel: "Définir par",
    methods: {
      draw: "Dessin",
      reachability: "Accessibilité",
    },
    modeLabel: "Forme",
    modeLocked: "Le type de forme est figé une fois le tracé commencé et ne peut pas être modifié.",
    modes: {
      circle: "Cercle",
      freehand: "Main levée",
      polygon: "Polygone",
      sector: "Secteur",
      sensor: "Capteur",
    },
    nameError: "Le nom doit comporter entre 2 et 30 caractères.",
    nameLabel: "Nom",
    namePlaceholder: "Nommez la zone",
    originLabel: "Origine",
    rangeHours: (count: number): string => `${count} h`,
    rangeKilometers: (count: number): string => `${count} km`,
    rangeLabel: "En moins de",
    rangeMeters: (count: number): string => `${count} m`,
    rangeMinutes: (count: number): string => `${count} min`,
    rangeUnitMinutes: "min",
    reachabilityName: (range: string, activity: string): string => `${range} en ${activity}`,
    readOnly: "Vous n’avez pas la permission de modifier cette zone.",
    reshapeByHand: "Redessiner à la main",
    reshapeConfirmAction: "Redessiner à la main",
    reshapeConfirmBody:
      "Redessiner cette zone à la main\u00a0? Sa forme est calculée à partir de sa requête d'accessibilité. La forme que vous tracez remplace cette requête, et elle ne pourra plus être actualisée.",
    reshapeConfirmTitle: "Redessiner la zone à la main",
    save: "Enregistrer",
    scopeRefused: {
      agreement:
        "Le contrat de cette organisation n’inclut pas Map Studio\u00a0: ses zones peuvent être consultées et supprimées, mais ni créées ni modifiées.",
      personal:
        "Les zones sont conservées dans une organisation dont le contrat inclut Map Studio. Votre espace personnel n’en contient aucune\u00a0: une zone qui s’y trouve peut être consultée et supprimée, mais ni créée ni modifiée.",
    },
    sectionAvailability: "Disponibilité",
    startLabel: "Début",
    timeBoundDescription:
      "La zone n’est active qu’entre ces horaires. Le curseur temporel du panneau Calques définit le moment affiché sur la carte. En dehors de sa fenêtre, la zone reste visible, marquée de rayures diagonales et d’une icône d’horloge.",
  },
};
