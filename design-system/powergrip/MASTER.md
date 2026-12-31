# PowerGrip Design System — MASTER

Source of truth for the PowerGrip web UI. Page-specific overrides go in `pages/<page>.md`; none exist yet.

Derived from the `ui-ux-pro-max` design-system search ("enterprise privileged access governance admin dashboard", density 8, variance 3, motion 2):
**Frosted glass over a soft color mesh**, dark slate with a green accent for actions and status, data-dense but scannable. Two deliberate deviations from the raw output:
- **Headings use Fira Sans, not Fira Code.** Monospace is only for machine values: IPs, asset tags, IDs, JSON.
- **The brand green comes from the tenant config** and is not hardcoded. `utils/palette.ts` derives the rest from it: two analogous colors (±30° in OKLCH) for the background mesh, plus hover, label and text shades with at least 4.5:1 contrast. The warm "bone" light theme is kept from the existing brand.

## Implementation

| Layer | Where |
|---|---|
| Tokens (primitive → semantic) | `frontend/src/index.css` (CSS variables, light + `.dark`) |
| Tailwind mapping | `frontend/tailwind.config.js` |
| Components | `frontend/src/components/ui/` (import from `@/components/ui`) |

## Color: semantic tokens only

Never use raw hex, `slate-*`, `gray-*`, `zinc-*` or `stone-*` classes, and never `text-white` for body text. Use these:

| Purpose | Class |
|---|---|
| Page background | `bg-canvas` |
| Card, panel, table, modal, navbar, sidebar | `glass` (fill, blur, hairline and shadow in one class); selected: add `glass-selected` |
| Buttons and inputs inside a pane | `bg-surface/60` |
| Popovers inside a pane | `bg-surface` (opaque; never a second blur) |
| Inset, input wells, table header, hover rows | `bg-surface-2` (hover rows `bg-surface-2/50`) |
| Pressed / avatar fill | `bg-surface-3` |
| Borders and dividers | `border-line` (default `border`); stronger `border-line-strong` |
| Text: primary / secondary / tertiary | `text-fg` / `text-fg-muted` / `text-fg-subtle` |
| Primary action fill | `bg-primary text-primary-on` (hover `bg-primary-hover`) |
| Brand-colored text / links | `text-primary-fg` |
| Status | `success`, `warning`, `danger`, `info`, `accent`, e.g. `text-danger`, `bg-warning/10`, `border-success/25` |

Status meaning: **success** for active/approved/healthy, **warning** for pending/expiring/maintenance, **danger** for rejected/revoked/terminated/destructive, **info** for neutral highlights and the client scope, **accent** for rare categorical needs, **neutral** (`Badge tone="neutral"`) for everything else. Always pair color with text; never rely on color alone.

## Typography

- Fira Sans for UI and Fira Code (`font-mono`) for machine values only.
- **Minimum size is 12px (`text-xs`).** Never use `text-[9px]`, `text-[10px]` or `text-[11px]`.
- Scale: page title `text-xl sm:text-2xl font-semibold`; section/card title `text-sm font-semibold`; body `text-sm`; labels, meta and table headers `text-xs`; stat values `text-2xl font-semibold tabular-nums`.
- Weights: 400 / 500 / 600 only. No `font-bold`, `font-extrabold` or `font-black`.
- Sentence case for labels, buttons and headers. No `uppercase` + `tracking-wider` label styling. Enum values are displayed with `humanize()` ("READ_WRITE" becomes "Read write"), not as raw SCREAMING_CASE.

## Spacing and layout (dense dashboard, 4px grid)

- Page: the header comes from `<PageHeader>`; sections are separated by `space-y-6`.
- Cards: `<Card>` with `p-4 sm:p-5` (CardBody). Grid gaps `gap-4` (dense lists `gap-3`).
- Stat rows: `grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4`.
- Radius: `rounded-2xl` glass panes, `rounded-lg` controls/buttons, `rounded-md` badges, `rounded-full` avatars.
- Glass: use the `glass` class, never raw `backdrop-blur-*`. Do not nest panes, and never animate blur. The mesh lives on `body::before`, so page roots must not set `bg-canvas`.
- Transparency falls back to 95% opaque for `prefers-reduced-transparency` and browsers without `backdrop-filter`. No glows or other gradients.

## Responsive rules (mobile-first; test at 375, 768, 1024, 1440)

