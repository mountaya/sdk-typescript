import { describe, expect, test, vi } from "vite-plus/test";

import { MountayaElementsError } from "@mountaya/elements/errors";
import { elementsStrings } from "@mountaya/elements/i18n";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { MAP_LANGUAGES } from "@mountaya/elements/style";

import { frStudioStrings } from "../fr/rules/fr.js";
import { resolveStudioStrings, studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/** The elements' words in the same languages. */
const elementsTranslated = { en: elementsStrings.en, fr: frElementsStrings } as const;

/**
 * Which shape of override `resolveStudioStrings` is looking at, and what it does with each.
 *
 * The two forms are a flat patch (`{ actions: { cancel: … } }`, which overrides whatever
 * language is selected) and a per-language record (`{ de: { actions: … } }`, which overrides
 * one). They are told apart by one key, because no section of the studio's copy is named for a
 * language tag and none would be.
 *
 * The question is asked over every language tag the map accepts, not only the languages the
 * studio is TRANSLATED into. Asked over the translated ones alone, `{ de: … }` would match
 * nothing, fall through to the flat branch and be merged onto English as though `de` were a
 * section name: a German override would produce English copy with one junk key. Nothing would
 * throw, nothing would fail to type-check, and the only visible symptom would be copy that did
 * not change, which reads as "my override did not work" rather than as a defect with a location.
 */

test("a per-language override is recognised for a language the studio does not carry", () => {
  // `de` is the case, and it is the important one rather than an edge: the per-language form
  // EXISTS so a consumer can ship a language Mountaya has not translated. A form that only
  // worked for the languages already shipped would have no reason to exist.
  const resolved = resolveStudioStrings("de", { de: { actions: { cancel: "Abbrechen" } } });

  expect(resolved.actions.cancel).toBe("Abbrechen");

  // And the rest falls back to English rather than to nothing, which is the other half of the
  // promise: a studio in a partly-translated language is usable, one that renders blanks is not.
  expect(resolved.actions.close).toBe(studioStrings.en.actions.close);

  // The junk-key half, stated separately because it is what the flat branch would produce. A
  // `de` section is not a thing `StudioStrings` has, so its presence is the fingerprint of a
  // misclassified override.
  expect(resolved).not.toHaveProperty("de");
});

test("a per-language override aimed elsewhere leaves the selected language alone", () => {
  // The reciprocal, and the reason a misclassification would be invisible: an override aimed at
  // `de` while `en` is selected, merged onto English as a `de` section, ALSO looks correct,
  // because it changes no English sentence. Both directions have to be asserted for either to
  // mean anything.
  const resolved = resolveStudioStrings("en", { de: { actions: { cancel: "Abbrechen" } } });

  expect(resolved.actions.cancel).toBe(studioStrings.en.actions.cancel);

  // Returned BY REFERENCE, which the provider depends on: it compares the resolved value by
  // identity, so a fresh object for a patch that changes nothing re-renders every surface in
  // the studio on each parent render.
  expect(resolved).toBe(studioStrings.en);
});

test("a flat patch still overrides whichever language is selected", () => {
  // The flat branch. It has to keep working, and for a section name rather than a language tag,
  // which is the distinction the classification turns on.
  const resolved = resolveStudioStrings("fr", { actions: { cancel: "Annuler !" } }, translated);

  expect(resolved.actions.cancel).toBe("Annuler !");
  expect(resolved.actions.close).toBe(frStudioStrings.actions.close);
});

test("no section of the copy is named for a language tag", () => {
  // The assumption the whole discrimination rests on, asserted rather than trusted. The moment
  // a section IS named for a language tag, every flat patch touching it is read as a
  // per-language record and silently does nothing.
  //
  // Over every tag the map accepts, not just the translated ones, because that is the list the
  // check uses.
  expect(MAP_LANGUAGES.length).toBeGreaterThan(TRANSLATED.length);

  for (const language of MAP_LANGUAGES) {
    for (const bundle of Object.values(studioStrings)) {
      expect(bundle, `a copy section is named "${language}"`).not.toHaveProperty(language);
    }
  }
});

test("a control tooltip's description is a sentence that ends with a full stop, in every language", () => {
  // A description reads under its title as a sentence of its own, and the elements' bundle ends
  // each one with a full stop. A studio that draws a control of its own beside the elements'
  // must not end two tooltips of one map two ways.
  for (const language of TRANSLATED) {
    const descriptions = Object.entries(translated[language].controls.tooltip).filter(([slot]) =>
      slot.includes("Description"),
    );

    expect(descriptions.length).toBeGreaterThan(0);
    expect(
      descriptions.filter(([, text]) => !text.endsWith(".")).map(([slot]) => `${language}.${slot}`),
    ).toEqual([]);
  }
});

test("a control state the elements also word reads as one sentence in both bundles", () => {
  // The studio draws the points of interest control itself, beside the elements' own controls,
  // so a sentence that differs here is one state worded two ways on one map.
  for (const language of TRANSLATED) {
    const { tooltip } = translated[language].controls;
    const elements = elementsTranslated[language];

    expect(tooltip.poisDescription, language).toBe(elements.tooltips.pois.description);
  }
});

test("the notice of a filtered map names the filters", () => {
  // The notice of a low zoom is the elements' own sentence. The studio's is shown over a map
  // whose filters hide points, and tells the reader where to adjust them.
  for (const language of TRANSLATED) {
    const { filterWarning } = translated[language].controls.pois;

    expect(filterWarning, language).toMatch(/filt/i);
    expect(filterWarning, language).not.toBe(elementsTranslated[language].pois.zoomWarning);
  }
});

test("a refused delete of a middle segment has a sentence of its own, in every language", () => {
  // The local persistence seam refuses the delete with no sentence, where the API states one.
  // The bundle holds what a surface reads then: the rule and the way on, never the generic
  // refusal of an input.
  for (const language of TRANSLATED) {
    const { deleteFailed, deleteNotEdge } = translated[language].segmentEditor;

    expect(deleteNotEdge.length, language).toBeGreaterThan(deleteFailed.length);
    expect(deleteNotEdge, language).not.toBe(translated[language].failure["invalid-input"]);
    expect(deleteNotEdge.endsWith("."), language).toBe(true);
  }

  expect(studioStrings.en.segmentEditor.deleteNotEdge).toMatch(/first or the last/);
  expect(frStudioStrings.segmentEditor.deleteNotEdge).toMatch(/premier ou le dernier/);
});

test("a segment edit that could not open has a sentence of its own, in every language", () => {
  // What a reader is told when the editor refuses to open a segment's edit: a save that failed
  // and a split that failed each say something else.
  expect(studioStrings.en.editing.segmentEditBeginFailed).toBe(
    "This segment could not be opened for editing.",
  );
  expect(frStudioStrings.editing.segmentEditBeginFailed).toBe(
    "Ce segment n'a pas pu être ouvert pour l'édition.",
  );

  for (const language of ["en", "fr"] as const) {
    const { segmentEditBeginFailed, segmentSaveFailed, segmentSplitFailed } =
      translated[language].editing;

    expect(segmentEditBeginFailed, language).toMatch(/\.$/);
    expect(segmentEditBeginFailed, language).not.toBe(segmentSaveFailed);
    expect(segmentEditBeginFailed, language).not.toBe(segmentSplitFailed);
  }
});

test("a run its caller ended and what a device does not give each have a sentence of their own, in every language", () => {
  // Neither is a fault, so neither reads as the line for one: a surface that reports a
  // cancelled recording, or a position the device does not give, says which.
  expect(studioStrings.en.failure.canceled).toBe("That was cancelled before it finished.");
  expect(frStudioStrings.failure.canceled).toBe("Cette opération a été annulée avant la fin.");
  expect(studioStrings.en.failure.unavailable).toBe(
    "That isn't available on this device or in this browser.",
  );
  expect(frStudioStrings.failure.unavailable).toBe(
    "Ce n'est pas disponible sur cet appareil ou dans ce navigateur.",
  );

  for (const language of TRANSLATED) {
    const { canceled, generic, internal, unavailable } = translated[language].failure;

    for (const sentence of [canceled, unavailable]) {
      expect(sentence, language).not.toBe(generic);
      expect(sentence, language).not.toBe(internal);
      expect(sentence.endsWith("."), language).toBe(true);
    }
    expect(canceled, language).not.toBe(unavailable);
    expect(canceled, language).not.toBe(translated[language].failure["confirmation-denied"]);
  }
});

test("the map's right-click names its reachability action as a verb, and says why it names no place", () => {
  const { en, fr } = translated;

  // An action that opens an editor at once is named as one, with no ellipsis: the zone editor
  // it opens is the step that follows, not a question asked before it.
  expect(en.contextmenu.reachability).toBe("Reachability from here");
  expect(fr.contextmenu.reachability).toBe("Accessibilité depuis ce point");
  // Worded as the pegman's own zoomed-out tooltip is, since the two share the threshold.
  expect(en.contextmenu.zoomInForDetails).toBe("Zoom in to see more details.");
  expect(fr.contextmenu.zoomInForDetails).toBe("Zoomez pour voir plus de détails.");
});

test("a surface that reports a failure of its own has a sentence for it, in every language", () => {
  // Each of these is what a surface says of the one thing it tried, ahead of the reason the
  // failure alert adds. Without one the reader is told the reason alone, or nothing.
  const { en, fr } = translated;

  expect(en.zoneForm.deleteFailed).toBe("This zone could not be deleted.");
  expect(fr.zoneForm.deleteFailed).toBe("Cette zone n'a pas pu être supprimée.");
  expect(en.segmentGroup.openFailed).toBe("This group could not be opened.");
  expect(fr.segmentGroup.openFailed).toBe("Ce groupe n'a pas pu être ouvert.");
  expect(en.contextmenu.createWaypointFailed).toBe("This waypoint could not be created.");
  expect(fr.contextmenu.createWaypointFailed).toBe("Cet emplacement n'a pas pu être créé.");
  expect(en.contextmenu.reachabilityFailed).toBe("The zone editor could not be opened.");
  expect(fr.contextmenu.reachabilityFailed).toBe("L'éditeur de zone n'a pas pu être ouvert.");
  expect(en.search.pickFailed).toBe("This result could not be opened.");
  expect(fr.search.pickFailed).toBe("Ce résultat n'a pas pu être ouvert.");
  // A recording the map cannot make is not made by a second try: the reason that follows says
  // what holds, so the action's sentence asks for nothing.
  expect(en.video.record.error).toBe("The video could not be recorded.");
  expect(fr.video.record.error).toBe("La vidéo n'a pas pu être enregistrée.");
  expect(en.embed.targetLoadFailed).toBe(
    "This could not be loaded, so it cannot be embedded yet. Reload the page and try again.",
  );
  expect(fr.embed.targetLoadFailed).toBe(
    "Le chargement a échoué, l'intégration n'est donc pas encore possible. Rechargez la page et réessayez.",
  );
});

test("a refusal while a create holds the editor says so, in every language", () => {
  const { en, fr } = translated;

  // Nothing is for the reader to finish or cancel: the create's request is out.
  for (const words of [en.failure, en.formError]) {
    expect(words.createInProgress).toBe("An itinerary is being created. Try again once it opens.");
  }
  for (const words of [fr.failure, fr.formError]) {
    expect(words.createInProgress).toBe(
      "Un itinéraire est en cours de création. Réessayez une fois qu'il est ouvert.",
    );
  }
});

test("a surface that offers nothing says why, in every language", () => {
  const { en, fr } = translated;

  // A segment added, split or merged since the last publication has no file to download.
  expect(en.export.segmentUnpublished).toBe(
    "This segment is not in the published itinerary yet. Publish the itinerary again to download it.",
  );
  expect(fr.export.segmentUnpublished).toBe(
    "Ce segment ne figure pas encore dans l'itinéraire publié. Publiez de nouveau l'itinéraire pour le télécharger.",
  );
  // An activity no engine serves has no segment to add.
  expect(en.segments.addUnavailable).toBe("No segment can be drawn for this activity.");
  expect(fr.segments.addUnavailable).toBe("Aucun segment ne peut être tracé pour cette activité.");
  // A clock that reads no instant leaves the time slider with nothing to move from.
  expect(en.layers.timestampUnavailable).toBe(
    "The current time could not be read, so the time can't be changed.",
  );
  expect(fr.layers.timestampUnavailable).toBe(
    "L'heure actuelle n'a pas pu être lue, l'heure ne peut donc pas être modifiée.",
  );
  // A viewer the co-pilot is withheld from, under a host that draws nothing of its own.
  expect(en.copilot.withheld).toBe("The co-pilot is not part of your agreement.");
  expect(fr.copilot.withheld).toBe("Le copilote ne fait pas partie de votre contrat.");
});

test("a save that left the edit open says so, in every language", () => {
  // A commit answers `closed: false` when the draft changed while its save was out: the edit
  // stays open on the change, and the reader is told that one more save keeps it.
  expect(studioStrings.en.editing.changedWhileSaving).toBe(
    "You changed this while it was saving, so it is still open. Save again to keep your latest changes.",
  );
  expect(frStudioStrings.editing.changedWhileSaving).toBe(
    "Vous avez modifié ceci pendant l'enregistrement, l'édition reste donc ouverte. Enregistrez de nouveau pour conserver vos dernières modifications.",
  );

  for (const language of TRANSLATED) {
    const { changedWhileSaving, segmentSaveFailed } = translated[language].editing;

    expect(changedWhileSaving, language).not.toBe(segmentSaveFailed);
    expect(changedWhileSaving.endsWith("."), language).toBe(true);
  }
});

test("the copy holds no sentence kept for a host alone, in any language", () => {
  // A key is in the bundle because a surface of the studio reads it. The words of a map control,
  // of the elevation profile and of a waypoint's card are the elements' own, which a host
  // overrides through the elements' bundle, and a host words the surfaces it draws itself.
  const gone = [
    "actions.done",
    "collab.conflict",
    "content.importReview",
    "content.newItinerary",
    "content.suggestReview",
    "content.zone",
    "controls.attribution",
    "controls.compass",
    "controls.pois.zoomWarning",
    "controls.tooltip.compassTitle",
    "controls.tooltip.zoomOutDescription",
    "controls.zoomIn",
    "duplicate.organizationLabel",
    "embed.placeholder",
    "embed.preview.label",
    "embed.watermarkLabel",
    "geolocate.deniedLink",
    "import.segmentMode.exact",
    "import.unroutableTitle",
    "import.warningsTitle",
    "itineraryActions.edit",
    "profile.slopeClass",
    "profile.title",
    "prompt.error",
    "publish.settledHint",
    "search.loading",
    "segment.download",
    "segmentGroup.menuGroup",
    "suggest.pointEmpty",
    "tabs.newTab",
    "waypointDetails.summaryStop",
    "waypointEditor.cancelPlacement",
    "waypointEditor.renameLabel",
  ];

  for (const language of TRANSLATED) {
    const bundle: object = translated[language];
    const held = gone.filter((path) => {
      let value: unknown = bundle;
      for (const key of path.split(".")) {
        if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) {
          return false;
        }
        value = Reflect.get(value, key);
      }

      return true;
    });

    expect(held, language).toEqual([]);
  }

  // The tooltips a surface of the studio draws stand, as do the sentences that wait on theirs.
  expect(Object.keys(studioStrings.en.controls.tooltip).sort()).toEqual([
    "poisDescription",
    "poisTitle",
  ]);
  expect(studioStrings.en.export.descriptionSegment).toMatch(/segment/);
});

