// Core dsh-qa v0.1 contracts. The scenario/step/assertion shapes are the
// Replay (WP4) schema: QaScenario = { meta, target, steps[], assertions[] },
// lossless JSON only. Every step carries the act plus the assertion that must
// hold on the FRESH observation after that act; assertions[] are the final
// assertions evaluated after all steps.

import type { QaActionReceipt, QaEvidence } from './session/adapter.ts';
import type { QaSettlePolicy } from './session/settle.ts';
import type { QaLoginStateConfig } from './loginState.ts';

export type QaDriverKind = 'browser' | 'computer' | 'ios' | 'android';

/** Driver kinds dsh-qa v0.1 targets, in adapter registration order. */
export const QA_DRIVERS = ['browser', 'computer', 'ios', 'android'] as const;

/** The MCP tool surface the Explore agent drives; fixed for v0.1. */
export const QA_TOOL_NAMES = [
  'qa_session_start',
  'qa_observe',
  'qa_act',
  'qa_assert',
  'qa_evidence',
  'qa_record_export',
  'qa_replay_run',
  'qa_session_stop',
] as const;

export interface QaScenarioMeta {
  name: string;
  description: string;
  driver: QaDriverKind;
  /** Creation timestamp of the scenario file (ISO 8601). */
  createdAt: string;
  /** Deterministic informational notes (Explore visual findings surfaced as notes). */
  notes?: string[];
  /**
   * Scenario-level settle override recorded by qa_record_export from the Explore
   * session's effective policy (present only when it differs from the defaults),
   * and applied by qa_replay_run so replay judges the page with the same settle
   * policy Explore used. All fields optional; the loader validates positive
   * integers and clamps budgetMs <= QA_SETTLE_SCHEMA_BUDGET_MAX and the others
   * <= budgetMs.
   */
  settle?: QaSettleOverride;
}

/** Upper clamp for a persisted scenario settle override budget (ms). */
export const QA_SETTLE_SCHEMA_BUDGET_MAX = 15_000;

/** Optional per-field settle override for a scenario (meta.settle). */
export interface QaSettleOverride {
  budgetMs?: number;
  quietMs?: number;
  postChangeQuietMs?: number;
  intervalMs?: number;
  /** Adaptive (once-per-session widening) budget; 0 disables adaptation. */
  adaptiveBudgetMs?: number;
}

export interface QaScenarioTarget {
  /** How the driver reaches the app under test (fixture URL, app bundle id, or Android package). */
  launch: string;
  /** Android-only explicit component; additive to the package launch identity. */
  component?: string;
  /** Android-only explicit intent action. */
  androidAction?: string;
  /** Android-only validated string extras. */
  extras?: Record<string, string>;
  /**
   * Mobile-only durable device selector (ADDITIVE, schemaVersion stays 1):
   * the iOS simulator UDID or Android device serial the Explore session bound
   * to. Replay REFUSES to choose a connected default device; if the recorded
   * device is not present or the caller supplies qa_replay_run device_id, the
   * runtime override wins. Deliberately not coordinates/refs/PID.
   */
  deviceId?: string;
  /** Browser-only: owner-authorized, scoped login-state injection (see loginState.ts). */
  loginState?: QaLoginStateConfig;
  /**
   * Computer-only durable window selector (ADDITIVE, schemaVersion stays 1):
   * the Accessibility window title the Explore session bound to. Replay binds
   * the SAME window so a multi-window app cannot be replayed against the wrong
   * surface. Deliberately NOT the window number, PID, or any coordinate: those
   * are launch-ephemeral and are never serialized as a durable selector.
   */
  windowTitle?: string;
}

/** Semantic predicate a scenario action/assertion matches against observable nodes. */
export interface QaNodePredicate {
  role?: string;
  name?: string;
  tag?: string;
  /**
   * Mobile-only optional stable identifier (Android resourceId / iOS
   * accessibilityIdentifier). Export writes it when safe; names alone are only
   * used when uniquely provable. When present replay re-resolves by this exact
   * stable identity before any coordinate-derived dispatch.
   */
  identifier?: string;
  /**
   * ADDITIVE (QA-BL-064): the role the recorded live target carried when the
   * exporter chose a NAME-only predicate because the accessible name was
   * non-empty and unique in the recorded baseline view. Advisory only: the
   * loader accepts it and replay IGNORES it for matching. Role drift on real
   * pages (a server-rendered control replaced by a hydrated component that
   * renders the same name under a different role — Wikipedia's search input
   * textbox -> combobox) is exactly why the recorded role is a hint, never a
   * binding constraint. schemaVersion stays 1.
   */
  roleHint?: string;
}

/** QA-BL-064 disclosure for an action target resolved by the name-only fallback. */
export interface QaTargetResolutionDisclosure {
  mode: 'name-only';
  /** The role the recorded predicate pinned (may have drifted by the deciding view). */
  recordedRole: string;
  /** The role the uniquely-named node actually carried in the deciding view. */
  observedRole: string;
}

/** Model/harness provenance for a durable visual action (never raw pixels). */
export interface QaVisualGroundingProvenance {
  source: 'model-grounding' | 'harness-point' | 'replay-grounding';
  provider?: string;
  model?: string;
  /** Model-reported advisory confidence (0..1), not proof. */
  confidence?: number;
}

/**
 * A scenario action: the act plus a semantic target. Refs are opaque and
 * session-local, so scenarios address nodes semantically; the runner resolves
 * the target to a concrete ref from the current observation. Scroll has two
 * forms: scroll-to-target (semantic ref) and positional viewport scroll
 * (direction + optional amount); the exporter prefers the target form.
 *
 * Visual actions are computer-only CU v5 fallback steps. They deliberately
 * carry NO raw coordinates, capture SHA-256, observation id, or image path:
 * a durable selector is the target DESCRIPTION that Replay re-grounds against
 * a FRESH capture each run. Provenance is explicit model-dependence metadata,
 * never a deterministic action claim.
 */
