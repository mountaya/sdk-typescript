import { clampMapLanguage, type MapLanguage } from "./language.js";

/**
 * VideoOverlayStrings are the micro field labels the profile overlay burns into a video frame
 * (ALTITUDE, GRADIENT, D+) in the language the export was made in.
 *
 * A section of `ElementsStrings` like any other, and the only one that is complete in every
 * language `MAP_LANGUAGES` names. That asymmetry is what it is here to carry: the elements'
 * chrome ships in the languages Mountaya translates in full, while a burnt-in frame is pixel
 * content that outlives the session it was rendered in and travels to whoever is sent the file.
 * A handful of short words is a translation anyone can check; a wizard is not.
 *
 * So the English bundle and the French a host imports take their labels from here, and the
 * bundle's `partial` layer takes every language beyond English: the layer `resolveBundle` folds
 * for a language read with no translation handed over. A consumer who selects German gets
 * English chrome and German labels, rather than an all-or-nothing choice between the two.
 *
 * They live in `./i18n` rather than beside the renderer that draws them because they ARE copy, in
 * the shape of every other section. A design draws the table {@link videoOverlayStringsFor}
 * answers for its format's language, so a frame carries the shipped words of that language
 * whatever a `strings` prop overrides. `@mountaya/elements/video` imports this module directly
 * rather than the barrel, so a recorder costs a consumer these labels rather than the whole table.
 */
export interface VideoOverlayStrings {
  readonly altitude: string;
  readonly distance: string;
  readonly dPlus: string;
  readonly gradient: string;
  readonly speed: string;
  readonly toGo: string;
  readonly toSummit: string;
}

/**
 * videoOverlayStrings carries the label set for every language the base map renders.
 *
 * The values are broadcast micro-labels, kept short so the condensed uppercase row reads at a
 * glance; "D+" is the pan-European roadbook shorthand and stays as-is where it is idiomatic.
 *
 * Typed `Record<MapLanguage, …>` rather than `Record<string, …>`, which is what lets
 * {@link videoOverlayStringsFor} be total: a record keyed by `string` cannot promise the key it
 * is asked for, and its lookup would end in fallbacks and a cast.
 */
export const videoOverlayStrings: Readonly<Record<MapLanguage, VideoOverlayStrings>> = {
  de: {
    altitude: "Höhe",
    distance: "Distanz",
    dPlus: "D+",
    gradient: "Steigung",
    speed: "Tempo",
    toGo: "Verbleibend",
    toSummit: "Zum Gipfel",
  },
  en: {
    altitude: "Altitude",
    distance: "Distance",
    dPlus: "D+",
    gradient: "Gradient",
    speed: "Speed",
    toGo: "To go",
    toSummit: "To summit",
  },
  es: {
    altitude: "Altitud",
    distance: "Distancia",
    dPlus: "D+",
    gradient: "Pendiente",
    speed: "Velocidad",
    toGo: "Restante",
    toSummit: "A la cima",
  },
  fr: {
    altitude: "Altitude",
    distance: "Distance",
    dPlus: "D+",
    gradient: "Pente",
    speed: "Vitesse",
    toGo: "Restant",
    toSummit: "Sommet",
  },
  it: {
    altitude: "Altitudine",
    distance: "Distanza",
    dPlus: "D+",
    gradient: "Pendenza",
    speed: "Velocità",
    toGo: "Rimanente",
    toSummit: "Alla vetta",
  },
  ja: {
    altitude: "標高",
    distance: "距離",
    dPlus: "獲得標高",
    gradient: "勾配",
    speed: "速度",
    toGo: "残り",
    toSummit: "山頂まで",
  },
  zh: {
    altitude: "海拔",
    distance: "距离",
    dPlus: "爬升",
    gradient: "坡度",
    speed: "速度",
    toGo: "剩余",
    toSummit: "距山顶",
  },
};

/**
 * videoOverlayStringsFor resolves the label set for a BCP 47 locale by the rule the map labels
 * by, {@link clampMapLanguage}: its primary subtag, and English for anything the base map does
 * not render.
 *
 * Both the recorder composite and the live preview resolve through this from the `format`
 * language they already receive, so the burnt-in frames and the preview beside the map read
 * identically. It takes a loose string because that is what a `format` carries (`"en-GB"`, a
 * tag off a browser), and narrowing it is the whole of its job.
 */
export const videoOverlayStringsFor = (locale: string): VideoOverlayStrings =>
  videoOverlayStrings[clampMapLanguage(locale)];
