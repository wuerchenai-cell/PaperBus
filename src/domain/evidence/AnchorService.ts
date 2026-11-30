import type { EvidenceAnchor } from "../../shared/domain";
export interface AnchorSource {
  paperVersionId: string;
  sha256: string;
  pageCount: number;
}
export function resolveAnchor(
  anchor: EvidenceAnchor,
  source: AnchorSource | null,
): {
  status: "resolved" | "needs_repair" | "missing_asset";
  anchor: EvidenceAnchor;
} {
  if (!source) return { status: "missing_asset", anchor };
  const valid =
    anchor.paper_version_id === source.paperVersionId &&
    anchor.asset_sha256 === source.sha256 &&
    Number.isInteger(anchor.page_index) &&
    anchor.page_index >= 0 &&
    anchor.page_index < source.pageCount &&
    anchor.coordinate_space === "unrotated_crop_top_left_normalized" &&
    anchor.rectangles.length > 0 &&
    anchor.rectangles.every(
      (r) =>
        r.length === 4 &&
        r.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
        r[0] < r[2] &&
        r[1] < r[3],
    );
  return { status: valid ? "resolved" : "needs_repair", anchor };
}