export type QaScenarioAction =
  | { kind: 'click'; target: QaNodePredicate }
  | { kind: 'fill'; target: QaNodePredicate; text: string }
  | { kind: 'press'; target: QaNodePredicate; key: string }
  /** Computer-only: move focus to the resolved target. */
  | { kind: 'focus'; target: QaNodePredicate }
  /** Computer-only: type text into the resolved target (the computer analog of fill). */
  | { kind: 'type'; target: QaNodePredicate; text: string }
  /** Computer-only: press a key (optionally with modifiers) on the resolved target. */
  | { kind: 'key'; target: QaNodePredicate; key: string; modifiers?: string[] }
  | { kind: 'navigate'; url: string }
  /** Android-only: explicit component launch with validated string extras. */
  | { kind: 'android_intent'; component: string; extras?: Record<string, string>; action?: string }
  /**
   * Browser scroll-into-view (target only) OR computer container scroll
   * (target + direction + optional amount). The computer form preserves the
   * recorded direction/amount so replay reproduces the same scroll, never a
   * directionless scroll-into-view.
   */
  | { kind: 'scroll'; target: QaNodePredicate; direction?: 'up' | 'down'; amount?: 'line' | 'page' | number }
  | { kind: 'scroll'; direction: 'up' | 'down'; amount?: 'page' | number }
  | { kind: 'select'; target: QaNodePredicate; option: string }
  | { kind: 'hover'; target: QaNodePredicate }
  | { kind: 'visual_click'; targetDescription: string; provenance?: QaVisualGroundingProvenance }
  | {
      kind: 'visual_drag';
      targetDescription: string;
      toDescription: string;
      provenance?: QaVisualGroundingProvenance;
    }
  | {
      kind: 'visual_scroll';
      targetDescription: string;
      direction: 'up' | 'down';
      amount?: 'line' | 'page' | number;
      provenance?: QaVisualGroundingProvenance;
    };

export type QaAssertionKind = 'node-present' | 'node-absent' | 'page-url' | 'node-in-viewport' | 'node-value';

/**
 * Expected shape for a `node-value` assertion: the usual semantic predicate
 * plus the exact observable `value` the node must carry. Equality is EXACT
 * only — a contains/prefix form is deliberately NOT supported in v0.1: a
 * value is the driver-normalized current contents of a control, and a fill
 * proves itself by reproducing that exact value, so a weaker match would turn
 * a co-incidental substring (autocomplete, a shared prefix) into a false
 * green. The value is normalized exactly like the driver normalizes values
 * (trim, collapse whitespace, clip to 180) before comparison.
 */
export interface QaNodeValueExpectation extends QaNodePredicate {
  value: string;
}

export interface QaAssertion {
  kind: QaAssertionKind;
  /** Expected observation fragment (lossless JSON only), interpreted by kind. */
  expected: unknown;
  description?: string;
  /**
   * Optional container scope (ADDITIVE, schemaVersion stays 1; browser
   * driver contract v8). When present, Replay resolves this container in
   * the whole-page view by UNIQUE predicate (an ambiguous container is
   * refused with TARGET_NOT_UNIQUE, never guessed; one match in a truncated
   * view is NOT proven uniqueness — the runner escalates the whole-page
   * budget ONCE and refuses a still-truncated view with
   * INCONCLUSIVE_TRUNCATED naming the scope, QA-BL-054), observes WITHIN it,
   * and decides the assertion against that scoped view. Budgets and the
   * truncated flag are then subtree-relative. NOTE (QA-BL-052 / C2): even a
   * complete scoped view makes node-absent pass only when the deciding
   * observation carries coverage.verified: true (the driver's bounded
   * closed-shadow-root probe, contract v9 Phase C). A scoped proof is never
   * decided (or reported) as if it were a whole-page proof.
   */
  scope?: QaScenarioAssertionScope;
}

/**
 * Predicate naming the container a scoped assertion is decided inside.
 *
 * QA-BL-054: `name` may be the EMPTY STRING — an unnamed container is the
 * common case and the empty name is an exact-match predicate value, never a
 * missing one. `tag` is OPTIONAL and additive: export adds it only when
 * role+name alone is ambiguous in the recorded baseline and the container's
 * tag disambiguates ("role+name, plus tag when needed").
 */
export interface QaScenarioAssertionScope {
  role: string;
  name: string;
  tag?: string;
  /**
   * ADDITIVE (QA-BL-062, amended QA-BL-069): the container's semantic
   * ancestor PATH from record-time ancestry — the parentRef chain of an
   * observation that contained the container as a NON-root node (typically
   * the whole-page baseline), outermost first. Replay resolves it
   * TOP-DOWN: the outermost ancestor in the whole-page view, then each
   * next item inside a settled scoped view of its parent, then the
   * container itself (see TRUNCATION.md). A path is a DISCRIMINATOR,
   * never a proof: it can only ever locate a container; uniqueness must be
   * proven per level at replay time.
   *
   * QA-BL-069 path durability: an item may OMIT `name` — it is then
   * matched by role (+ tag when recorded) only. Export omits the name
   * exactly when the ancestor is a CONTENT-NAMED container role
   * (search/region/list/listbox/group/navigation/main/form/table/menu)
   * whose aggregated name exceeds 80 chars (it concatenates descendant
   * text and changes with collapse state / render timing), or when the
   * name is empty; otherwise the item records { role, name } and `tag`
   * rides only where the name is omitted (an extra discriminator, never
   * required). NEVER manufactured from a scoped root's parentRef:null —
   * that means "no emitted ancestor in this scoped view", not "document
   * top". Omitted when no recorded observation has real ancestry for the
   * container.
   */
  path?: QaScopePathItem[];
}

/**
 * One hop of a recorded semantic ancestor path (QA-BL-062/069): a
 * DISCRIMINATOR, never a proof. `role` is always required; `name` is
 * compared only when recorded (export omits it for content-named
 * containers whose aggregated name is order-fragile or empty — see
 * QaScenarioAssertionScope.path); `tag` is compared only when recorded.
 */
export interface QaScopePathItem {
  role: string;
  name?: string;
  tag?: string;
}

