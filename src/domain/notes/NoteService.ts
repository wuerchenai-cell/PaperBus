/**
 * PAR-B — Note domain service (pure, no Electron / no React).
 *
 * PB-005 stays the authority: `src/shared/schemas/entities.schema.json` ($defs.body /
 * $defs.ast_node) is mirrored field by field below. Tiptap / ProseMirror is only an
 * in-memory editing representation; anything persisted goes through
 * `paperbus_ast_v1` with `node_type` / `children`.
 */
import { BODY_AST_FORMAT, isValidEntityId, type VersionedBody } from "../../shared/domain";
import type { NoteRecord } from "../../shared/workspace-api";

/* ------------------------------------------------------------------ */
/* Schema mirror (entities.schema.json $defs.ast_node)                 */
/* ------------------------------------------------------------------ */

import {AST_NODE_TYPES,PM_TO_AST,AST_TO_PM,IMAGE_ATTRIBUTE_KEYS,FORMULA_METADATA_KEYS,hasProtectedNoteContent} from './node-registry';
import {CANDIDATE_ATTRIBUTE_KEYS,candidateAttributesValid} from './candidate-attributes';
export {AST_NODE_TYPES};
export type AstNodeType = (typeof AST_NODE_TYPES)[number];

export const AST_TEXT_MAX = 20000;
export const AST_CHILDREN_MAX = 2000;
export const AST_ATTRIBUTES_MAX = 30;
export const AST_ATTRIBUTE_VALUE_MAX = 500;
export const AST_HREF_MAX = 2000;
export const AST_MAX_DEPTH = 64;

/** Key used to carry text marks, because the schema has no dedicated marks slot. */
export const MARKS_ATTRIBUTE_KEY = "marks";

export interface AstNode {
  node_type: AstNodeType | string;
  text?: string;
  level?: number;
  asset_sha256?: string;
  asset_id?: string;
  evidence_id?: string;
  href?: string;
  attributes?: Record<string, string>;
  children?: AstNode[];
}

export interface BodyIssue {
  code: string;
  path: string;
  message: string;
}

export interface BodyValidation {
  ok: boolean;
  issues: BodyIssue[];
}

export interface AdaptationLoss {
  code: string;
  path: string;
  message: string;
}

export interface AdaptationResult<T> {
  value: T;
  losses: AdaptationLoss[];
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

export function createEmptyBody(ast_revision = 1): VersionedBody {
  return {
    ast_format: BODY_AST_FORMAT,
    ast_revision,
    root: { node_type: "doc", children: [{ node_type: "paragraph", children: [] }] },
  };
}

/** Splits plain text into paragraphs on newlines. Never invents formatting. */
export function bodyFromPlainText(text: string, ast_revision = 1): VersionedBody {
  const lines = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  return {
    ast_format: BODY_AST_FORMAT,
    ast_revision,
    root: {
      node_type: "doc",
      children: lines.map((line) => ({
        node_type: "paragraph",
        children: line.length ? [{ node_type: "text", text: line }] : [],
      })),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

export function bodyPlainText(body: VersionedBody | null | undefined): string {
  if (!body || typeof body !== "object") return "";
  const out: string[] = [];
  const walk = (node: AstNode): void => {
    if (!node || typeof node !== "object") return;
    if (typeof node.text === "string") out.push(node.text);
    for (const child of node.children ?? []) walk(child);
  };
  walk(body.root as unknown as AstNode);
  return out.join("");
}

export function countBodyCharacters(body: VersionedBody | null | undefined): number {
  return bodyPlainText(body).length;
}

export function bodiesEqual(
  a: VersionedBody | null | undefined,
  b: VersionedBody | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a.root) === JSON.stringify(b.root);
}

/* ------------------------------------------------------------------ */
/* Validation — mirrors the schema constraints not enforced by TS       */
/* ------------------------------------------------------------------ */

const ATTRIBUTE_FIELDS = new Set([
  "node_type",
  "text",
  "level",
  "asset_sha256",
  "asset_id",
  "evidence_id",
  "href",
  "attributes",
  "children",
]);

export function validateBody(value: unknown): BodyValidation {
  const issues: BodyIssue[] = [];

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      ok: false,
      issues: [{ code: "body_not_object", path: "$", message: "body must be an object" }],
    };
  }
  const body = value as Record<string, unknown>;

  if (body.ast_format !== BODY_AST_FORMAT) {
    issues.push({
      code: "bad_ast_format",
      path: "$.ast_format",
      message: `ast_format must be "${BODY_AST_FORMAT}"`,
    });
  }
  const revision = body.ast_revision;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) {
    issues.push({
      code: "bad_ast_revision",
      path: "$.ast_revision",
      message: "ast_revision must be an integer >= 1",
    });
  }
  for (const key of Object.keys(body)) {
    if (key !== "ast_format" && key !== "ast_revision" && key !== "root") {
      issues.push({
        code: "unknown_body_field",
        path: `$.${key}`,
        message: "body allows only ast_format, ast_revision, root",
      });
    }
  }