- **No horizontal page scroll at 375px.** Use `min-w-0` on flex children that hold text, and `truncate` or `break-words` on long values.
- **Tables:** wrap them in `<TableContainer>`; it scrolls horizontally inside the card, never the page. Below `md`, show a stacked card list instead (`md:hidden` list plus `hidden md:block` table) for primary data pages. Keep secondary columns out of the mobile card.
- **Navigation:** the sidebar shows from `lg` up. Below that, `BottomNav` floats at the bottom: four pages plus More, icons only, with the label on the active item and a constant width. Each user picks the order in Settings > Menu; the sidebar uses the same order. More opens a popover above the bar, as wide as the bar. The selection bar replaces it on phones.
- One button per action on a page: an empty state does not repeat the header's button.
- Page actions wrap; on phones give the primary action priority and move secondary actions to icon buttons where sensible.
- Filters: `<Toolbar>` stacks on phones; the search input is full width.
- Modals: use `<Modal>`. It is a bottom sheet on phones and centered from `sm` up, with a sticky footer. Form grids are `grid-cols-1 sm:grid-cols-2`.
- Sign-in: a brand-colored band (header on phones, top half from `lg` up) with the `glass` form card overlapping its lower edge, and the theme button top right. The theme belongs to the browser (`localStorage`, default: system), not the account. "Login as" exists only under `npm run dev`. After a successful sign-in the 3D rocket blasts off (1s, `xl` up only), then the brand color fills the screen with the logo until the first page has its data, then slides up (`LoginLayer`). Sign-out plays the same in reverse, in under a second, and the 3D rocket then rises from behind the lower half. Keycloak's own pages copy this layout in fixed enterprise blue, without rocket or animation (`additional/keycloak-theme`); change both together.
- Tabs: `<Tabs>` scrolls horizontally rather than wrapping.

## Interaction and accessibility (ui-ux-pro-max priorities 1–2)

- Touch targets are at least 40px on phones. `Button md` and `IconButton` already handle this.
- Every icon-only button uses `<IconButton label="…">` (accessible name and tooltip).
- Visible focus: never add `outline-none` / `focus:outline-none` to interactive elements. The global `:focus-visible` ring handles it.
- Clickable rows or cards must be real `<button>` elements or have `role="button"`, `tabIndex={0}` and Enter/Space handlers.
- Form controls use `<Field>` with a visible label; errors go next to the field via the `error` prop; page/modal-level errors use `<Alert tone="danger">`.
- Loading uses `<LoadingState>` or `Button loading`. Empty uses `<EmptyState>` with a useful next action.
- Decorative icons get `aria-hidden`. Checkboxes in tables need an `aria-label`.
- Motion: colors change in 150ms. Pages rise in and loaded panes fade in within 280ms (`index.css`, automatic for anything in `main`); the bottom navigation pill takes 300ms. Same ease-out curve everywhere, opacity and small moves only. No hover-lifts and no bouncing. Reduced-motion is respected. The one exception is the sign-in rocket: from `xl` up it is a slowly moving three.js scene (`rocketScene.ts`), loaded separately; smaller screens and reduced motion get a still picture of it (`login-rocket.webp`). Its toy colors are fixed instead of tokens.

## Content

- Show only real data. No invented metrics, trends or marketing copy ("+100% YoY", "0 ms join", "Enterprise-grade…").
- Be concise and plain: "Request access", not "1-Click Approve"; "Pending approvals", not "Pending Access Approvals Queue".
- Remove "(Click to view)" hints. Affordance comes from hover and focus styles.

## Components (`@/components/ui`)

`Button` (variants primary · secondary · ghost · danger · danger-ghost; sizes sm · md; `icon`, `loading`), `IconButton`, `Badge` (`tone`, `dot`, `mono`), `humanize`, `Card` / `CardHeader` / `CardBody` / `CardFooter`, `Field` + `Input` / `Select` / `Textarea` / `Checkbox`, `Modal`, `PageHeader`, `Toolbar`, `Tabs`, `TableContainer` + `table` class map, `Alert`, `EmptyState`, `LoadingState`, `Avatar`, `StatCard`, `cn`.

## Pre-delivery checklist

- [ ] No raw hex / slate / gray / `text-white` (except on `bg-danger` buttons) and no text under 12px
- [ ] No horizontal page scroll at 375px; tables scroll inside their container
- [ ] Every icon-only control has an accessible label; focus is visible
- [ ] Light and dark themes both read correctly (tokens only)
- [ ] Loading, empty and error states present
- [ ] No fabricated figures or filler copy