/**
 * ADDITIVE (QA-BL-069): one level of the scoped path walk. `level` is
 * 1-based (1 = outermost recorded ancestor; the last level is the
 * container itself — for a scope without a path the container is the only
 * level). `what` is the human-readable discriminator matched at that
 * level. `resolution`: 'proven' = exactly one match in a COMPLETE parent
 * view; 'provisional' = exactly one match in a still-truncated parent
 * view (or, at export time, a level no recorded view could verify);
 * 'not-located' = zero matches in a still-truncated parent view (the walk
 * stops there; the step is INCONCLUSIVE_TRUNCATED, never a failure).
 */
export interface QaScopeWalkLevel {
  level: number;
  what: string;
  resolution: 'proven' | 'provisional' | 'not-located';
}

/**
 * ADDITIVE (QA-BL-073): the driver's verbatim refusal detail for a `within`
 * read during the scoped path walk that refused TARGET_CHANGED (the
 * ancestor/container changed identity between the parent read and the scoped
 * read — the same identity-staleness churn the dispatch retry handles, on
 * the walk instead). The bounded walk retry re-resolves the level from the
 * level above until it resolves or the settle budget is exhausted; when it
 * exhausts, the step is `inconclusive` with reason INCONCLUSIVE_UNSTABLE and
 * this field carries the LAST refusal: the level that refused (`level` is
 * 1-based — the last level is the container itself), the human-readable
 * discriminator matched there (`what`), and the driver's additive
 * `changed`/`before`/`after` (the identity fields that differed and their
 * safe-subset snapshots) verbatim, so triage sees WHAT kept changing.
 * `REF_UNKNOWN` / `OBSERVATION_REQUIRED` / `SCOPE_UNAVAILABLE` and every
 * policy refusal are never retried and never produce this field — they stay
 * hard failures with their own code. schemaVersion stays 1.
 */
export interface QaScopeIdentityRefusal {
  level: number;
  what: string;
  /** Always TARGET_CHANGED: the ONLY driver code the walk retry handles. */
  code: 'TARGET_CHANGED';
  /** The driver's verbatim reason, when one rode on the refusal. */
  reason?: string;
  /** The identity fields that differed, in the driver's stable order (e.g. ['name'], ['detached']). */
  changed?: unknown;
  /** Safe-subset snapshot of the OBSERVED candidate (role/name/tag/disabled/visible), verbatim. */
  before?: unknown;
  /** Safe-subset snapshot of the LIVE element, verbatim. */
  after?: unknown;
}

/**
 * A visual assertion: ADVISORY in Replay (executed, recorded, never affects
 * pass/fail) and a first-class finding in Explore. Its model verdict is
 * inherently non-deterministic, so it lives in a dedicated schema field that
 * the determinism comparison excludes by schema — never by ad-hoc filtering.
 */
export interface QaVisualAssertion {
  kind: 'visual';
  question: string;
  description?: string;
}

/**
 * Trust label carried by every advisory `reasoning` string.
 *
 * Live evidence (deepseek-v4-flash-vision-exp, real capture of the current
 * Wikipedia header): asked whether a serif "WIKIPEDIA" wordmark was present the
 * model returned the CORRECT verdict 'yes' at confidence 1.00 — and then
 * narrated "...with the puzzle globe logo", a logo that is NOT on that page
 * (a separate assertion in the same session correctly answered 'no' to "is the
 * puzzle globe present" at 0.97). The verdict was right; the narration was
 * invented. Therefore `verdict` + `confidence` are the model's answer and the
 * only part a consumer may act on, while `reasoning` is unverified narration
 * that may contain fabricated detail and must never be quoted as observed fact.
 */
export const QA_ADVISORY_REASONING_TRUST = 'unverified-model-narration';

export type QaAdvisoryReasoningTrust = typeof QA_ADVISORY_REASONING_TRUST;

/**
 * One advisory visual finding recorded in a report. `reason` carries a stable
 * code when the verdict degraded (e.g. 'vision-model-unavailable'); the
 * question and reasoning pass through the redaction engine like any other
 * value.
 */
export interface QaAdvisoryResult {
  kind: 'visual';
  question: string;
  verdict: 'yes' | 'no' | 'unclear';
  confidence: number;
  reasoning: string;
  /**
   * Always QA_ADVISORY_REASONING_TRUST. This is an ADDITIVE field (schemaVersion
   * stays 1): `reasoning` keeps its name and meaning, and this adjacent flag
   * carries the warning semantics so a machine consumer of report.json /
   * report.jsonl cannot read narration as observed fact. See
   * docs/REDACTION_SPEC.md section 7.3.
   */
  reasoningTrust: QaAdvisoryReasoningTrust;
  reason?: string;
  description?: string;
  /** Structured reference to the captured PNG (projected through the whitelist). */
  artifact?: QaArtifact;
  /**
   * Settle window the capture's observation was taken from (ADDITIVE, present
   * only when the capture was taken from a fresh settled observation — never
   * when the caller pinned an exact observation). `stable === false` means the
   * view never stopped changing inside the budget, so the advisory verdict sits
   * on an unstable view. Advisory semantics are unchanged either way.
   */
  settle?: { stable: boolean; passes: number; budgetMs: number };
  /**
   * Present exactly when `settle.stable === false`: the capture's observation
   * never settled, so the advisory verdict is over a view that proves nothing.
   * Rendered next to the verdict in report.md / report.json.
   */
  captureSettled?: false;
}

export interface QaStep {
  /** 1-based step ordinal; must equal its position in steps[]. */
  index: number;
  /** Natural-language intent recorded by Explore; Replay asserts on it. */
  intent: string;
  /** The act to perform. */
  action: QaScenarioAction;
  /** Assertion evaluated against the FRESH observation after this step's act. */
  assert: QaAssertion;
  /**
   * ADDITIVE (QA-BL-067, completes QA-BL-058): the FINAL record-time proof
   * refusal Explore disclosed for this step's action — the scoped proof read
   * refused (an action taken from a scoped baseline whose rootRef the driver
   * refused: OBSERVATION_REQUIRED when no scope root was retained,
   * SCOPE_UNAVAILABLE when a retained root was released, or the identity
   * anchor refused), or the ONE scroll-proof escalation refused. `reason` is from the fixed vocabulary
   * (target-not-in-baseline, container-not-in-view, escalated-window-unstable,
   * target-not-returned, target-not-in-viewport, anchor-not-connected,
   * anchor-not-contained, anchor-unavailable) and `code` carries the driver's
   * machine code when the driver threw. Present exactly when Explore recorded
   * one; replay copies it onto the step result and report.md prints it on the
   * step line.
   */
  escalationRefused?: { code?: string; reason: string };
}

