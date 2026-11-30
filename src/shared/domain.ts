/**
 * PaperBus shared domain contract (PB-005 / 0.2.1.5).
 *
 * Purpose: one versioned place that defines (a) entity identity and revision rules,
 * (b) the entity/view separation, (c) the single versioned AST body, (d) evidence anchor
 * binding, (e) the candidate origin rule for external proposals, (f) the unified command
 * envelope plus receipt, and (g) the ownership matrix for body / view / asset / index.
 *
 * Scope note: this module owns contracts and pure semantic guards only. It performs no I/O,
 * opens no store and exposes no apply/execute/delete entry point (P0 rule: validate + preview).
 * TypeScript types are erasable-only so the file runs directly under Node's type stripping.
 */

export const CONTRACT_VERSION = "1.0";

/** Contracts that this module is compatible with; breaking changes must add a new version. */
export const COMPATIBLE_CONTRACT_VERSIONS = ["1.0"] as const;

// ---------------------------------------------------------------------------
// Entity identity
// ---------------------------------------------------------------------------

export const ENTITY_TYPES = [
  "comparison_matrix",
  "dossier",
  "paper_html",
  "paper_map",
  "paper_artifact",
  "reading_package",
  "reading_package_import",
  "paper",
  "symbol",
  "symbol_mapping",
  "symbol_cognition",
  "paper_quality",
  "digitizer_record",
  "parse_revision",
  "parse_pending_review",
  "anchor_repair",
  "paper_version",
  "asset",
  "evidence",
  "annotation",
  "claim",
  "note",
  "insight",
  "goal",
  "membership",
  "workspace",
  "view",
  "canvas_node_view",
  "model",
  "implementation",
  "run",
  "deliverable",
] as const;

export type EntityType = (typeof ENTITY_TYPES)[number];

/** Every entity carries a stable id, a monotonic revision and a recoverable lifecycle. */
export interface EntityHeader {
  schema_version: "1.0";
  entity_type: EntityType;
  id: string;
  revision: number;
  created_at: string;
  updated_at: string;
  lifecycle: LifecycleState;
}

/** Deletion is recoverable by default; assets require reference checks before removal. */
export type LifecycleState = "active" | "archived" | "deleted";

export const ENTITY_ID_PATTERN = "^[a-zA-Z][a-zA-Z0-9_-]{0,95}$";
export const SHA256_PATTERN = "^[a-f0-9]{64}$";

export function isValidEntityId(value: string): boolean {
  return typeof value === "string" && new RegExp(ENTITY_ID_PATTERN).test(value);
}

export function isSha256(value: string): boolean {
  return typeof value === "string" && new RegExp(SHA256_PATTERN).test(value);
}

// ---------------------------------------------------------------------------
// Single authoritative, versioned body (notes and insights)
// ---------------------------------------------------------------------------

/** The only authoritative rich-text representation. Markdown is an export, never an authority. */
export const BODY_AST_FORMAT = "paperbus_ast_v1" as const;