  const visit = (node: unknown, path: string, depth: number): void => {
    if (depth > AST_MAX_DEPTH) {
      issues.push({
        code: "too_deep",
        path,
        message: `nesting deeper than ${AST_MAX_DEPTH}`,
      });
      return;
    }
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      issues.push({ code: "not_object", path, message: "node must be an object" });
      return;
    }
    const n = node as Record<string, unknown>;
    const type = n.node_type;
    if (typeof type !== "string" || type.length === 0) {
      issues.push({
        code: "missing_node_type",
        path: `${path}.node_type`,
        message: "node_type is required",
      });
    } else if (!(AST_NODE_TYPES as readonly string[]).includes(type)) {
      issues.push({
        code: "unknown_node_type",
        path: `${path}.node_type`,
        message: `node_type "${type}" is not in the PB-005 enum`,
      });
    }
    for (const key of Object.keys(n)) {
      if (!ATTRIBUTE_FIELDS.has(key)) {
        issues.push({
          code: "unknown_node_field",
          path: `${path}.${key}`,
          message: `ast_node has additionalProperties=false; "${key}" is not allowed`,
        });
      }
    }
    if (n.text !== undefined) {
      if (typeof n.text !== "string") {
        issues.push({ code: "bad_text", path: `${path}.text`, message: "text must be a string" });
      } else if (n.text.length > AST_TEXT_MAX) {
        issues.push({
          code: "text_too_long",
          path: `${path}.text`,
          message: `text exceeds ${AST_TEXT_MAX} characters`,
        });
      }
    }
    if (n.level !== undefined) {
      if (
        typeof n.level !== "number" ||
        !Number.isInteger(n.level) ||
        n.level < 1 ||
        n.level > 6
      ) {
        issues.push({
          code: "bad_level",
          path: `${path}.level`,
          message: "level must be an integer between 1 and 6",
        });
      }
    }
    if (n.href !== undefined) {
      if (typeof n.href !== "string" || n.href.length > AST_HREF_MAX) {
        issues.push({
          code: "bad_href",
          path: `${path}.href`,
          message: `href must be a string of at most ${AST_HREF_MAX} characters`,
        });
      }
    }
    if (n.attributes !== undefined) {
      if (!n.attributes || typeof n.attributes !== "object" || Array.isArray(n.attributes)) {
        issues.push({
          code: "bad_attributes",
          path: `${path}.attributes`,
          message: "attributes must be an object of strings",
        });
      } else {
        const entries = Object.entries(n.attributes as Record<string, unknown>);
        if (entries.length > AST_ATTRIBUTES_MAX) {
          issues.push({
            code: "too_many_attributes",
            path: `${path}.attributes`,
            message: `at most ${AST_ATTRIBUTES_MAX} attributes`,
          });
        }
        for (const [k, v] of entries) {
          if (typeof v !== "string" || v.length > AST_ATTRIBUTE_VALUE_MAX) {
            issues.push({
              code: "bad_attribute_value",
              path: `${path}.attributes.${k}`,
              message: `attribute values must be strings <= ${AST_ATTRIBUTE_VALUE_MAX}`,
            });
          }
        }
      }
    }
    if (n.children !== undefined) {
      if (!Array.isArray(n.children)) {
        issues.push({
          code: "bad_children",
          path: `${path}.children`,
          message: "children must be an array",
        });
      } else if (n.children.length > AST_CHILDREN_MAX) {
        issues.push({
          code: "too_many_children",
          path: `${path}.children`,
          message: `at most ${AST_CHILDREN_MAX} children`,
        });
      } else {
        n.children.forEach((child, i) => visit(child, `${path}.children[${i}]`, depth + 1));
      }
    }
  };

  if (body.root === undefined) {
    issues.push({ code: "missing_root", path: "$.root", message: "root is required" });
  } else {
    visit(body.root, "$.root", 1);
  }

  return { ok: issues.length === 0, issues };
}