/**
 * Version of the SCENARIO file contract — distinct from QaRunReport's own
 * `schemaVersion`, which versions the report. It covers interpretation, not
 * just syntax: bump it when the same JSON would resolve a target, select a
 * proof, or decide a verdict differently, NOT when a field is merely added.
 *
 * Scenarios written before versioning existed carry no field at all and are
 * read as this version. A scenario declaring a HIGHER version is refused
 * rather than replayed under today's rules — the loader validates syntax and
 * can never notice that unchanged JSON has started meaning something else.
 */
export const QA_SCENARIO_SCHEMA_VERSION = 1;

export interface QaScenario {
  /**
   * Absent on scenarios exported before versioning; written on every new
   * export. See QA_SCENARIO_SCHEMA_VERSION.
   */
  schemaVersion?: number;
  meta: QaScenarioMeta;
  target: QaScenarioTarget;
  steps: QaStep[];
  /** Final assertions evaluated against the final observation (after all steps). */
  assertions: QaAssertion[];
  /** Advisory visual assertions, evaluated and recorded but never affecting status. */
  advisory?: QaVisualAssertion[];
}

/**
 * Three-state run status (QA-BL-062, Codex consult #2 decision (b), amended
 * QA-BL-069, unified by owner decision 2026-09-18).
 *
 * 'pass' requires every required step AND final assertion to be fully proven.
 *
 * 'inconclusive' means at least one result COULD NOT BE PROVEN while nothing
 * was definitely wrong — a provisionally resolved scope (INCONCLUSIVE_SCOPE),
 * a container the truncated view could not locate, a settle window that never
 * stabilized (INCONCLUSIVE_UNSTABLE), a view too truncated to support an
 * absence (INCONCLUSIVE_TRUNCATED), or coverage the driver never verified
 * (COVERAGE_UNVERIFIED). These used to split between 'inconclusive' and
 * 'fail' even though they all mean the same thing, so a tool that could not
 * see told users their application had regressed.
 *
 * 'fail' is reserved for a DEFECT the run actually observed — an assertion
 * refuted by evidence, a rejected or failed receipt. Presence is sound
 * evidence whatever the coverage state, so a node that IS observed disproves
 * `node-absent` and fails normally.
 *
 * 'inconclusive' is never green: a gate keyed on `status === 'pass'` refuses
 * it. PASS stays reserved for proven resolution — a provisionally resolved
 * container can never produce a green, because replay may have selected the
 * wrong counterpart.
 */
export type QaRunStatus = 'pass' | 'inconclusive' | 'fail' | 'blocked';

export interface QaObservedNode {
  role: string;
  name: string;
  tag: string;
  /** Mobile-only stable identifier echoed from a node predicate (iOS/Android). */
  identifier?: string;
}

/**
 * Stable reason code recorded when an assertion's outcome could NOT be proven
 * because the observation it was decided against was truncated at its node
 * budget.
 *
 * Observations are budget-limited (QaObservation.truncated): a node that
 * genuinely exists can fall outside the returned window. "Not in the returned
 * nodes" therefore does not mean "not on the page", so a claim that depends on
 * having seen the WHOLE view — every node-absent claim, and any node-present /
 * node-in-viewport claim that found nothing — is unprovable against a truncated
 * view. Such a claim fails CLOSED and carries this code, which is deliberately
 * distinct from an ordinary failure: "we did not see it" is not "it is not
 * there", and reporting the first as the second is a silent false green.
 */
export const QA_INCONCLUSIVE_TRUNCATED = 'INCONCLUSIVE_TRUNCATED';

export type QaInconclusiveReason = typeof QA_INCONCLUSIVE_TRUNCATED | typeof QA_COVERAGE_UNVERIFIED;

/**
 * Stable reason code recorded when an assertion (or a post-action consequence)
 * could NOT be proven because the bounded settle window never reached a stable
 * view. It is the fail-closed twin of `QA_INCONCLUSIVE_TRUNCATED`: that code
 * means "the view was incomplete (truncated at its node budget)", this one
 * means "the view never stopped changing within the settle budget". Both are
 * honest non-results, never an ordinary failure, and never a pass.
 */
export const QA_INCONCLUSIVE_UNSTABLE = 'INCONCLUSIVE_UNSTABLE';

export type QaInconclusiveCode =
  | typeof QA_INCONCLUSIVE_TRUNCATED
  | typeof QA_INCONCLUSIVE_UNSTABLE
  | typeof QA_COVERAGE_UNVERIFIED
  | typeof QA_INCONCLUSIVE_SCOPE;

/**
 * Stable reason code for a REPLAY action target that matches more than one
 * observable node. Export already refuses to write such a scenario
 * (TARGET_NOT_UNIQUE exclusion); replay re-checks the same uniqueness before
 * dispatching, because acting on the FIRST of several same-named nodes would
 * be a guess, and a twin that already holds the recorded value would turn a
 * node-value assertion into a false green. Same vocabulary as export.
 */
export const QA_TARGET_NOT_UNIQUE = 'TARGET_NOT_UNIQUE';

/**
 * Stable reason code recorded when a SCOPED step's container was resolved
 * PROVISIONALLY (exactly one predicate/path match in a still-truncated
 * whole-page view): the uniqueness of the container is unproven, so the
 * step's assertion can never earn a pass — the result carries
 * scopeResolution: 'provisional' and this code instead (QA-BL-062). It is
 * NOT a run failure: nothing definitely failed, so the run aggregates to
 * 'inconclusive' when at least one required result carries it. The copied
 * final assertion inherits the same marking.
 */
