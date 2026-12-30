/**
 * Pure drop-target snapping for the calendar grid.
 *
 * A drop only counts when the dragged block's top edge is vertically inside
 * the grid (within half a slot of the first/last slot). Dragging above the
 * header or below the grid to cancel must return no target — previously the
 * nearest slot top always won, teleporting the event to 00:00 / 23:55.
 */
export type DropRect = { left: number; right: number; top: number; bottom: number };
export type CollisionRect = DropRect & { width: number };
export type DropCandidate = { id: string | number; rect: DropRect };

export function snapDropTarget(
  collisionRect: CollisionRect,
  candidates: DropCandidate[]
): string | number | null {
  const horizontalCenter = collisionRect.left + collisionRect.width / 2;
  const column = candidates.filter(
    (c) => horizontalCenter >= c.rect.left && horizontalCenter <= c.rect.right
  );
  if (!column.length) return null;
  const slotHeight = Math.max(1, column[0].rect.bottom - column[0].rect.top);
  const firstTop = Math.min(...column.map((c) => c.rect.top));
  const lastTop = Math.max(...column.map((c) => c.rect.top));
  if (collisionRect.top < firstTop - slotHeight / 2) return null;
  if (collisionRect.top > lastTop + slotHeight / 2) return null;
  let closest: DropCandidate | null = null;
  let closestDistance = Infinity;
  for (const candidate of column) {
    const distance = Math.abs(candidate.rect.top - collisionRect.top);
    if (distance < closestDistance) {
      closest = candidate;
      closestDistance = distance;
    }
  }
  return closest?.id ?? null;
}
