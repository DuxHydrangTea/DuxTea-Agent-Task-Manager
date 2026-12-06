# DESIGN.md — Neo-Brutalist Studio Workbench

## Visual Direction
`DuxTea-Agent-Task-Manager` adopts a **Neo-Brutalist Studio Workbench** identity tailored to an Operate-mode human + AI agent task board:
- **Light theme ("Drafting Paper & Ink")**: warm drafting paper (`#F4EFE6`), crisp cream surfaces (`#FFFDF8`), tactile off-cream columns (`#EDE6D8`), deep carbon ink (`#121212`), and high-energy Signal Vermilion (`#FF4D00`) accent.
- **Dark theme ("Carbon Printshop & Bone Ink")**: matte charcoal (`#111110`), elevated ink panels (`#181816`), bone-cream structural borders (`#ECE6D8`) paired with solid obsidian offset shadows (`#000000`), and luminous Signal Vermilion (`#FF6A2B`).

## Structural Rules
- **Borders & Radii**: Structural containers (`column`, `card`, `drawer`, `pal`, `btn`, `rail` active state) use explicit `2px solid var(--ink)` borders with crisp `4px` (`--radius`) corners. Zero ghost cards or blurred glassmorphism.
- **Hard Offset Depth**: Elevation comes exclusively from zero-blur hard shadows (`--shadow-sm: 2px 2px 0`, `--shadow: 3px 3px 0`, `--shadow-lg: 6px 6px 0`).
- **Tactile Press Physics**: Interactive buttons and cards lift `(-2px, -2px)` on hover (expanding hard shadow) and physically press `(+2px, +2px)` into their shadow on `:active`.
- **Typography**: Display & UI headings use bundled **Space Grotesk** (`500`, `600`, `700`); task IDs, counts, WIP ratios, keyboard shortcuts, and metadata use **JetBrains Mono** (`500`, `700`) with `tabular-nums`. Zero CDN fonts.
- **Semantic Stamps**:
  - Column headers carry a full-width top color band tinted from `--col-color` + boxy monospace counter & WIP threshold badge.
  - `Chỉ người dùng` (`human-only`) cards display a bold hazard yellow rectangular stamp (`#FFD400` / `#121212`).

## Browser Surface & GSAP Motion Budget
- Custom `::selection`, `8px` blocky scrollbars, `2px` sharp focus rings (`:focus-visible`), and `tabular-nums` alignment.
- **GSAP Motion**:
  - Board entrance: crisp staggered column slide-in on mount/project switch (`power3.out`).
  - Cross-column / SSE task flight: Neo-Brutalist directional tilt + hard offset flight shadow + snap stamp landing (`back.out`).
  - Filter / Sort reflow: GSAP `Flip` transition across `.card[data-flip-id]` when filters or sort mode change.
  - Drawers & Palette: high-authority slide/snap entrances (`power4.out` / `back.out`) with staggered section reveals.
  - Checklist toggle: snappy `back.out(3)` micro-punch.
  - Respects `motionEnabled()` and `prefers-reduced-motion: reduce`.