/* ------------------------------------------------------------------ */
/* Revisions and save outcomes                                         */
/* ------------------------------------------------------------------ */

/** Body revisions only move forward, and only when the content actually changed. */
export function nextAstRevision(
  previous: VersionedBody | null | undefined,
  next: VersionedBody,
): number {
  const current = Number.isInteger(next.ast_revision) && next.ast_revision >= 1
    ? next.ast_revision
    : 1;
  if (!previous || !bodiesEqual(previous, next)) {
    return Math.max(current, (previous?.ast_revision ?? 0) + 1);
  }
  return Math.max(current, previous.ast_revision);
}

export function bodyWithRevision(body: VersionedBody, ast_revision: number): VersionedBody {
  return { ast_format: BODY_AST_FORMAT, ast_revision, root: body.root };
}

export function isSaveConflict(result: { status: string } | null | undefined): boolean {
  return result?.status === "conflict";
}

/** The only place that decides whether user input may be discarded. */
export function shouldKeepLocalInput(result: { status: string } | null | undefined): boolean {
  return result?.status !== "saved";
}

/* ------------------------------------------------------------------ */
/* Note records                                                        */
/* ------------------------------------------------------------------ */

export interface CreateNoteInput {
  id: string;
  title: string;
  body: VersionedBody;
  now: string;
  note_scope?: NoteRecord["note_scope"];
  paper_version_id?: string;
  goal_id?: string;
  dossier_id?: string;
}

export function createNoteRecord(input: CreateNoteInput): NoteRecord {
  const record: NoteRecord = {
    schema_version: "1.0",
    entity_type: "note",
    id: input.id,
    revision: 1,
    created_at: input.now,
    updated_at: input.now,
    lifecycle: "active",
    title: input.title,
    note_scope: input.note_scope ?? "standalone",
    body: input.body,
  };
  if (input.paper_version_id) record.paper_version_id = input.paper_version_id;
  if (input.goal_id) record.goal_id = input.goal_id;
  if (input.dossier_id) record.dossier_id = input.dossier_id;
  return record;
}

/** Deterministic, schema-safe entity id (PB-005 entity_id pattern). */
export function newNoteId(seed: string | number, salt = 0): string {
  const base = String(seed).replace(/[^a-zA-Z0-9]/g, "");
  const tail = String(salt).replace(/[^a-zA-Z0-9]/g, "");
  const id = `note_${base}${tail}`.slice(0, 96);
  return /^[a-zA-Z]/.test(id) ? id : `n${id}`.slice(0, 96);
}

/* ------------------------------------------------------------------ */
/* ProseMirror <-> paperbus_ast_v1                                     */
/* ------------------------------------------------------------------ */

export interface ProseMirrorMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface ProseMirrorNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: ProseMirrorMark[];
  content?: ProseMirrorNode[];
}

/** Tiptap/ProseMirror type -> PB-005 node_type. */
// Node names are derived from the shared note capability registry.

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length ? value : undefined;
}

function attributeBag(pairs: Array<[string, string | undefined]>): Record<string, string> | undefined {
  const bag: Record<string, string> = {};
  for (const [key, value] of pairs) {
    if (value === undefined) continue;
    bag[key] = value.length > AST_ATTRIBUTE_VALUE_MAX ? value.slice(0, AST_ATTRIBUTE_VALUE_MAX) : value;
  }
  return Object.keys(bag).length ? bag : undefined;
}

