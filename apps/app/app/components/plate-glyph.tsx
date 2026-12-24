/**
 * PlateGlyph: the openplate mark as a drawing, for empty states and the landing watermark.
 *
 * The mark itself is raster only (`public/icons/icon-192.png`), so this is not a trace of it. It is
 * the same arrangement, a tall pointed lens, a leaf of two quarter arcs and a flat bottomed dome on
 * a round plate, drawn in the grammar of the brand icons (`brand-icons.tsx`): a round outline, one
 * soft shape at 0.18 (the plate) and one solid portion (the dome, which is solid in the mark too).
 * An empty state that shows this glyph beside a `BrandIcon` therefore shows one family.
 *
 * Scaling: the geometry sits in a 64 unit box and the stroke scales with it, 2.75 units, so the
 * outline is about 2.75 px in an empty state at 64 px and stays a clear line at the 270 px of the
 * landing watermark. The portions keep a ring of empty plate around them at every size, which is
 * what makes it read as a plate. The soft shape carries no meaning on its own: at the watermark's
 * few percent of opacity it disappears, and the outline still draws the picture.
 *
 * Decorative by default (`aria-hidden`), because every use sits next to words that say the same
 * thing. Pass `label` for the rare case where the glyph is the only thing that says it.
 */
export function PlateGlyph({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      // A size of its own, for `/offline` when the stylesheet is gone too: an svg without one fills the page.
      width={64}
      height={64}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={label ? 'img' : undefined}
      aria-hidden={label ? undefined : true}
      aria-label={label}
    >
      {/* The plate, soft inside its rim. */}
      <circle cx="32" cy="32" r="29" fill="currentColor" fillOpacity="0.18" />
      {/* Left portion: the pointed lens, leaning as it does in the mark. */}
      <path d="M19.2 18.9A19 19 0 0 1 22.4 47.1A19 19 0 0 1 19.2 18.9z" />
      {/* Upper right portion: the leaf of two quarter arcs. */}
      <path d="M33 14.5a16.7 16.7 0 0 1 16.7 16.7a16.7 16.7 0 0 1-16.7-16.7z" />
      {/* Lower right portion: the dome, flat side down, solid. */}
      <path d="M32 45.8a7.7 7.7 0 0 1 15.4 0z" fill="currentColor" />
    </svg>
  );
}