export const QA_INCONCLUSIVE_SCOPE = 'INCONCLUSIVE_SCOPE';

/**
 * Stable reason code recorded when an otherwise-passing `node-absent` could
 * NOT be proven because the deciding observation carries no affirmative
 * coverage evidence (`QaObservation.coverage.verified !== true`).
 *
 * QA-BL-052 containment: a COMPLETE view still cannot prove absence while the
 * driver has not verified the observation's boundaries — closed shadow roots
 * inside the subtree are neither pierced nor counted, and slot assignment may
 * be unresolved, so a complete-looking view can silently miss nodes. "No
 * observable node matched" is therefore UNPROVEN, never "absent", and the
 * assertion fails closed with this code (scoped AND whole-page views alike).
 * A returned matching node still fails the assertion normally. The gate is
 * per-observation evidence, never a driver version: the moment the deciding
 * observation reports `coverage.verified: true` (the driver's bounded
 * closed-shadow-root probe, contract v9 Phase C) the proven-absence pass
 * returns. A probe that did NOT complete (over-budget / cdp-unavailable /
 * root-unresolved / error) or found roots marks the view truncated (the
 * driver's shadow-coverage-unverified / closed-shadow-root reasons), so those
 * outcomes fail closed as QA_INCONCLUSIVE_TRUNCATED instead; this code covers
 * the COMPLETE-but-unverified case (reason "skipped" or no coverage field).
 */
export const QA_COVERAGE_UNVERIFIED = 'COVERAGE_UNVERIFIED';

/**
 * Stable EXPORT-exclusion code recorded when a scoped proof observation could
 * NOT be exported with its container scope because the container predicate is
 * not proven durable: it must match EXACTLY ONE node (role+name, plus tag
 * when needed to disambiguate) in a COMPLETE recorded baseline observation.
 * A scoped proof is never silently exported as a whole-page one — the step is
 * excluded instead (QA-BL-054).
 */
export const QA_SCOPE_NOT_DURABLE = 'SCOPE_NOT_DURABLE';

/** Machine codes a run failure may carry (QaRunFailure.code); open for future codes. */
export type QaFailureCode =
  | typeof QA_INCONCLUSIVE_UNSTABLE
  | typeof QA_INCONCLUSIVE_TRUNCATED
  | typeof QA_COVERAGE_UNVERIFIED
  | typeof QA_TARGET_NOT_UNIQUE
  | (string & {});

/**
 * Completeness context of the view an assertion was decided against.
 *
 * This is an ADDITIVE field (schemaVersion stays 1) and is present ONLY when
 * truncation actually touched the decision OR the deciding view was scoped
 * (browser driver contract v8), so a result taken from a complete WHOLE-PAGE
 * view is unchanged byte for byte. When it IS present, a human triaging
 * report.json / report.md / report.jsonl can tell "not present" apart from
 * "we could not see the whole page" — and, via `scope`, "absent from the
 * whole page" apart from "absent from this container" (the latter now
 * provable, the former still not).
 */
export interface QaViewCompleteness {
  /** Whether the FINAL deciding view was still truncated at its node budget. */
  truncated: boolean;
  /**
   * Node budget the DECIDING observation actually applied, reported from the
   * driver's own limits (after its clamp); null means the driver did not
   * report one. Never a requested budget: a 500-node request that the browser
   * clamped to 100 reports 100, and the observation's own `truncated` flag —
   * not this number — is the ground truth for completeness.
   */
  nodeBudget: number | null;
  /**
   * ADDITIVE: every reason the deciding view is partial, in the DRIVER's
   * vocabulary (iframe-not-traversed, scan-window-exceeded,
   * node-budget-exceeded, byte-budget-exceeded, closed-shadow-root,
   * shadow-coverage-unverified, ...). Absent when the driver reported none —
   * the QA layer never invents reasons, and the remedies differ per reason
   * (a budget raise cannot fix an iframe or a closed shadow root).
   */
  truncationReasons?: string[];
  /**
   * ADDITIVE (driver contract v9): the deciding view's count of
   * semantic-selector matches the visibility gate skipped (hidden or
   * zero-rect elements) within the scanned range — a diagnostic of the
   * observable-node projection, never a truncation reason. Absent when the
   * driver reported none; report.md names it on the completeness line.
   */
  hiddenMatches?: number;
  /**
   * ADDITIVE (driver contract v9): true whenever collection stopped early
   * (scan window, node budget, byte budget), i.e. hiddenMatches is a LOWER
   * BOUND of the subtree's gate-skipped matches. Always paired with
   * hiddenMatches.
   */
  hiddenMatchesPartial?: boolean;
  /**
   * ADDITIVE (driver contract v9, Phase C): the deciding view's per-
   * observation coverage evidence (the bounded closed-shadow-root probe's
   * outcome), present exactly for ABSENCE decisions — the gate that decides
   * them. coverage.verified === true is the evidence a passing node-absent
   * rests on; a probe that found roots or did not complete keeps the result
   * INCONCLUSIVE_TRUNCATED / COVERAGE_UNVERIFIED with the driver's reason in
   * detail and truncationReasons.
   */
  coverage?: {
    verified: boolean;
    closedShadowRoots: number;
    probedNodes: number;
    reason?: string;
  };
  /** Whether one bounded budget escalation was performed before deciding. */
  escalated: boolean;
  /**
   * Whether this outcome depends on the view being complete (unproven if it
   * is not). False when the view WAS complete and the refusal is
   * QA_COVERAGE_UNVERIFIED instead: there the nodes are not the problem,
   * the unverified observation boundaries are.
   */
  outcomeDependsOnCompleteView: boolean;
  /**
   * ADDITIVE (browser driver contract v8): the scope of the DECIDING view
   * when it was a scoped observation — the { role, name } of the container
   * the assertion was decided inside. Present exactly when the deciding view
   * was scoped (complete or truncated); absent means the deciding view was
   * whole-page. This is what lets a reader tell "absent from this container"
   * apart from "absent from the whole page" — and since QA-BL-052 NEITHER
   * passes until the deciding observation's coverage is verified
   * (coverage.verified: true).
   */
  scope?: { role: string; name: string };
  /**
   * Present exactly when the outcome could not be proven from the view as
   * reported: INCONCLUSIVE_TRUNCATED for an incomplete view, or
   * COVERAGE_UNVERIFIED when the view was complete but its boundaries
   * (closed shadow roots, slot assignment) were not verified — an absence
   * claim is UNPROVEN either way.
   */
  reason?: QaInconclusiveReason;
  /** Deterministic, human-readable explanation naming the applied budget, the scope, and the reasons. */
  detail: string;
}