export interface VersionedBody {
  ast_format: typeof BODY_AST_FORMAT;
  ast_revision: number;
  root: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Evidence anchor
// ---------------------------------------------------------------------------

/** Rectangles use only this coordinate convention; the display layer converts PDF space. */
export const ANCHOR_COORDINATE_SPACE = "unrotated_crop_top_left_normalized" as const;

export interface AnchorRect extends Array<number> {
  0: number;
  1: number;
  2: number;
  3: number;
}

export interface EvidenceAnchor {
  paper_version_id: string;
  asset_sha256: string;
  /** Zero-based file page order. Never mixed with the printed label. */
  page_index: number;
  /** Printed page label as shown on the page; null when the paper has none. */
  page_label: string | null;
  coordinate_space: typeof ANCHOR_COORDINATE_SPACE;
  rectangles: AnchorRect[];
  quote: string;
  prefix: string;
  suffix: string;
}

// ---------------------------------------------------------------------------
// Candidate origin and proposal surface
// ---------------------------------------------------------------------------

/** External results enter as candidates and stay there until a human reviewers them. */
export const CANDIDATE_ORIGIN = { source_kind: "ai_candidate", verification: "unreviewed" } as const;

export type SourceKind = "direct_excerpt" | "ai_candidate" | "user_authored";
export type VerificationState = "unreviewed" | "source_checked";

/** P0 allows these low-risk operations only. Everything else is out of scope. */
export const ALLOWED_PROPOSAL_OPS = ["create_insight", "append_note"] as const;
export type ProposalOp = (typeof ALLOWED_PROPOSAL_OPS)[number];

/** Never part of a first-version automatic action (baseline 16.3). */
export const FORBIDDEN_PROPOSAL_ACTIONS = [
  "delete_asset",
  "overwrite_confirmed_conclusion",
  "execute_code",
  "network_send",
  "install_dependency",
] as const;

export interface ProposalScope {
  paper_version_ids: string[];
  target_note_ids: string[];
}

export interface CreateInsightOperation {
  op: "create_insight";
  entity_id: string;
  body_markdown: string;
  source_kind: "ai_candidate";
  verification: "unreviewed";
  evidence_ids: string[];
}

export interface AppendNoteOperation {
  op: "append_note";
  note_id: string;
  base_revision: number;
  body_markdown: string;
  source_kind: "ai_candidate";
  verification: "unreviewed";
  evidence_ids: string[];
}

export type ProposalOperation = CreateInsightOperation | AppendNoteOperation;

export interface AgentProposal {
  schema_version: "1.0";
  task_id: string;
  idempotency_key: string;
  base_revision?: number;
  preview_only?: true;
  scope: ProposalScope;
  operations: ProposalOperation[];
}

// ---------------------------------------------------------------------------
// Command envelope and receipt
// ---------------------------------------------------------------------------

/** Every write goes through one command service; the envelope carries base_revision + idempotency_key. */
export interface CommandEnvelope {
  /** Revision the caller believes is current; a stale value yields conflict, never overwrite. */
  base_revision: number;
  /** Repeating the same key returns the same commit instead of creating a second entity. */
  idempotency_key: string;
}

export const COMMAND_STATUS = [
  "pending_review",
  "applied",
  "conflict",
  "invalid_input",
  "permission_denied",
  "unsupported",
  "failed",
] as const;

export type CommandStatus = (typeof COMMAND_STATUS)[number];

export interface CommandReceipt extends CommandEnvelope {
  status: CommandStatus;
  /** Present only when status === "applied". */
  commit_id: string | null;
  affected_entity_ids: string[];
  /** Concrete, actionable follow-up; never a bare failure string. */
  next_action: string;
  error_code: string | null;
}

// ---------------------------------------------------------------------------
// Ownership matrix: exactly one owner per authority
// ---------------------------------------------------------------------------

export const OWNERSHIP = {
  body: { owner: "entity_store", location: "objects/", writable_by: ["command_service"] },
  layout: { owner: "layout_layer", location: "views/", writable_by: ["command_service"] },
  assets: { owner: "asset_store", location: "assets/", writable_by: ["asset_store"] },
  index: { owner: "index_service", location: "index/paperbus.sqlite", rebuildable_from: "entity_store" },
  proposals: { owner: "bridge_inbox", location: "bridge/inbox/", auto_executed: false },
} as const;

/** A rebuildable index may be deleted at any time without touching authoritative bodies. */
export const INDEX_IS_DERIVED_CACHE = true;

// ---------------------------------------------------------------------------
// Guard results
// ---------------------------------------------------------------------------

export const REJECTION_CODES = [
  "unknown_task",
  "scope_exceeds_grant",
  "evidence_outside_grant",
  "asset_version_mismatch",
  "page_out_of_range",
  "rect_not_ordered",
  "rect_out_of_bounds",
  "unverified_candidate",
  "op_not_allowed",
  "unknown_script_field",
  "stale_revision",
  "invalid_envelope",
  "layout_structure_invalid",
] as const;

export type RejectionCode = (typeof REJECTION_CODES)[number];

export type GuardResult = { ok: true } | { ok: false; code: RejectionCode; detail: string };

function reject(code: RejectionCode, detail: string): GuardResult {
  return { ok: false, code, detail };
}

const GUARD_OK: GuardResult = { ok: true };

/** What the local vault has authorized for this task. Anything outside it is out of scope. */
export interface VaultGrant {
  task_id: string;
  paper_version_ids: string[];
  note_revisions: Record<string, number>;
  evidence_versions: Record<string, string>;
  asset_hashes: Record<string, string>;
  page_counts: Record<string, number>;
}

/**
 * Pure contract guard. Actual evidence capture also resolves its source through
 * the production anchor service; this helper is not a substitute for that path.
 */
export function checkAnchor(anchor: EvidenceAnchor, grant: VaultGrant): GuardResult {
  const versionId = anchor.paper_version_id;
  if (!Object.prototype.hasOwnProperty.call(grant.asset_hashes, versionId)) {
    return reject("asset_version_mismatch", "unknown paper version " + versionId);
  }
  if (anchor.asset_sha256 !== grant.asset_hashes[versionId]) {
    return reject("asset_version_mismatch", "asset hash does not match paper version");
  }
  const pageCount = grant.page_counts[versionId];
  if(!Number.isSafeInteger(pageCount)||pageCount<1){
    return reject("page_out_of_range","source page count is unavailable or invalid");
  }
  if (!Number.isSafeInteger(anchor.page_index)||anchor.page_index<0||anchor.page_index >= pageCount) {
    return reject("page_out_of_range", "page_index " + anchor.page_index + " >= " + pageCount);
  }
  if (anchor.coordinate_space !== ANCHOR_COORDINATE_SPACE) {
    return reject("rect_out_of_bounds", "unexpected coordinate space");
  }
  for (const rect of anchor.rectangles) {
    if (rect.length !== 4) {
      return reject("rect_out_of_bounds", "rectangle must hold exactly x0/y0/x1/y1");
    }
    for (const value of rect) {
      if (!(value >= 0 && value <= 1)) {
        return reject("rect_out_of_bounds", "value outside normalized range: " + value);
      }
    }
    if (!(rect[0] < rect[2] && rect[1] < rect[3])) {
      return reject("rect_not_ordered", "expected x0<x1 and y0<y1");
    }
  }
  return GUARD_OK;
}

/** Candidates may not verify themselves, and the origin pair is fixed. */
export function checkCandidateOrigin(sourceKind: string, verification: string): GuardResult {
  if (sourceKind !== CANDIDATE_ORIGIN.source_kind || verification !== CANDIDATE_ORIGIN.verification) {
    return reject(
      "unverified_candidate",
      "external results must enter as " +
        CANDIDATE_ORIGIN.source_kind +
        "/" +
        CANDIDATE_ORIGIN.verification,
    );
  }
  return GUARD_OK;
}

export function checkCommandEnvelope(envelope: CommandEnvelope): GuardResult {
  if (!Number.isInteger(envelope.base_revision) || envelope.base_revision < 1) {
    return reject("invalid_envelope", "base_revision must be an integer >= 1");
  }
  if (!isValidEntityId(envelope.idempotency_key)) {
    return reject("invalid_envelope", "idempotency_key does not match the id pattern");
  }
  return GUARD_OK;
}

/**
 * Full proposal pre-check: identity, scope, operation allow-list, evidence ownership,
 * candidate origin and stale revisions. Structural validity is only the first gate.
 */
export function checkProposal(proposal: AgentProposal, grant: VaultGrant): GuardResult {
  if (proposal.task_id !== grant.task_id) {
    return reject("unknown_task", "proposal task_id is not the granted task");
  }
  const envelope = checkCommandEnvelope({
    base_revision: proposal.base_revision ?? 1,
    idempotency_key: proposal.idempotency_key,
  });
  if (!envelope.ok) {
    return envelope;
  }
  const grantedPapers = new Set(grant.paper_version_ids);
  const grantedNotes = new Set(Object.keys(grant.note_revisions));
  for (const versionId of proposal.scope.paper_version_ids) {
    if (!grantedPapers.has(versionId)) {
      return reject("scope_exceeds_grant", "paper scope is wider than the local grant");
    }
  }
  for (const noteId of proposal.scope.target_note_ids) {
    if (!grantedNotes.has(noteId)) {
      return reject("scope_exceeds_grant", "note scope is wider than the local grant");
    }
  }
  const scopedPapers = new Set(proposal.scope.paper_version_ids);
  const scopedNotes = new Set(proposal.scope.target_note_ids);
  for (const operation of proposal.operations) {
    if (!(ALLOWED_PROPOSAL_OPS as readonly string[]).includes(operation.op)) {
      return reject("op_not_allowed", "operation not in the first-version allow-list");
    }
    const unknownKeys = Object.keys(operation).filter(
      (key) =>
        ![
          "op",
          "entity_id",
          "note_id",
          "base_revision",
          "body_markdown",
          "source_kind",
          "verification",
          "evidence_ids",
        ].includes(key),
    );
    if (unknownKeys.length > 0) {
      return reject("unknown_script_field", "unexpected operation field: " + unknownKeys.join(","));
    }
    const origin = checkCandidateOrigin(operation.source_kind, operation.verification);
    if (!origin.ok) {
      return origin;
    }
    for (const evidenceId of operation.evidence_ids) {
      const ownerVersion = grant.evidence_versions[evidenceId];
      if (ownerVersion === undefined || !scopedPapers.has(ownerVersion)) {
        return reject("evidence_outside_grant", "evidence absent or outside the authorized scope");
      }
    }
    if (operation.op === "append_note") {
      if (!scopedNotes.has(operation.note_id)) {
        return reject("scope_exceeds_grant", "note target is not inside the proposal scope");
      }
      if (operation.base_revision !== grant.note_revisions[operation.note_id]) {
        return reject("stale_revision", "note revision moved since the proposal was prepared");
      }
    }
  }
  return GUARD_OK;
}

/** Receipts are self-describing: applied commits cannot be reported without a commit id. */
export function checkReceipt(receipt: CommandReceipt): GuardResult {
  if (!(COMMAND_STATUS as readonly string[]).includes(receipt.status)) {
    return reject("invalid_envelope", "unknown command status");
  }
  if (receipt.status === "applied" && receipt.commit_id === null) {
    return reject("invalid_envelope", "applied receipts require a commit_id");
  }
  if (receipt.status !== "applied" && receipt.error_code === null) {
    return reject("invalid_envelope", "non-applied receipts require an error_code");
  }
  if (receipt.next_action.length === 0) {
    return reject("invalid_envelope", "receipts must carry an actionable next step");
  }
  return GUARD_OK;
}

// ---------------------------------------------------------------------------
// Layout structure
// ---------------------------------------------------------------------------

/** Layout references panels by id; it never carries entity bodies or knowledge content. */
export interface LayoutPanelRef {
  id: string;
  type: string;
}

export interface LayoutSlotNode {
  kind: "slot";
  panel_ids: string[];
  active_panel_id: string;
}

export interface LayoutSplitNode {
  kind: "split";
  axis: "horizontal" | "vertical";
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = LayoutSlotNode | LayoutSplitNode;

export interface LayoutDocument {
  schema_version: "1.0";
  workspace_id: string;
  panels: LayoutPanelRef[];
  windows: Array<{ id: string; root: LayoutNode }>;
}

/** Guards against unbounded nesting while recursive docking is still allowed. */
export const MAX_LAYOUT_DEPTH = 16;

export function checkLayoutSemantics(layout: LayoutDocument): GuardResult {
  const panelIds = layout.panels.map((panel) => panel.id);
  const windowIds = layout.windows.map((window) => window.id);
  if (new Set(panelIds).size !== panelIds.length || new Set(windowIds).size !== windowIds.length) {
    return reject("layout_structure_invalid", "duplicate panel or window identity");
  }
  const known = new Set(panelIds);
  const used = new Set<string>();
  const walk = (node: LayoutNode, depth: number): GuardResult => {
    if (depth > MAX_LAYOUT_DEPTH) {
      return reject("layout_structure_invalid", "layout nesting too deep");
    }
    if (node.kind === "split") {
      if (!(node.ratio > 0 && node.ratio < 1)) {
        return reject("layout_structure_invalid", "split ratio must be strictly between 0 and 1");
      }
      const first = walk(node.first, depth + 1);
      if (!first.ok) {
        return first;
      }
      return walk(node.second, depth + 1);
    }
    const ids = new Set(node.panel_ids);
    for (const id of ids) {
      if (!known.has(id)) {
        return reject("layout_structure_invalid", "unknown panel reference: " + id);
      }
      if (used.has(id)) {
        return reject("layout_structure_invalid", "one panel instance cannot occupy two slots");
      }
      used.add(id);
    }
    if (!ids.has(node.active_panel_id)) {
      return reject("layout_structure_invalid", "active panel is not inside its own slot");
    }
    return GUARD_OK;
  };
  for (const window of layout.windows) {
    const verdict = walk(window.root, 0);
    if (!verdict.ok) {
      return verdict;
    }
  }
  return GUARD_OK;
}