test("an override that names a language and a section together is refused, naming both", () => {
  // One key decides the shape, so the sections of such an object would be folded in no language.
  // The object reaches the resolver from a JavaScript caller or a stored preference, which the
  // types do not hold.
  const mixed: object = { actions: { cancel: "Dismiss" }, fr: { actions: { cancel: "Fermer" } } };

  expect(() => resolveStudioStrings("fr", mixed, translated)).toThrow(MountayaElementsError);
  expect(() => resolveStudioStrings("fr", mixed, translated)).toThrow(/"fr".*"actions"/s);
});

describe("a language a host imports", () => {
  /**
   * The copy's resolver, loaded afresh: the warning it says is said once per page, held at module
   * scope, so each case starts from a page that has said none.
   */
  const fresh = async () => {
    vi.resetModules();

    return {
      copy: await import("./studioCopy.js"),
      french: (await import("../fr/index.js")).frStudioStrings,
    };
  };

  test("is English alone built in, so a page that reads English loads no other language", () => {
    expect(Object.keys(studioStrings)).toEqual(["en"]);
  });

  test("reads in the language a host handed over", async () => {
    const { copy, french } = await fresh();

    expect(copy.resolveStudioStrings("fr", undefined, { fr: french })).toBe(french);
    expect(french.actions.cancel).not.toBe(copy.studioStrings.en.actions.cancel);
  });

  test("reads in English when asked for and not imported, and says so once in development", async () => {
    const { copy } = await fresh();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    expect(copy.resolveStudioStrings("fr")).toBe(copy.studioStrings.en);
    copy.resolveStudioStrings("fr");

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /^\[@mountaya\/studio\] .*"fr".*frStudioStrings.*"@mountaya\/studio\/strings\/fr"/,
    );
  });

  test("offers a picker English and every imported language, each under its endonym", async () => {
    const { copy, french } = await fresh();

    expect(copy.studioLanguageOptions()).toEqual([{ label: "English", value: "en" }]);
    expect(copy.studioLanguageOptions({ fr: french })).toEqual([
      { label: "English", value: "en" },
      { label: "Français", value: "fr" },
    ]);
  });
});