export interface QaStepResult {
  index: number;
  intent: string;
  /**
   * Three-state (QA-BL-062, amended QA-BL-069, QA-BL-070, QA-BL-073):
   * 'inconclusive' when the result is provisional (INCONCLUSIVE_SCOPE), OR
   * the scoped container could not be located in a still-truncated view
   * (INCONCLUSIVE_TRUNCATED with scopeNotLocated: true), OR the target
   * kept changing identity between resolution and dispatch for the whole
   * settle budget (INCONCLUSIVE_UNSTABLE with targetChangedRetries —
   * nothing definitely failed: the page did not hold still), OR a `within`
   * read of the scoped path walk kept refusing TARGET_CHANGED for the whole
   * settle budget (INCONCLUSIVE_UNSTABLE with scopeIdentityRefusal naming
   * the level — same classification, same counter), never passed.
   */
  status: 'pass' | 'inconclusive' | 'fail';
  action: QaScenarioAction;
  receipt: QaActionReceipt | null;
  /** Session-core outcome for the act: 'ok' | 'unknown' | 'failed'. */
  outcome: 'ok' | 'unknown' | 'failed';
  assertion: QaAssertion;
  assertionPassed: boolean;
  /** Observed fragment the assertion was evaluated against (lossless JSON). */
  observed: unknown;
  expected: unknown;
  /** Completeness of the deciding view; present only when truncation touched the decision. */
  completeness?: QaViewCompleteness;
  /**
   * ADDITIVE (QA-BL-062, amended QA-BL-069): how the scoped container was
   * resolved for this step. With a recorded ancestor path, resolution is
   * judged PER LEVEL (see QaScopeWalkLevel): 'proven' only when EVERY
   * level was matched exactly once in a COMPLETE parent view;
   * 'provisional' when every level matched exactly once but at least one
   * parent view was still truncated (on a >100-node page the whole-page
   * top level always is) — the step then carries reason
   * INCONCLUSIVE_SCOPE and can never be passed:true. Without a path the
   * flat rule applies: 'proven' = exactly one predicate match in a
   * COMPLETE whole-page view. Present exactly when the step's assertion
   * carried a container scope AND the container was located.
   */
  scopeResolution?: 'proven' | 'provisional';
  /**
   * ADDITIVE (QA-BL-069): per-level resolution of the scoped path walk
   * (see QaScopeWalkLevel) — outermost ancestor first, the container last.
   * Present exactly when the step's assertion carried a container scope;
   * for a scope without a recorded path it carries the single container
   * level. report.md names each level's resolution.
   */
  scopeLevels?: QaScopeWalkLevel[];
  /**
   * ADDITIVE (QA-BL-069): true when the scoped container could NOT be
   * located because zero matches occurred in a still-truncated view (at
   * some level of the path walk): the container may exist outside the
   * returned window, so NOTHING definitely failed — the step is
   * 'inconclusive' with reason INCONCLUSIVE_TRUNCATED, never a failure.
   * Mutually exclusive with scopeResolution.
   */
  scopeNotLocated?: true;
  /**
   * ADDITIVE (QA-BL-062): escalationRefused-style disclosure recorded on the
   * step when the replayed scoped scroll's identity anchor REFUSED the proof
   * (a lost binding, connected:false, contained:false, a null anchor ref, an
   * off-viewport anchored node, or an anchor bound to a DIFFERENT node than
   * the asserted target). The step is then INCONCLUSIVE_SCOPE and the reason
   * names the anchor truth — never a predicate reselect.
   */
  scopeRefusal?: { code?: string; reason: string };
  /**
   * ADDITIVE (QA-BL-067): the FINAL record-time proof refusal the exported
   * scenario step carries (see QaStep.escalationRefused), copied verbatim onto
   * the step result so report.md's step lines surface it. Present exactly when
   * the scenario step recorded one; never synthesized by replay.
   */
  escalationRefused?: { code?: string; reason: string };
  /**
   * Stable machine code when the assertion was refused for a structural reason
   * (TARGET_NOT_UNIQUE, VALUE_WITHHELD / VALUE_SECURE / VALUE_TRUNCATED, ...)
   * rather than an ordinary value mismatch. ADDITIVE: schemaVersion stays 1.
   */
  reason?: string;
  /**
   * Bounded-retry accounting for a positive-existence assertion that was
   * re-observed: how many settled observations it was evaluated against, and
   * the wall-clock time that took. Present only when a retry actually ran
   * (attempts > 1). ADDITIVE: schemaVersion stays 1, and both fields are
   * excluded from the determinism projection (they are duration, not outcome).
   */
  attempts?: number;
  elapsedMs?: number;
  /**
   * ADDITIVE (QA-BL-064): how a drifted ACTION target was resolved. Present
   * when the recorded role+name predicate had ZERO matches in the deciding
   * view and EXACTLY ONE node carried the same non-empty accessible name
   * under a different role (role drift: a server-rendered control replaced
   * by a hydrated component — Wikipedia's search input textbox -> combobox):
   * the runner fell back to that name-only match instead of failing, and
   * discloses the drift here and in report.md. Absent for strict matches and
   * for refusals (which carry the failure message instead). schemaVersion
   * stays 1.
   */
  targetResolution?: QaTargetResolutionDisclosure;
  /**
   * ADDITIVE (QA-BL-064, amended QA-BL-070, QA-BL-073): how many times the
   * driver REFUSED with TARGET_CHANGED (identity staleness: the page
   * replaced or renamed the bound element between resolution and its use,
   * and NOTHING was dispatched) before the bounded identity retry stopped.
   * QA-BL-073: ONE shared counter — a dispatch refusal and a refusal thrown
   * by a `within` read during the scoped path walk count into the SAME
   * number (both are the same churn, and the step is classified once, so a
   * sibling counter would add report surface for no triage benefit). The
   * runner retries WITHIN the session settle budget — for the dispatch: a
   * fresh settled observation, a re-resolution of the SAME semantic target,
   * and a re-dispatch; for the walk: a re-resolution of the refused level
   * from the level ABOVE with a fresh settled read — widening the budget
   * ONCE through the shared session gate when the retry exhausts it (the
   * QA-BL-039/041 machinery assertions use). Only the identity-staleness
   * code TARGET_CHANGED is ever retried; every other rejection
   * (safety/policy, REF_UNKNOWN, OBSERVATION_REQUIRED,
   * SCOPE_UNAVAILABLE) stays a hard stop with the field absent. When the
   * budget is exhausted with the identity still changing, the step is
   * 'inconclusive' with reason INCONCLUSIVE_UNSTABLE and assertionPassed
   * false (the page did not hold still, so the step is unproven — NEVER an
   * ordinary failure); for the dispatch the final receipt (with the
   * driver's verbatim reason and any additive fields) rides as `receipt`,
   * and for the walk the driver's changed/before/after ride on
   * `scopeIdentityRefusal`. Excluded from the determinism projection (a
   * duration artifact, like attempts/elapsedMs). schemaVersion stays 1.
   */
  targetChangedRetries?: number;
  /**
   * ADDITIVE (QA-BL-070, amended QA-BL-073): the exhaustion message for a
   * step whose bounded identity retry exhausted its settle budget. Dispatch
   * form: "the target kept changing identity between resolution and
   * dispatch for the whole settle budget (N retries): the page did not hold
   * still, so the step is unproven". Walk form (QA-BL-073, names the
   * level): "path level N (<what>) kept changing identity for the whole
   * settle budget (N retries): the page did not hold still, so the step is
   * unproven". Both add the once-only widening clause when one happened.
   * Present exactly when the bounded identity retry exhausted its budget
   * (step status 'inconclusive', reason INCONCLUSIVE_UNSTABLE). Excluded
   * from the determinism projection (it names the retry count).
   * schemaVersion stays 1.
   */
  message?: string;
  /**
   * ADDITIVE (QA-BL-073): the driver's verbatim refusal detail when a
   * `within` read during the scoped path walk kept refusing TARGET_CHANGED
   * until the settle budget was exhausted (see QaScopeIdentityRefusal).
   * Present exactly when the walk's bounded identity retry exhausted (the
   * step then carries reason INCONCLUSIVE_UNSTABLE, the level-naming
   * `message`, and the shared targetChangedRetries). Excluded from the
   * determinism projection (it names the retry that exhausted).
   * schemaVersion stays 1.
   */
  scopeIdentityRefusal?: QaScopeIdentityRefusal;
  /**
   * ADDITIVE (QA-BL-073, driver 677cdc2): true when a scoped read of this
   * step reported `scope.nameChanged` — an informational name-only change
   * on a CONTENT-named container (its aggregated accessible name tracks
   * descendant text while the element stays the same node, so the driver
   * resolves the within read instead of refusing TARGET_CHANGED). Purely
   * informational, never a refusal and never a classification input: the
   * step is unaffected, and report.md prints the line so triage sees the
   * container's name moved between reads. Absent when no scoped read
   * reported one. schemaVersion stays 1.
   */
  scopeNameChanged?: true;
}

