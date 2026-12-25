# Design system

Use the shared pieces before writing classes. `npm run dev`, then http://127.0.0.1:4179/design shows all of them in the current skin. That page is a 404 in the built app.

If a new size or skin rule does nothing in `npm run dev`, Next may be serving an older `globals.css` from its cache, even after a restart. Changing the file's content (not only its date) refreshes it.

## Sizes

| Token | Values | Use |
| --- | --- | --- |
| Text | `text-2xl` page title, `text-base` card title, `text-sm` body and controls, `text-xs` help text, `text-2xs` marks on the board | Never in pixels: skins change the root size. Do not invent names like `text-body`; `cn()` reads them as colors and drops them |
| Control height | `size="sm"`, default, `size="lg"` | Set the size, not an `h-*` class |
| Corners | `rounded-md` rows, `rounded-lg` controls, `rounded-xl` cards and panels, `rounded-full` dots and switches | All but `rounded-full` follow the skin's `--radius` |
| Layers | `z-sticky` (30), `z-menu` (40), `z-dialog` (50) | Plain `z-10` to `z-30` stay inside one component, such as the board |

Colors come from the skin tokens in `globals.css`. Every skin is dark, so there are no `dark:` classes.

## Pieces

| Piece | Use |
| --- | --- |
| `CardTitle`, `SectionHeading` | The card's title, and a titled part inside it |
| `HelpText` | Explains the control above it |
| `Button`, `LinkButton` | Actions, and links that look like them |
| `Switch`, `Checkbox` | A setting that applies at once, and what a button will include |
| `ListRow` | Any row you click |
| `Panel` | A framed area inside a card: `muted`, `sunken`, `floating` |
| `Badge` | States and small marks: `xs`, default, `lg` |
| `StatusLine` | Results and failures, beside the button |
| `ConfirmDialog` | Every question |
| `BusyOverlay` | Work that must finish before anything else is pressed |
| `SaveActions` | Discard, then Save to pedal at the far right |

## Skins

A skin sets tokens and styles pieces by `data-slot`. It should not need to know about one screen.

## Lint

`npm run lint` fails on pixel text sizes, `dark:` classes, and browser checkboxes. Files not moved over yet are listed as `notMovedYet` in `eslint.config.mjs`. Take a file off that list when its screen moves; do not add one.

## Moving the screens over

Done: App settings, Connect, Controller settings, Edit presets. Next: the board (`connection-board.tsx`, `jack-card.tsx`).
