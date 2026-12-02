/**
 * Every handler name the React packages declare, grouped by the rule that produced it.
 *
 * A handler NAME is not a type. Two spellings of one event, a press beside `onClick`, compile
 * identically, mean the same thing to the compiler, and read as two different vocabularies to
 * the person integrating. So the set of names is written once, for every `*-react` package
 * together: a reader who learns one control's props has learnt the family's, and a family split
 * across two packages is where two spellings of one idea would appear. A new name is a
 * deliberate edit here, with its argument beside it.
 *
 * `scripts/check/source/lint-naming.mjs` holds the tree to this list and this list to the tree, as
 * the written half of its rule 3. It reads every `on*` member an interface or a type alias of a
 * React package declares, private or published, and refuses one this list does not hold. It refuses
 * an entry no declaration carries any more too, so a name removed from the source leaves the list
 * and cannot admit itself again later.
 *
 * The groups are the vocabulary `packages/elements-react/src/index.ts` writes out, and they are
 * what makes this list reviewable: a name arriving in the wrong group is a design question.
 */
export const HANDLER_VOCABULARY = [
  // Pointer activation, and nothing more. `onBodyClick` is scoped rather than generic because
  // the element it fires on is not the whole row: a row's name column activates while its menu
  // and its icon disk, which are siblings inside the same row, do not.
  "onBodyClick",
  "onClick",
  "onLockedClick",
  // `on<Verb>`: an imperative override of the element's own default action.
  // `onBegin` is `PointField`'s: picking a coordinate means the NEXT click belongs to the map
  // rather than to the button, so the field reports that the reader asked to start and the host
  // arms whatever does the picking. The field owns the gesture and the waiting state; it cannot
  // own the map.
  "onBegin",
  "onClear",
  "onClosePanel",
  "onDragEnd",
  "onDragStart",
  "onDrop",
  // Opening the geometry editor for the row, and downloading the segment behind it. Both are
  // `on<Verb>` overrides: the row knows the gesture, the host knows what it should reach.
  "onEditGeometry",
  "onExport",
  // The rest of the row's verbs and the chain verbs around it, in the same family: each control
  // owns its gesture and the host owns what the gesture reaches. `onInsertAfter`/`onInsertBefore`
  // and `onMergeNext`/`onMergePrevious` are pairs rather than one handler taking a direction,
  // because a menu item that can be individually disabled needs its own callback to be absent.
  "onChangeEngine",
  "onDelete",
  "onEditGroup",
  "onGroup",
  "onInsert",
  "onInsertAfter",
  "onInsertBefore",
  "onMerge",
  "onMergeNext",
  "onMergePrevious",
  "onRecolor",
  "onRemoveFromGroup",
  "onRename",
  "onSetMode",
  "onSetSpeed",
  "onSplit",
  "onStartRename",
  // Three words for leaving a surface, and they are deliberately not synonyms: `onDismiss` is
  // the user turning away, which an inline editor treats as "keep what I typed"; `onCancel` is
  // Escape, which every surface treats as "discard it"; `onClose` ends a surface that had
  // nothing to keep either way. A consumer with nothing to commit passes one handler to all
  // three. Collapsing them here would make Escape the one gesture that writes.
  "onCancel",
  "onClose",
  "onDismiss",
  // The dialog shell's two committing halves, opposite the three above. `onConfirm` is the
  // footer's primary as a plain button; `onSubmit` is the same intent driven through a form,
  // which is why a footer given neither renders a submit button and lets the dialog's own form
  // carry it. They are two names for one act only in the sense that a click and a return key
  // are: the shell has to know which, because one needs a `<form>` around the body and the
  // other must not have one.
  "onConfirm",
  "onSubmit",
  // The sidenav panel's two ends, and the same rule as the group below: the chrome knows the
  // gesture and nothing about what it reaches. A header's arrow is labelled "back" and has no
  // idea what back is; a footer's single filled button carries the flow's verb and has no idea
  // what committing it means. Neither has a default to override: a panel with no `onBack`
  // would be a panel a reader cannot leave.
  "onBack",
  "onPrimary",
  // Not an override: there is no default. The component knows a reader may want the host's
  // reference material and nothing about where it lives, so the affordance renders only when
  // the host offers one.
  "onExplainEngines",
  "onLocate",
  "onOpen",
  // Re-asking for something that failed, which is not an override either: there is no default
  // retry a list could perform, because only the caller knows what the read was.
  "onRetry",
  "onResetNorth",
  "onScrub",
  // The embed rail's three, and each names a DIFFERENT kind of act, which is why one handler
  // could not serve them. `onPatch` reports a controlled value back as a partial rather than
  // whole: the rail edits one field of a configuration at a time and the wizard folds it, so a
  // `onConfigChange` taking the whole object would make every row rebuild one. `onCaptureCamera`
  // is a reading taken of something the rail cannot reach, scoped because the same rail also
  // captures nothing else. `onDefaultViewReset` is `on<Noun>Reset` rather than `onClear`: what
  // it restores is the studio's own fit-to-route rather than emptiness, and the two read
  // differently to somebody deciding whether pressing it loses their work.
  "onCaptureCamera",
  "onDefaultViewReset",
  "onPatch",
  // Taking a reading of something the caller owns and this control cannot reach: the embed's
  // default-view button asks the preview iframe where its camera is. `onCapture` rather than
  // `onSelect` because nothing is chosen (the value is wherever the map happens to be), and it
  // returns a promise, because the round-trip is what the button shows progress for.
  "onCapture",
  // The wizard's step verbs. `onNext` and `onRecord` sit beside `onBack` on the footer rather
  // than folding into one `onStep`, because the last step's primary action is not a step at all
  // (it starts a capture), and one handler taking a direction would hide that. A step opened
  // out of order is the wizard's list of sections reporting its controlled value, `onChange`.
  "onNext",
  "onRecord",
  // Jumping back to the block a summary row came from. Not `onSelect`: nothing is being chosen
  // out of a collection: the section already knows which step it summarises, and the caller
  // knows how to get there.
  "onEdit",
  // The drop target's other half: `onDrop` hands over what the target admitted and `onReject`
  // what it refused, a file over the cap or more than one. Not `onError`, since nothing failed:
  // the target did what it is for, and the caller words the refusal for the reader.
  "onReject",
  "onSearch",
  "onZoomIn",
  "onZoomOut",
  // `onToggle<Scope>`: a flip, handed whatever the caller cannot derive for itself.
  "onToggle",
  "onToggleAll",
  "onToggleGroup",
  "onTogglePanel",
  // `on<Noun>Change`: a controlled value, reported back whole.
  //
  // The form fields the itinerary and zone editors are made of are the bulk of this group, and
  // each is `on<Field>Change` for the field it owns rather than one handler taking a field name:
  // a form withholds fields individually (a computed zone has no availability window, a drawn
  // one has no reachability speed), and an absent callback is how a field says so.
  "onActivityChange",
  // The layers panel's category switch: the category shown, reported back by its slug.
  "onCategoryChange",
  // The embed wizard's content choices, each a controlled id of its own section: the collection
  // a hosted map's itinerary is framed in, and the itinerary of a collection a table lists.
  // Scoped rather than one `onChange`, because the section that holds both holds the
  // visibility beside them.
  "onCollectionIdChange",
  "onDescriptionChange",
  // The one controlled pair whose handler EMITS the absence rather than merely tolerating it:
  // clearing a reader's own pace is the way back to the author's figures, so `null` is a report and
  // not a gap. That makes it type-symmetric with `paceKmh` where the group above strips the absence
  // from the value alone, and `EXCEPTIONS` in `scripts/check/source/lint-naming.mjs` carries the
  // same argument in full for the controlled pair.
  "onPaceKmhChange",
  // The key an embed's code carries, chosen in the step of its code that asks for one.
  "onPublishableKeyChange",
  "onEndChange",
  // The export dialog's two: the file format picked on the rail, and the variant of a
  // time-series format picked in the pane beside it.
  "onFormatChange",
  "onLevelChange",
  "onNameChange",
  "onRangeTypeChange",
  "onSpeedChange",
  "onStartChange",
  "onTableItineraryIdChange",
  "onVariantChange",
  "onWindowToggle",
  "onFilterChange",
  "onPreferencesChange",
  "onQueryChange",
  "onRangeChange",
  "onSelectedIndexChange",
  "onViewportScopeChange",
  // The category rail's controlled selection, in the same family: the rail knows which tab was
  // pressed and nothing about what it should show, so the tab id goes back whole and the panel
  // beside it decides. `onActiveChange` rather than `onChange` because a rail also has a
  // per-tab count that changes without the selection moving.
  "onActiveChange",
  // `on<Scope>OpenChange`: the same rule for an open/closed flag, which is what lets a row hold
  // its hover highlight while the menu it opened is still up.
  "onMenuOpenChange",
  // `onChangeEnd` sits beside `onChange` in a picker's own vocabulary: the value while dragging,
  // and the value the drag settled on, which is the one that gets persisted.
  "onChangeEnd",
  // Handing a handle UP rather than a value: the wizard's preview map publishes the client it
  // built so the surfaces around it can seed and drive one map rather than each mounting its
  // own. `on<Noun>` rather than `on<Noun>Change` because the map is not a controlled value:
  // it arrives once when the canvas is live and again as null when it is torn down.
  "onClient",
  // The embed stage's preview window, by the same reason: a handle that arrives as the frame
  // mounts and again as null when it is torn down, and the stage takes no window back.
  "onPreviewWindow",
  // Committing a choice out of a collection, which is not moving through one. The two scoped
  // members are scoped because their surface holds more than one collection at once: an
  // elevation profile carries a segment picker AND waypoint marks along the same axis, so a
  // bare `onSelect` there would not say which of the two a click came from.
  "onSegmentSelect",
  "onSelect",
  "onWaypointSelect",
  // The two the name field owns beside its `onChange`, and they are separate because each is a
  // different moment: a blur commits an inline rename, a keydown is where Escape reverts it.
  // Folding either into `onChange` would make every keystroke a commit.
  "onNameBlur",
  "onNameKeyDown",
  // Arming a map gesture the surface cannot perform itself: picking a zone's origin means the
  // NEXT click belongs to the map, so the form reports that the reader asked to start and the
  // host arms whatever does the picking. `PointField`'s `onBegin` is the same shape one layer
  // down; this one names what is being picked, because a zone form has one origin and could
  // grow another point tomorrow.
  "onBeginOriginPick",
  // The conversation's own verbs, and each is `on<Verb>`: the surface knows the gesture and
  // nothing about what it reaches. A question card reports the option that was picked; a
  // suggestions card reports the candidate chosen and, separately, the one merely PREVIEWED,
  // because previewing draws a route on a map and choosing commits it: one handler for both
  // would make a hover a write. `onApprove` and `onDeny` are a pair rather than one handler
  // taking a boolean, for the reason every pair here is: a menu item that can be individually
  // withheld needs its own callback to be absent. `onRate` files feedback against a settled
  // turn, `onRequestMore` asks for another batch, `onResolve` settles a confirmation the run
  // is waiting on, and `onSend` / `onStop` are the composer's two directions.
  "onAnswer",
  "onApprove",
  "onDeny",
  "onPreview",
  "onRate",
  "onRequestMore",
  "onResolve",
  "onSend",
  "onStop",
  // Lifecycle and reports. These ADD to the default rather than replacing it.
  "onCommit",
  // The two the editor bindings report through, and both are `on<Noun>` reports rather than
  // overrides: `onCommitResult` hands back the structured result of a commit the editing
  // keyboard already issued, so a surface can say what happened without re-issuing anything,
  // and `onFramed` announces that an embed's opening fit has landed, the moment a loading
  // cover may lift. Neither suppresses the action it reports on.
  "onCommitResult",
  "onFramed",
  // The write LANDED: `on<PastParticiple>`, the same shape as `onFramed` above and for the
  // same reason: the editor owns the save (it validates, it dispatches, it holds the pending
  // flag) and the surface around it only needs to know the moment it succeeded, so it can
  // close, advance to the next record, or do nothing at all. A refused save reports nothing,
  // which is what keeps a dialog open over the value that was refused.
  "onSaved",
  // The token a share shell minted, lifted to the caller. Also a report rather than an
  // override: the shell owns the token's whole lifecycle (minting on open, rotating,
  // revoking) and hands the result up because the caller is the one that knows what a link to
  // this resource looks like and what to say the link exposes.
  "onToken",
  "onDestroy",
  // A refusal from one of the row's nine verbs, named with the verb it came from.
  "onFailure",
  // A report of what a verb WOULD touch, so a surface can preview it: the gutter names the two
  // segments a merge would fold together while the pointer is over the control that folds them.
  "onMergePreview",
  // A dispatch that came back refused, handed to the host to report where it belongs on their
  // surface. The component never raises anything itself: where a refusal appears is a
  // rendering decision, the same one `SegmentRowFailure` crosses for the row verbs.
  "onRefused",
  // EVERY dispatch, refused or not, with its outcome and its latency. It sits beside
  // `onRefused` rather than replacing it and the difference is the audience: a refusal is
  // something to SHOW a reader, where this is something to record: one observer on the host,
  // reporting a human's click and an agent's run through the same channel. The studio swallows
  // an observer that throws, so a telemetry sink can never surface as a tool failure.
  "onDispatch",
  "onError",
  // A refusal of access the map reports for one of its own requests (a 401, a 402 or a 403),
  // handed to the host with its status and address. A report beside `onError`, which a refusal
  // never also reaches, and like it attached before the map's first request.
  "onAccessRequired",
  // The API refusing the browser's own session under a co-pilot run, a 401, handed to the host,
  // whose sign-in it is. A report rather than `onAccessRequired`: no map request is refused,
  // and what it asks is whether the person is still signed in, which only the host can answer.
  // `on<Noun>Refused`, as `onRefused` is the bus's, because the subject is the sign-in and not
  // the run the refusal arrived on.
  "onSignInRefused",
  "onHover",
  "onSegmentClick",
  "onWaypointClick",
  "onReady",
  "onUnavailable",
  // `on<Subject>Ready` / `on<Subject>Destroy`: lifecycle that has to say WHICH subject, for the
  // same reason `onToggle<Scope>` names its target: `<EditorMapView>` announces two things from
  // one load, the facade a control drives and the command surface a tool bus issues against, and
  // a bare `onReady` beside a bare `onDestroy` would leave a reader guessing which arrived. The
  // root `<MapView>` hands back one object and keeps the bare words, which is the rule working
  // rather than an inconsistency: the scope appears exactly when there is more than one subject
  // to name.
  "onClientDestroy",
  "onClientReady",
  "onMapReady",
  // Handed BACK by a hook rather than taken from a caller, so these keep the DOM's own words:
  // they are spread onto an input the consumer renders, and renaming them would mean the
  // consumer translating three props back into the names the element already expects.
  "onBlur",
  "onChange",
  "onFocus",
  "onKeyDown",
  "onMouseEnter",
  "onMouseLeave",
];