export interface QaAssertionResult {
  kind: QaAssertionKind;
  description?: string;
  passed: boolean;
  expected: unknown;
  observed: unknown;
  /**
   * ADDITIVE (browser driver contract v8): echo of the scenario assertion's
   * container scope (QaAssertion.scope), verbatim — including an empty
   * `name` and an optional disambiguating `tag` (QA-BL-054). Present exactly
   * when the replayed assertion carried one, so a final-assertion result is
   * never read as a whole-page claim when it was decided inside a container.
   * Step results carry the same information through their full `assertion`
   * echo.
   */
  scope?: QaScenarioAssertionScope;
  /** Completeness of the deciding view; present only when truncation touched the decision or the view was scoped. */
  completeness?: QaViewCompleteness;
  /**
   * ADDITIVE (QA-BL-062, amended QA-BL-069): how the scoped container was
   * resolved for this assertion — per-level for a recorded ancestor path,
   * flat otherwise (see QaStepResult.scopeResolution). A final assertion
   * copied from a provisionally resolved scoped scroll-proof step
   * INHERITS the step's 'provisional' marking (and its INCONCLUSIVE_SCOPE
   * reason) — it can never report passed:true.
   */
  scopeResolution?: 'proven' | 'provisional';
  /**
   * ADDITIVE (QA-BL-069): per-level resolution of the scoped path walk
   * (see QaScopeWalkLevel). See QaStepResult.scopeLevels; report.md names
   * each level's resolution.
   */
  scopeLevels?: QaScopeWalkLevel[];
  /**
   * ADDITIVE (QA-BL-069): true when the scoped container could NOT be
   * located because zero matches occurred in a still-truncated view — the
   * result is inconclusive (INCONCLUSIVE_TRUNCATED), never a failure.
   */
  scopeNotLocated?: true;
  /**
   * ADDITIVE (QA-BL-062): the identity-anchor refusal disclosure inherited
   * from the step this final assertion copies (see QaStepResult.scopeRefusal).
   */
  scopeRefusal?: { code?: string; reason: string };
  /**
   * Stable machine code when the assertion was refused for a structural reason
   * (TARGET_NOT_UNIQUE, VALUE_WITHHELD / VALUE_SECURE / VALUE_TRUNCATED, ...)
   * rather than an ordinary value mismatch. ADDITIVE: schemaVersion stays 1.
   */
  reason?: string;
  /**
   * Bounded-retry accounting (see QaStepResult.attempts). Present only when a
   * retry actually ran. ADDITIVE and excluded from the determinism projection.
   */
  attempts?: number;
  elapsedMs?: number;
  /**
   * ADDITIVE (QA-BL-073): the shared TARGET_CHANGED retry count for a final
   * assertion whose scoped path walk kept refusing identity until the settle
   * budget was exhausted (see QaStepResult.targetChangedRetries — the same
   * counter, the same classification: the assertion is inconclusive with
   * reason INCONCLUSIVE_UNSTABLE, never a failure). Excluded from the
   * determinism projection. schemaVersion stays 1.
   */
  targetChangedRetries?: number;
  /**
   * ADDITIVE (QA-BL-073): the level-naming exhaustion message for a final
   * assertion whose walk identity retry exhausted its budget (see
   * QaStepResult.message). Excluded from the determinism projection.
   * schemaVersion stays 1.
   */
  message?: string;
  /**
   * ADDITIVE (QA-BL-073): the driver's verbatim within-refusal detail when
   * the final assertion's walk identity retry exhausted (see
   * QaStepResult.scopeIdentityRefusal). Excluded from the determinism
   * projection. schemaVersion stays 1.
   */
  scopeIdentityRefusal?: QaScopeIdentityRefusal;
  /**
   * ADDITIVE (QA-BL-073): true when a scoped read of this assertion reported
   * the informational `scope.nameChanged` (see QaStepResult.scopeNameChanged).
   * Informational only, never a refusal. schemaVersion stays 1.
   */
  scopeNameChanged?: true;
}