const MARK_ORDER = ["bold", "italic", "code", "strike", "underline"];

/** Maps ProseMirror marks onto schema-legal storage. */
function marksToAttributes(marks: ProseMirrorMark[] | undefined): {
  attributes?: Record<string, string>;
  losses: AdaptationLoss[];
} {
  if (!marks?.length) return { losses: [] };
  const losses: AdaptationLoss[] = [];
  const names: string[] = [];
  for (const mark of marks) {
    const type = String(mark.type);
    if (type === "link") continue; // handled as a wrapper node
    if (MARK_ORDER.includes(type)) names.push(type);
    else losses.push({
      code: "mark_not_storable",
      path: "$",
      message: `mark "${type}" has no PB-005 slot and was not persisted`,
    });
  }
  if (!names.length) return { losses };
  const ordered = MARK_ORDER.filter((m) => names.includes(m));
  return { attributes: attributeBag([[MARKS_ATTRIBUTE_KEY, ordered.join(",")]]), losses };
}

function marksFromAttributes(attributes: Record<string, string> | undefined): ProseMirrorMark[] {
  const raw = attributes?.[MARKS_ATTRIBUTE_KEY];
  if (!raw) return [];
  return raw
    .split(",")
    .map((m) => m.trim())
    .filter((m) => MARK_ORDER.includes(m))
    .map((m) => ({ type: m }));
}

