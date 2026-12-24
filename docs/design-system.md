# Faylo — Design System Direction v0.2.1

**Status:** Approved product-owner clarification (2026-11-08). This document clarifies, and supersedes, the earlier "dark forest green everywhere" interpretation. Financial/business requirements remain unchanged. Amended for R1.2 (#61): the Host Grotesk typeface, the text rule, and the Dashboard and shell layout below.

## Visual identity

**Black-first, green-accented.** Use the existing Momentum app screenshot supplied by the product owner as a *layout/color hierarchy reference*, not an instruction to copy Momentum's functionality or lime-green hue. Faylo should feel like a modern, calm, premium finance workspace: clean black canvas, neutral charcoal cards, off-white text, and disciplined forest/mint-green interactive accents.

### Color tokens (suggested starting values, adjust minimally for contrast)
| Role | Preferred color | Rule |
|---|---|---|
| Main application canvas | `#0B0B0C` | Predominantly black; do not tint the entire page green |
| Sidebar/header/bottom navigation | `#0F0F10` | Black/neutral, subtle differentiation from canvas |
| Card surface | `#171717` | Neutral charcoal for metrics and content |
| Elevated/hover surface | `#202020` | Neutral |
| Dividers/borders | `#292929` | Low-contrast neutral, not green outlines on every card |
| Primary text | `#F1F3F2` | Off-white |
| Muted text | `#A3AAA6` | Accessible neutral grey |
| Forest accent | `#174A39` | Add buttons and intentional accent treatments (not selected navigation, see below) |
| Mint accent | `#80C7A2` | Active icons, action highlights, progress bars, focus rings, select status accents |

### Practical rules
- Keep ~85–90% of the visible page black/neutral; green is an accent, **not** the canvas or default card background.
- Change the hero/setup banner from full-width green gradient to a neutral charcoal/black panel with a restrained green accent (icon, left edge, short accent bar, or focused CTA).
- Selected navigation (#162) uses the chip-sage `#222B27` fill with ink text and a mint icon. The sidebar row has a 3×20px mint bar at its left edge; the phone bottom navigation tile has a 24×3px mint bar at its top edge. Inactive navigation stays neutral: hover lifts to `raised` with `mist` text.
- Reserve vivid green for key actions and indicators. Do not paint every border, card, caption, badge, or decorative circle green.
- Don't invent financial data just to make the dashboard look full. Keep all placeholders explicitly labeled until implemented.
- Text: no explanatory subtitles on cards. Each card gets at most one short footer; longer explanations sit behind a Details control (R1.2, #61).
- Accessibility: focus states, color contrast, disabled appearance, semantic positive/negative values, phone navigation and reduced-motion should remain usable.
- Retain the responsive shell and core layout where practical. R1.2 (#61) is the exception for the Dashboard and shell, which follow the approved Faylo-Polished mockup; other pages keep their layouts and take only the new font and colours until each has its own mockup.
- Review screenshots at 390px phone and 1440px desktop before merging. The black background / neutral cards hierarchy must be obvious at both sizes.

### Palette tokens (R1.2, #61)
Every colour in `src/components` and `src/lib` is a named token from `src/app/globals.css` (`@theme inline`), so there are no inline hex values outside the theme. Tokens: `mint-hover` `#A0D8B8`, `forest-hover` `#205C45`, `amber` `#E2D2A3` (rate missing, flags), `amber-surface` `#2A2414` and `amber-border` `#6B5A2C` (warning notices where nothing was saved; amber text on the surface is 10.3:1), `peach` `#DFB49F` (expenses), `clay` `#E6B6A1` (negative and incomplete text), `rose` `#DF8580` (over budget), `apricot` `#DFAA71` (near budget), `mist` `#C6CBC8`, `fog` `#D5D9D6`, `sage` `#B4C7BB`, `moss` `#418469`, `slate` `#909E98`, `stone` `#68746E`, `haze` `#ADBAAF`, `ash` `#8C948D`, `track` `#262826`, `meter` `#303230`, `meter-alt` `#333632`, `grid` `#383A39`, `axis` `#4A4D4B`, `tooltip` `#101211`, `tooltip-border` `#414843`, `chip-neutral` `#272A29`, `chip-neutral-ink` `#C4CBC8`, `chip-sage` `#222B27`, `chip-sage-ink` `#BED8CA`, `chip-mint` `#1B3429`, `raised-hover` `#282828`, `white` `#FFFFFF`, and `danger-line` `#633F3F`, `danger-surface` `#251919`, `danger-hover` `#382222`, `danger-ink` `#F2C5C5` for destructive actions. `scrim` `rgb(16 17 16 / 62%)` sits behind the drawer and bottom sheet (#127). Use the token name (`text-amber`, `bg-surface`) in classes, and `var(--color-*)` in SVG attributes and JS style values.

## Typography

- **Font:** Host Grotesk, loaded at build time through `next/font` and served from Faylo's own server (R1.2, #61).

## Dashboard and shell (R1.2)

The approved Faylo-Polished mockup is the visual target (a local review artifact, not committed). Card order and month-picker scope are defined in [Requirements](requirements.md) section 3.

- **Header:** search box that goes to transaction search (Ctrl/⌘K focuses it), one Add transaction button, and an avatar menu with Settings and Sign out. No breadcrumb or page title row.
- **Sidebar:** Dashboard, Accounts, Transactions and Categories under a "Workspace" label, with the expand toggle at the bottom. No account shortcuts and no Settings icon. Expanded is 204px; collapsed is 72px (icons only, with the page offset following it). Rows are 44px on a 46px pitch. A first visit starts expanded (owner decision, 2026-12-24). The choice is remembered in the `faylo-sidebar` cookie and rendered by the root layout, so the first paint has the right width (#162). Collapsed, a custom tooltip shows on hover or keyboard focus (never a native `title`); Escape hides it until the pointer or focus moves. The sidebar shows from 1024px; below that the phone bottom navigation shows.
- **Mobile (390px):** cards stack in the same order, the bottom navigation stays, and search becomes an icon.
- **Review:** the Dashboard is compared with the mockup side by side at 1440×900 and 390×844.

Numbers: every Dashboard percentage uses the one shared formatter, two decimals truncated toward zero (owner decision, 2026-12-18; see [Requirements](requirements.md)). Amounts use the existing JPY and currency formats.

## Net worth, investments and gold (#11)

The approved Net-Worth mockup is the visual target (local review artifact, not committed; its values are labelled sample data). Requirements for what is shown are in [Requirements](requirements.md).

- **Gain** is a small, muted "Gain" label above or beside a value such as `+¥132,400 · +12.25%`. A positive value is mint with a "+" sign; a negative value is clay with a "−" sign. No arrows, badges or sparklines. Gain stays off the Estimated net worth headline (rule in [Requirements](requirements.md) §3). Gain must read clean and quiet, not like a trading app.
- **⚠ notes disclosure** (Estimated net worth): a small amber ⚠ button beside the title. It has a 44px target and `aria-label="Net worth notes"`, `aria-expanded`, and `aria-controls` pointing to the box. On desktop the box opens on hover and stays open while the pointer moves onto it; a click pins or toggles it; Escape and an outside click close it. Escape moves focus back to the button only when the box was open. On phone a tap toggles the box.
- **Buttons**: the Accounts page's Add account is a forest outline (#127, see below), while Categories' Add category is filled forest as in its mockup (#144, see Categories); Save buttons stay mint. The header Add transaction button stays filled forest.
- **Investments rows**: on phone, holdings sit under the account name.
- **Stale value and no value** (#108): a row whose value is over 30 days old shows a small "Stale value" chip beside its name. A row with no value yet shows "No value yet" in its value cell and is listed in the ⚠ notes box. The rate marking in the footer and Rate details says "stale rate", so the two are never confused.
- **Gold rows** (#110, mockup states `accounts-gold` to `accounts-gold-setup`): the Accounts list row reads "Gold · 60 g" (grams held), then the value in yen with "Price Nov 12" and a "Stale value" chip when the price is over 30 days old. A gold row with no entries reads "No entries yet"; with entries but no price it reads "No price yet". When the investment read failed, or the row's summary is missing, the row reads "— / Value unavailable" instead, never either of those. On the Dashboard the holdings cell of a gold row shows its grams ("60 g"), never yen. Its value cell and the Investments group follow the investment rules above.
- **Gold inspector** (#110): the "Add entry" control (Buy, Sell, Price update) appears only once a starting holding exists; before that the inspector shows only the header, the Starting holding form, Record a movement and Account settings; the current value block and the Entries list wait for the starting holding. Entries list newest first; a starting holding or buy reads "50 g · paid ¥550,000" or "20 g · no total paid". The entry that makes the cost unknown carries a "No price" chip. The value block shows Cost ("Incomplete" in clay while unknown) and Gain (#111); while the cost is unknown the Gain row is the link "Add buy price to see gain", which opens that entry's edit form. The Sell form shows its read-only cost line ("Cost −¥120,000 at ¥12,000 per g avg") or "Cost unknown until the Oct 20 buy has a price". The Investments group gain is hidden while a valued gold account's cost is unknown, and shows once it is known. The Dashboard gold row carries the same link in its gain cell. An archived gold account cannot be edited, so its unknown cost reads "Incomplete" and its gain reads "Not yet known", as an archived investment does.

## Drawer, bottom sheet, disclosure and page header (#127)

The approved Categories, Transactions and Accounts mockups are the visual target (local review artifacts, not committed). Their pages adopt these pieces in #128, #131 and #135 and later tickets.

- **Header rule.** The top bar always shows the shell's Add transaction (filled forest), on every page. A page header holds only that page's own add action, such as Add category or Add account. Nothing else is added to the top bar per page.
- **Forest outline Add button** (`.page-add-button`). A page's own add action is transparent with a 1px forest border, ink text, a mint plus icon, 44px tall, 10px radius, and a raised background on hover. This outline is the rule for Accounts' Add account. Categories' Add category is the one exception: it is filled forest (see Categories, #144). Save and other form submit buttons stay mint. The old mint Add account button is replaced by this style.
- **Drawer** (`src/components/ui/drawer.tsx`). A right drawer 440px wide on desktop. On phone (700px and narrower) it is a bottom sheet, at most 85% of the screen height; `size="form"` makes a form sheet up to 94%. Behind it is a scrim (`--color-scrim`). It is a native modal `<dialog>` with `role="dialog"`, `aria-modal`, and its title as the accessible name. Tab and Shift+Tab stay inside it, Escape and a scrim click close it, and focus returns to the element that opened it. The page behind does not scroll while it is open. Its slide-in is off under reduced motion. Its children mount only while it is open, so a form starts empty each time.
- **Disclosure** (`src/components/ui/disclosure.tsx`). A full-width 44px toggle with `aria-expanded` and `aria-controls`, operable by keyboard. It is collapsed by default; `defaultOpen` opens it. The toggle sits in a heading (`headingLevel` 2 to 6, default 3). A count shows as a muted `· N` after the title. Use it for secondary sections such as Actual movements or Value history.
- **Browser checks.** The Categories page (#128) is the first page that uses the drawer and disclosure, so its browser spec checks them there. The #127 `/test-foundation` route is retired.

## Categories (#128)

The approved Categories mockup is the visual target (local review artifact, not committed). The page has three figures (Monthly budget, Total spent, Remaining); when the period's expense coverage is not full, Total spent carries a small note (Partial account coverage or Insufficient tracking history; none for full coverage); on phone they sit in one card with Total spent large on top, and values never wrap. Each expense category is one row with an icon and a usage bar; each income category shows the amount it received (see Income tab below). Category details, budget edit, settings and Add category open in the drawer; there is no permanent inspector.

- **Usage bands.** Under 80% of a budget is mint, 80% up to and including 100% is apricot (amber), and over 100% is rose. A zero budget is rose once anything is spent. The band is computed in `src/lib/categories/usage.ts` with exact whole-yen arithmetic. The percentage (two decimals, truncated) and the amounts always show beside the bar, so colour is never the only signal.
- **Remaining card health (#155).** The Remaining card has a line and a legend at its foot. Groups are the usage bands above: Healthy under 80%, Near limit 80% to 100% inclusive, Over above 100%, over the budgeted expense categories only (`src/lib/categories/health.ts`). The line is "K of N categories over budget" when some are over or the total is over budget, "All N categories within budget" otherwise, with "· K rate missing" when a category's spend is not fully converted (such a category is Over only when its known spend already is). Without a monthly budget the line ends with "· ¥X outside budgets". The legend is a list of three counts, each with a dot in mint, apricot or rose and its text ("6 Healthy", "2 Near limit", "0 Over"); a zero count still shows. The over amount is rose under the label "Over budget", so colour is never the only signal. No category budget means no legend. On phone (700px and below) the line and the legend form one full-width group under Monthly budget and Remaining, with a hairline above it: the line first (one line at 390px, at most two at 360px, "outside budgets" kept together), then the legend, whose three items stay on one line (at 360px and 390px). The group starts at the card's content edge, and the Remaining column keeps only its label and figure.
- **Figures and wording.** The spent, budget and summary figures are computed by `src/lib/categories/figures.ts`: a spend that is not yet converted reads Rate missing (never At least ¥0), the drawer shows spent / budget, and each usage bar has a screen-reader value such as "133.33% used, over by ¥4,000".
- **Add category button (#144).** Filled forest with ink text and icon, as in the mockup's `.btn-add`: the header button and the empty-list button use the `page-add-button--filled` modifier. The Accounts page keeps the forest outline.
- **Icons (#129).** Each category shows an icon: the saved one, or else one picked from its name (`src/lib/categories/icons.ts`, `defaultCategoryIcon`). Add category and Category settings show the same 19-icon picker from the mockup; a pick is saved only when the owner chooses one. The row tile and the drawer header use the same glyph.
- **Tile tints (#144).** Each icon has one fixed tint, from the mockup's muted green, blue, violet and teal (neutral for the rest), in `src/lib/categories/tints.ts`. The tint is derived from the icon, not stored. The row tile and the drawer header share it.
- **Tabs (#144).** Expenses (N) and Income (N) are tabs (`role="tablist"`, arrow keys, Home and End). The selected tab is in the URL (`?tab=income`), so a reload and a drawer close keep it. Category search sits on the tab row, to its right on desktop.
- **List (#144).** On desktop (960px and up) the list is one card with a header row: Category, Spent, Budget, Usage. Budget is plain (¥25,000); on phone the budget follows the percentage on the usage line as "of ¥25,000". Rows show no Expense or Income line; a subcategory shows its parent, and an archived category shows Archived.
- **Page width (#144).** The Categories page fills the width beside the sidebar at every desktop width (`AppShell wide`). Other pages keep the 1440px column.
- **Income tab (#130).** One Received card replaces the three expense cards on this tab: the period's income total, "At least ¥N" when any income is unconverted, and a foot of "N income categories · not budgeted" with "N rates missing" in apricot. Partial account coverage and insufficient tracking history show as a muted note under it. The list has a Category and Received header; each row shows the amount received this period, with the unconverted foreign amount beneath as "$120.00 not converted" and Rate missing for a row with nothing converted (never ¥0). The Archived disclosure sits at the foot of the list card; there is no footnote and no separate total block above the table. Amounts come from `monthly_category_income`, the stored-rate reads, through `incomeFigures` and `incomeSummaryCard` in `src/lib/categories/figures.ts`.
- **Budget form (#152).** The Monthly budget row keeps its label (Set budget or Edit budget) while the form is open; only its state changes. The form is the mockup's edit-budget state and is shared by the monthly drawer and the category drawer: a "Monthly limit · JPY" label, a full-width input with the ¥ prefix and thousands separators, the message under it (a refusal's follow-up link stays inline, with a 44px tap target that does not change the line spacing), then one action row: Remove budget as a text link on the left (only when a budget exists), and Cancel and Save on the right. The input's accessible name starts with the visible label, then the drawer's title. The submitted value is the whole-yen digits.

## Transactions (#131)

The approved Transactions mockup is the visual target (local review artifact, not committed). The page is one column (`AppShell wide`) with the title, three period cards and the list.

- **Period cards.** Income, Expenses and Net for the selected reporting period (#97). Income and Expenses read "At least" with the resolved part while some rates are missing, and "Rate missing" when nothing is resolved; a figure is never shown as a zero it does not have. Net is a dash while any rate is missing. Each side's foot counts posted rows and missing rates; Net links the missing count to the Missing JPY filter. Transfers, card settlements and balance adjustments stay out of the totals (note under the cards). The figures are computed in `src/lib/dashboard/period-totals.ts`. Phone shows one card, with Net below.
- **Search.** The top-bar search is the only search field. It applies on Enter; while the typed text is not yet applied, the field shows an Enter hint. Applied search is kept by Filters, chips and Clear all.
- **Filters.** One Filters button with a count of active filters. It is neutral while closed, even with chips, and takes the mint outline only while its popover is open. On desktop the popover does not dim the page; on phone it is a bottom sheet over a scrim, with Clear and Apply compact at the right. (a bottom sheet on phone) for Type, Status, From, Through and Missing JPY conversion. Active filters show as removable chips with Clear all. Category and account filters are not built (#134).
- **Scroll.** The page scrolls as a whole, as in the mockup: the list card takes its natural height and the pager follows it. With a row open on desktop, the inspector stays in view beside the list. Returning from a save or other action restores the page's scroll position (`listScroll`).
- **Empty and alerts.** No rows: the list card holds "No matching transactions" (or "No transactions yet" with the Transfer and Adjust balance links) at its natural height, with no icon and no count line. An invalid range or unavailable history shows one full-width alert under the toolbar.
- **Count.** "N transactions" when nothing narrows the list; "Showing N of M transactions" when a filter or search narrows it, where M is the period's total.
- **Rows.** Grouped by day (date headers only). Each row: the category icon tile (or an icon for transfers, card settlements and balance adjustments), the title, "Category · Account" (the account only; the payment method is in the details), and the amount with the native amount first and the JPY reference second in muted text (`≈ ¥X`). Markers name voided, corrected, pending (future-dated) and unconverted rows; a kept resolved row shows Resolved. Income is green only when posted.
- **Paging (#161).** 10 rows per page (`TRANSACTION_LIST_PAGE_SIZE`, `src/lib/transactions/pager.ts`). The pager sits centred 16px under the list card: Previous, page numbers, Next. Seven or fewer pages show every number; more show the first, last, current and one neighbour each side, and a single hidden page shows as its number, not a gap. A gap is a centred ⋯ mark on the numerals' midline, aria-hidden, with "pages skipped" for screen readers. The current page is `aria-current="page"` and the only filled chip (`chip-mint` fill, moss edge, ink text, weight 600); it is not a link. Previous and Next are mint with no underline at rest (underline on hover and focus). On the first and last page they are plain muted spans whose hidden text gives the reason: "Previous page, unavailable: this is the first page" and "Next page, unavailable: this is the last page". Hover on a number changes its text colour only. Each number's name is "Page N" and the nav is "Transaction history pages". Step links carry `rel="prev"` and `rel="next"`. Below `lg` (1023px) the numbers give way to "Page N of M", with tabular figures. Controls are at least 44px. While a page change is pending, the clicked control shows a fixed-size mint bar (opacity only, no motion under reduced-motion) and the list card has `aria-busy`. Pages are links (`?page=N`) that keep the period range, search and filters; `page=1` is omitted. A page that is not a positive whole number is the first page; a page past the last one shows the last page. One page shows no pager. Changing page moves the view and focus to the first row. The count line and the pager use the server's rows only: on a paged list it reads "Showing 41–50 of 117 transactions" (the narrowed total when a filter or search narrows the list), and a page that shows a Missing JPY row kept on screen (#95) still reads "Showing 41–50 of 117". Kept rows count toward the total only on a one-page list, where the count reads "3 transactions" (or "Showing 3 of 32 transactions" when narrowed). Numbers are formatted in the app's pinned en-US locale (`formatCount`). The Dashboard and recent activity keep their own 50-row reads.
- **No amount hiding.** The Transactions page has no Hide amounts toggle.
- **Not on this page yet.** The transaction details drawer (#132), the Add transaction drawer (#133), category and account filters (#134) and bulk "Use suggested rates" (#96).

## Logo (#167)

The mark is the F-vein leaf approved by the owner on 2026-12-24 (#163). `src/components/shell/brand-mark.tsx` is the only place the mark is drawn; the sidebar, the phone top bar and the login page all render it.

- **Bare in chrome.** The mark stands alone with no tile: a 24px box (18px of ink). Lockup with the wordmark "Faylo": Host Grotesk 600, 20px, letter-spacing -0.05em, a 7px gap, and the mark centred on the middle of the cap height (within 0.75px). Do not show the F below 20px; the browser tab uses the plain leaf instead.
- **Tile only for app icons.** A forest `#174A39` tile with the mint `#80C7A2` mark at 270 of 512px: `src/app/apple-icon.png` (180px, apple-touch-icon) and `public/icons/icon-192.png`, `icon-512.png` and `icon-maskable-512.png` (manifest). The maskable icon keeps the mark inside the 80% safe circle (farthest ink 191px of a 204.8px radius).
- **Browser tab.** `src/app/icon.svg` is the plain leaf with no F: forest on light tabs, mint on dark (`prefers-color-scheme` inside the SVG). No ICO or PNG fallback is shipped, because Next's icon convention serves the SVG without one.
- **Manifest.** `src/app/manifest.ts` serves `/manifest.webmanifest`: name and short name "Faylo", standalone display, background `#0B0B0C` (canvas) and theme `#0F0F10` (chrome). Icons and the manifest are public and answer without a session; the proxy never redirects them.
- **Colours.** One colour at a time: mint on dark chrome `#0F0F10`, forest on light `#F4F5F4`, ink on dark `#0B0B0C`, black on white. No gradients, shadows or outlines, and no tile inside the app.
- **Clear space.** Keep a quarter of the mark's ink height free on every side (4.5px at the 24px box). The 10px ink-to-text distance in the lockup already meets it.
- **Regenerating.** `npm run icons` renders the four PNGs from the brand component's path with Playwright's Chromium, loading only `file://` pages.

## Taste skill

Taste Skill is the public [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) project. Its README documents this installation command from the development workspace:

```bash
npx skills add https://github.com/Leonxlnx/taste-skill --skill "design-taste-frontend"
```

Install it for the agent actually running OMP (OpenCode, if offered by the installer), then restart/refresh the agent session and verify it can read the installed skill instructions. The installer may need Node 22+ and Chrome/Chromium for its checks. Don't blindly execute scripts or introduce heavy shader/landing-page effects into a personal finance dashboard; the user-approved app UX and performance constraints have priority.

If skill installation or discovery fails in the OMP environment, explicitly report the blocker; do not pretend it was used.

## Example acceptance check

Looking at the app alongside Momentum, both should have a visually black workspace with neutral dark card surfaces. Faylo differs by a dark forest/mint accent (not Momentum's lime). The first impression should be **black, with green details**, never **dark green everywhere**.
