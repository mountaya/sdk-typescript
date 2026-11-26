import type { ElementsStrings } from "../../rules/strings.js";
import { videoOverlayStrings } from "../../rules/videoOverlay.js";
import { countedFormOf, countedText, filledText } from "../../rules/wordForms.js";
import { frenchWords } from "./words.gen.js";

/**
 * frElementsStrings is the elements' copy in French, the French Mountaya's own studio reads
 * rather than a second translation.
 *
 * That provenance is the point. That studio is bilingual and its French is read by the people
 * who use it; a second translation written here would be a second answer to a question already
 * answered, and the two would disagree first in the copy nobody re-reads. Every section the
 * contract's words table holds is read from it (`words.gen.ts` beside this file), which every
 * Mountaya SDK prints; the words only this SDK draws (Street View, the video overlay and the
 * editing menu) are written here.
 *
 * Annotated with `ElementsStrings` rather than inferred, so a key English has and this does not
 * is a compile error at the declaration. A host hands it over among the translations, keyed
 * `fr`, and a page that never reads French never loads it.
 */
export const frElementsStrings: ElementsStrings = {
  ...frenchWords,
  controls: { ...frenchWords.controls, streetView: "Street View" },
  layers: {
    ...frenchWords.layers,
    timeDaysAgo: (count) =>
      countedText(frenchWords.layers.timeDaysAgo, countedFormOf(count, "fr"), count, "fr"),
    timeDaysAhead: (count) =>
      countedText(frenchWords.layers.timeDaysAhead, countedFormOf(count, "fr"), count, "fr"),
    timeHoursAgo: (count) =>
      countedText(frenchWords.layers.timeHoursAgo, countedFormOf(count, "fr"), count, "fr"),
    timeHoursAhead: (count) =>
      countedText(frenchWords.layers.timeHoursAhead, countedFormOf(count, "fr"), count, "fr"),
  },
  search: {
    ...frenchWords.search,
    // French names the one form for zero and for one alone: a count below zero takes the other,
    // as the contract's rule reads a count with its sign, where CLDR's reads it without.
    resultCount: (count) =>
      countedText(frenchWords.search.resultCount, countedFormOf(count, "fr"), count, "fr"),
  },
  streetView: {
    outsideRoute: "Déposez le personnage plus près de l'itinéraire pour ouvrir Street View.",
    pegman:
      "Glissez sur la carte pour ouvrir Street View à cet endroit, ou appuyez pour explorer le centre de la carte.",
    resetNorth: "Réorienter Street View vers le nord",
    title: "Street View",
    unavailable: "Street View n'est pas disponible ici",
  },
  tooltips: {
    ...frenchWords.tooltips,
    streetView: {
      description: "Faites glisser le personnage sur la carte.",
      title: "Street View",
      unavailableDescription: "Zoomez pour déposer le personnage.",
    },
  },
  readout: {
    ...frenchWords.readout,
    overlayRange: (values) => filledText(frenchWords.readout.overlayRange, values),
    overlayTime: (values) => filledText(frenchWords.readout.overlayTime, values),
    zoneWindowFrom: (values) => filledText(frenchWords.readout.zoneWindowFrom, values),
    zoneWindowRange: (values) => filledText(frenchWords.readout.zoneWindowRange, values),
    zoneWindowUntil: (values) => filledText(frenchWords.readout.zoneWindowUntil, values),
  },
  waypointCard: {
    ...frenchWords.waypointCard,
    summary: {
      cutoffAt: (moment) => filledText(frenchWords.waypointCard.summary.cutoffAt, moment),
      openingHours: (hours) => filledText(frenchWords.waypointCard.summary.openingHours, hours),
      stop: (elapsed) => filledText(frenchWords.waypointCard.summary.stop, elapsed),
    },
  },
  waypoints: {
    menuDelete: "Supprimer",
    menuLabel: "Actions de l'emplacement",
    menuMove: "Déplacer sur la carte",
    menuRename: "Renommer",
    modePoi: "Point d'intérêt",
    modePoint: "Point personnalisé",
    renameError: "Le nom doit comporter entre 2 et 30 caractères.",
    renameLabel: "Nom de l'emplacement",
  },
  videoOverlay: videoOverlayStrings.fr,
};