function pmToAst(
  node: ProseMirrorNode,
  path: string,
  depth: number,
  losses: AdaptationLoss[],
): AstNode | null {
  if (!node || typeof node !== "object" || typeof node.type !== "string") {
    losses.push({ code: "node_dropped", path, message: "node has no string type" });
    return null;
  }
  if (depth > AST_MAX_DEPTH) {
    losses.push({ code: "too_deep", path, message: "node dropped, deeper than the schema limit" });
    return null;
  }
  const type = node.type;
  const attrs = node.attrs ?? {};

  if (type === "evidenceRef") {
    if (typeof attrs.evidence_id!=='string' || !isValidEntityId(attrs.evidence_id) || typeof attrs.label !== 'string' || attrs.label.length > 500) {
      losses.push({code:'invalid_evidence_ref',path,message:'Invalid source reference; retained as a visible text placeholder'});
      return {node_type:'text',text:'[无效来源引用]'};
    }
    return {node_type:'evidence_ref',evidence_id:attrs.evidence_id,text:attrs.label};
  }

  if (type === "text") {
    const text = typeof node.text === "string" ? node.text : "";
    const link = (node.marks ?? []).find((m) => m.type === "link");
    if (link) {
      const href = str(link.attrs?.href);
      const inner: AstNode = { node_type: "text", text };
      if (!href) {
        losses.push({
          code: "link_without_href",
          path,
          message: "link mark had no href; stored as plain text",
        });
        const { attributes, losses: markLosses } = marksToAttributes(
          (node.marks ?? []).filter((m) => m.type !== "link"),
        );
        losses.push(...markLosses);
        return attributes ? { ...inner, attributes } : inner;
      }
      const { attributes, losses: markLosses } = marksToAttributes(
        (node.marks ?? []).filter((m) => m.type !== "link"),
      );
      losses.push(...markLosses);
      return {
        node_type: "link",
        href,
        ...(attributes ? { attributes } : {}),
        children: [inner],
      };
    }
    const { attributes, losses: markLosses } = marksToAttributes(node.marks);
    losses.push(...markLosses);
    return attributes ? { node_type: "text", text, attributes } : { node_type: "text", text };
  }

  if (type === "hardBreak") return { node_type: "text", text: "\n" };

  if (type === "horizontalRule") {
    losses.push({
      code: "block_not_in_enum",
      path,
      message: "horizontalRule has no PB-005 node_type; stored as an attributed paragraph",
    });
    return {
      node_type: "paragraph",
      attributes: attributeBag([["block", "horizontal_rule"]]),
      children: [],
    };
  }

  if (type === "image" || type === "assetImage") {
    const assetId = str(attrs.asset_id ?? attrs.assetId);
    if (!assetId) {
      losses.push({
        code: "image_without_asset",
        path,
        message: "image had no PB-005 asset id; stored as a text placeholder",
      });
      return { node_type: "text", text: "[图片]" };
    }
    const image: AstNode = { node_type: "image", asset_id: assetId };
    const hash = str(attrs.asset_sha256);
    if (hash) image.asset_sha256 = hash;
    const attributes:Record<string,string>={};for(const key of IMAGE_ATTRIBUTE_KEYS)if(attrs[key]!==null&&attrs[key]!==undefined)attributes[key]=String(attrs[key]);if(Object.keys(attributes).length)image.attributes=attributes;
    return image;
  }

  const mapped = PM_TO_AST[type];
  if (!mapped) {
    losses.push({
      code: "unsupported_node_type",
      path,
      message: `ProseMirror type "${type}" is not mapped; stored as an attributed paragraph`,
    });
    return {
      node_type: "paragraph",
      attributes: attributeBag([["unsupported_type", type]]),
      children: (node.content ?? [])
        .map((child, i) => pmToAst(child, `${path}.content[${i}]`, depth + 1, losses))
        .filter((child): child is AstNode => child !== null),
    };
  }

  const children = (node.content ?? [])
    .map((child, i) => pmToAst(child, `${path}.content[${i}]`, depth + 1, losses))
    .filter((child): child is AstNode => child !== null);

  const node_: AstNode = { node_type: mapped };
  if(type==='aiCandidate'){
    node_.attributes=attributeBag(CANDIDATE_ATTRIBUTE_KEYS.map(key=>[key,str(attrs[key])]));
    if(!candidateAttributesValid(node_.attributes))losses.push({code:'candidate_origin_invalid',path,message:'AI candidate origin is incomplete; do not replace the original body'});
  }
  if (mapped === "heading") {
    const rawLevel = attrs.level;
    const level = typeof rawLevel === "number" ? Math.min(6, Math.max(1, Math.trunc(rawLevel))) : 1;
    node_.level = level;
  }
  if (mapped === "formula") {
    node_.attributes = attributeBag([
      ["display", type === "blockMath" ? "block" : "inline"],
      ...FORMULA_METADATA_KEYS.map(key=>[key,str(attrs[key])] as [string,string|undefined]),
    ]);
    /* Tiptap's mathematics extension keeps latex in attrs, not in node.text. */
    const latex = str(node.text) ?? str(attrs.latex);
    if (latex) node_.text = latex;
    else {
      losses.push({
        code: "empty_formula",
        path,
        message: "formula node carried no latex payload",
      });
    }
    return node_;
  }
  if (type === "orderedList") {
    losses.push({
      code: "ordered_list_flattened",
      path,
      message: "PB-005 has no ordered_list node_type; stored as bullet_list with attributes",
    });
    node_.attributes = attributeBag([
      ["list_kind", "ordered"],
      ["start", typeof attrs.start === "number" ? String(attrs.start) : undefined],
    ]);
  }
  if (mapped === "code_block") {
    const language = str(attrs.language);
    if (language) node_.attributes = attributeBag([["language", language]]);
  }
  if (children.length) node_.children = children;
  else if (mapped !== "doc") node_.children = [];
  return node_;
}

export function proseMirrorToBody(
  document: ProseMirrorNode,
  ast_revision = 1,
): AdaptationResult<VersionedBody> {
  const losses: AdaptationLoss[] = [];
  const root = pmToAst(document, "$.root", 1, losses) ?? {
    node_type: "doc",
    children: [{ node_type: "paragraph", children: [] }],
  };
  if (root.node_type !== "doc") {
    losses.push({
      code: "root_normalised",
      path: "$.root",
      message: "editor document root was not a doc node and was wrapped",
    });
  }
  const normalised: AstNode = root.node_type === "doc" ? root : { node_type: "doc", children: [root] };
  if (!normalised.children) normalised.children = [{ node_type: "paragraph", children: [] }];
  return {
    value: {
      ast_format: BODY_AST_FORMAT,
      ast_revision: Math.max(1, Math.trunc(ast_revision) || 1),
      root: normalised as unknown as Record<string, unknown>,
    },
    losses,
  };
}