export interface QaReproductionStep {
  index: number;
  intent: string;
  action: QaScenarioAction;
  observed: unknown;
  expected: unknown;
  receipt: QaActionReceipt | null;
}

export interface QaRunFailure {
  /** 1-based failing step index, or null when a final assertion failed. */
  stepIndex: number | null;
  message: string;
  /**
   * Stable machine code when the failure is a recognized non-result or
   * structural refusal (INCONCLUSIVE_UNSTABLE, INCONCLUSIVE_TRUNCATED,
   * TARGET_NOT_UNIQUE, ...) instead of an ordinary assertion failure.
   * ADDITIVE: schemaVersion stays 1; ordinary failures omit it.
   */
  code?: QaFailureCode;
  reproduction: QaReproductionStep[];
}

/**
 * A structured artifact/evidence path in a QaRunReport. "path" is an absolute
 * filesystem path under a configured redaction root (workspace/temp/artifacts)
 * and is projected through the dedicated fail-closed path whitelist
 * (projectArtifactPath), not the free-text redaction engine. "kind" is a
 * free-text label (e.g. "screenshot", "trace", "evidence") that still passes
 * through the normal engine.
 */
export interface QaArtifact {
  path: string;
  kind: string;
}

/**
 * Counts of step action receipts by driver status, plus a transparency warning
 * when zero receipts were confirmed. This is ADDITIVE (schemaVersion stays 1):
 * it is derived deterministically from steps[].receipt and lets a reader tell a
 * run that passed on a confirmed dispatch from one that passed only because the
 * settled observation decided an unknown/rejected receipt. It never changes the
 * run status (the decide-by-observation policy is unchanged).
 */
export interface QaReceiptSummary {
  confirmed: number;
  unknown: number;
  rejected: number;
  failed: number;
  /** Non-null receipt count across all steps (confirmed + unknown + rejected + failed). */
  total: number;
  /** Present only when zero receipts were confirmed but at least one was dispatched. */
  warning?: string;
}

/**
 * Fixed warning text emitted when a run dispatched at least one action but none
 * was confirmed by the driver — the outcomes were decided by settled observation
 * alone. Transparency, not a status change.
 */
export const QA_NO_CONFIRMED_RECEIPTS_WARNING =
  'no action dispatch was confirmed by the driver; outcomes were decided by settled observation only';

/**
 * Structured marker for a failed evidence collection, replacing the old silent
 * `evidence: null`. `reason` is the (redacted) error message.
 */
export interface QaEvidenceCollectionFailure {
  status: 'collection-failed';
  reason: string;
}
/**
 * The widening a run (or session) performed, recorded so report.json/report.md
 * can show whether/when the settle budget widened and why. `at` is the step
 * index where it happened, 'initial' when it happened on the run's initial
 * observation, or 'final' when a final assertion's retry widened it.
 */
export interface QaSettleWidening {
  fromMs: number;
  toMs: number;
  at: number | 'initial' | 'final';
  /**
   * Why the budget widened: 'unstable' (a settle window still churning at the
   * budget) or 'assertion-retry' (a positive-existence assertion retry that
   * exhausted its budget without finding its target). ADDITIVE: schemaVersion
   * stays 1.
   */
  cause: 'unstable' | 'assertion-retry';
}

export interface QaRunReport {
  schemaVersion: 1;
  scenario: string;
  driver: QaDriverKind;
  status: QaRunStatus;
  startedAt: string;
  finishedAt: string;
  steps: QaStepResult[];
  assertions: QaAssertionResult[];
  /** Driver evidence, or a structured marker when evidence collection failed. */
  evidence: QaEvidence | QaEvidenceCollectionFailure | null;
  /** Deterministic counts of step receipts by driver status. */
  receiptSummary: QaReceiptSummary;
  /** Structured artifact/evidence paths (screenshot/trace/evidence). */
  artifacts?: QaArtifact[];
  /** Advisory visual findings (non-deterministic; excluded from determinism by schema). */
  advisory?: QaAdvisoryResult[];
  failure?: QaRunFailure;
  /**
   * The effective settle policy this run applied (scenario meta.settle over
   * env/host defaults), reflecting the WIDENED budget when the run widened.
   * Printed in report.json / report.md so a reader can see which budget the run
   * actually judged the page under. Deterministic.
   */
  settle?: QaSettlePolicy;
  /**
   * Present exactly when the run widened its settle budget once (adaptation
   * enabled): the before/after budgets, where ('initial', a step index, or
   * 'final'), and why ('unstable' when a view was still churning at budgetMs,
   * 'assertion-retry' when a positive-existence assertion retry exhausted its
   * budget). Deterministic.
   */
  settleWidened?: QaSettleWidening;
}