function astToPm(node: AstNode, path: string, losses: AdaptationLoss[]): ProseMirrorNode {
  const type = node.node_type;
  if (type === "text") {
    const marks = marksFromAttributes(node.attributes);
    return marks.length
      ? { type: "text", text: node.text ?? "", marks }
      : { type: "text", text: node.text ?? "" };
  }
  if (type === "link") {
    const inner = node.children?.[0];
    return {
      type: "text",
      text: inner?.text ?? node.text ?? "",
      marks: [{ type: "link", attrs: { href: node.href ?? "" } },...marksFromAttributes(node.attributes),...marksFromAttributes(inner?.attributes).filter(mark=>!marksFromAttributes(node.attributes).some(existing=>existing.type===mark.type))],
    };
  }
  if (type === "formula") {
    const display = node.attributes?.display === "block";
    return { type: display ? "blockMath" : "inlineMath", attrs: { latex: node.text ?? "",...Object.fromEntries(FORMULA_METADATA_KEYS.filter(key=>node.attributes?.[key]!==undefined).map(key=>[key,node.attributes![key]])) } };
  }
  if (type === "image") {
    if(node.asset_id&&isValidEntityId(node.asset_id)&&typeof node.asset_sha256==='string'&&/^[a-f0-9]{64}$/.test(node.asset_sha256)&&!hasProtectedNoteContent(node)&&!node.children&&!node.text)return{type:'assetImage',attrs:{asset_id:node.asset_id,asset_sha256:node.asset_sha256,...node.attributes}};
    losses.push({
      code: "image_not_editable",
      path,
      message: "image nodes are not editable in this build; shown as a text placeholder",
    });
    return { type: "paragraph", content: [{ type: "text", text: "[图片]" }] };
  }
  if (type === "evidence_ref") {
    if(typeof node.evidence_id==='string' && isValidEntityId(node.evidence_id) && typeof node.text==='string' && node.text.length<=500)
      return {type:'evidenceRef',attrs:{evidence_id:node.evidence_id,label:node.text}};
    losses.push({code:'invalid_evidence_ref',path,message:'Source identity or label is missing/invalid; original body must remain read only'});
    return {type:'text',text:'[无效来源引用]'};
  }
  const pmType = AST_TO_PM[type];
  if (!pmType) {
    losses.push({
      code: "unmapped_ast_node",
      path,
      message: `node_type "${type}" has no editor mapping and was dropped`,
    });
    return { type: "paragraph" };
  }
  const content = (node.children ?? []).map((child, i) =>
    astToPm(child, `${path}.children[${i}]`, losses),
  );
  const out: ProseMirrorNode = { type: pmType };
  if(type==='blockquote'&&node.attributes?.source_kind==='ai_candidate'){out.type='aiCandidate';out.attrs={...node.attributes};}
  if (pmType === "heading") out.attrs = { level: node.level ?? 1 };
  if (type === "bullet_list" && node.attributes?.list_kind === "ordered") {
    out.type = "orderedList";
    const start = Number(node.attributes.start ?? 1);
    out.attrs = { start: Number.isSafeInteger(start) && start >= 0 ? start : 1 };
  }
  if (type === "code_block" && node.attributes?.language) {
    out.attrs = { language: node.attributes.language };
  }
  if (content.length) out.content = content;
  return out;
}

export function bodyToProseMirror(body: VersionedBody): AdaptationResult<ProseMirrorNode> {
  const losses: AdaptationLoss[] = [];
  const root = astToPm((body?.root ?? { node_type: "doc" }) as unknown as AstNode, "$.root", losses);
  const doc: ProseMirrorNode =
    root.type === "doc" ? root : { type: "doc", content: [root] };
  if (!doc.content?.length) doc.content = [{ type: "paragraph" }];
  return { value: doc, losses };
}

/** Round-trip helper used by tests and by editors that must not lose the body. */
export function roundTripBody(body: VersionedBody): AdaptationResult<VersionedBody> {
  const toPm = bodyToProseMirror(body);
  const back = proseMirrorToBody(toPm.value, body.ast_revision);
  return { value: back.value, losses: [...toPm.losses, ...back.losses] };
}
