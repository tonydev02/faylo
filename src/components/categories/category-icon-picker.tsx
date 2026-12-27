"use client";

import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { CategoryIcon } from "@/components/categories/category-icon";
import { CATEGORY_ICON_GROUPS, type CategoryIconGroup } from "@/lib/categories/icon-groups";
import { CATEGORY_ICON_LABELS } from "@/lib/categories/icon-labels";
import { CATEGORY_ICON_KEYS, defaultCategoryIcon, type CategoryIconKey } from "@/lib/categories/icons";

const ALL_ICONS = CATEGORY_ICON_KEYS;

// The icon picker of Add category and Category settings (#129, grouped in #199). Until the owner picks an icon, the
// highlighted icon is the default for the current name, so it follows what is typed. The hidden field submits only an
// explicit pick; an empty value means "no icon saved", and the app derives one from the name when it renders.
//
// Groups: "Most used" is open by default, the others are collapsed with their counts; "Collapse all" closes every
// group. Search filters every icon by its name and group. A pick changes only the picker's own state, so the drawer
// keeps its scroll position and the picked button keeps focus.
export function CategoryIconPicker({
  name,
  icon,
  onChange,
  labelId,
  groups = CATEGORY_ICON_GROUPS,
  openGroup = "most",
  submitField = true,
}: {
  // The category's name, whose default icon is highlighted while none is chosen. Accounts (#233) pass none: their automatic
  // icon is not in the set, so nothing is highlighted.
  name?: string;
  // The chosen icon; null means none is saved, so the icon follows the name.
  icon: CategoryIconKey | null;
  onChange: (icon: CategoryIconKey) => void;
  labelId: string;
  groups?: readonly CategoryIconGroup[];
  // The id of the group that starts open.
  openGroup?: string;
  // False when the form writes its own hidden field.
  submitField?: boolean;
}) {
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set([openGroup]));
  const [query, setQuery] = useState("");
  const chosen = icon;
  const shown = chosen ?? (name === undefined ? null : defaultCategoryIcon(name));
  const trimmed = query.trim().toLowerCase();

  // Clicking a picker button fires no input event, so the form's draft guard would miss the change. Announce it to the
  // form the way a field edit does.
  function handlePick(picked: CategoryIconKey, event: MouseEvent<HTMLButtonElement>) {
    onChange(picked);
    event.currentTarget.form?.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function toggleGroup(id: string) {
    setOpenGroups((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="ip-picker">
      <div className="ip-head">
        <p className="cat-field-label" id={labelId}>Icon</p>
        {!trimmed && openGroups.size > 0 && (
          <button className="cat-secondary-button ip-collapse-all" onClick={() => setOpenGroups(new Set())} type="button">Collapse all</button>
        )}
      </div>
      {/* The search sits inside the category form: Enter here must not submit it, and typing is not a draft change. */}
      <label className="ip-search" data-draft-ignore="true">
        <span className="sr-only">Search icons</span>
        <svg aria-hidden="true" className="ip-search-glyph" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-4-4" />
        </svg>
        <input
          autoComplete="off"
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
          }}
          placeholder="Search icons"
          type="search"
          value={query}
        />
      </label>
      <div aria-labelledby={labelId} className="ip-box" role="group">
        {trimmed ? (
          <SearchResults chosen={chosen} groups={groups} query={trimmed} shown={shown} onPick={handlePick} rawQuery={query.trim()} />
        ) : (
          groups.map((group) => (
            <IconGroup
              chosen={chosen}
              group={group}
              key={group.id}
              onPick={handlePick}
              onToggle={toggleGroup}
              open={openGroups.has(group.id)}
              shown={shown}
            />
          ))
        )}
      </div>
      {submitField && <input name="icon" type="hidden" value={chosen ?? ""} />}
    </div>
  );
}

function IconGroup({
  group,
  open,
  chosen,
  shown,
  onPick,
  onToggle,
}: {
  group: CategoryIconGroup;
  open: boolean;
  chosen: CategoryIconKey | null;
  shown: CategoryIconKey | null;
  onPick: (icon: CategoryIconKey, event: MouseEvent<HTMLButtonElement>) => void;
  onToggle: (id: string) => void;
}) {
  const gridId = `ip-group-${group.id}`;
  return (
    <div className="ip-group">
      <button
        aria-controls={open ? gridId : undefined}
        aria-expanded={open}
        className="ip-group-head"
        onClick={() => onToggle(group.id)}
        type="button"
      >
        <span>{group.label}</span>{" "}
        <span className="ip-count">{group.icons.length} icons</span>
        <svg aria-hidden="true" className="ip-chevron" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
      {open && <IconGrid chosen={chosen} icons={group.icons} id={gridId} label={group.label} onPick={onPick} shown={shown} />}
    </div>
  );
}

function SearchResults({
  query,
  rawQuery,
  chosen,
  groups,
  shown,
  onPick,
}: {
  query: string;
  rawQuery: string;
  chosen: CategoryIconKey | null;
  groups: readonly CategoryIconGroup[];
  shown: CategoryIconKey | null;
  onPick: (icon: CategoryIconKey, event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const hits = ALL_ICONS.filter((icon) => iconMatches(icon, query, groups));
  if (hits.length === 0) {
    return <p className="ip-empty" role="status">No icons match “{rawQuery}”.</p>;
  }
  return <IconGrid chosen={chosen} icons={hits} id="ip-results" label="Matching icons" onPick={onPick} shown={shown} />;
}

// A grid is one Tab stop: the chosen icon, else its first icon. Arrow keys move within it; Tab leaves it.
function IconGrid({
  id,
  label,
  icons,
  chosen,
  shown,
  onPick,
}: {
  id: string;
  label: string;
  icons: readonly CategoryIconKey[];
  chosen: CategoryIconKey | null;
  shown: CategoryIconKey | null;
  onPick: (icon: CategoryIconKey, event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const stop = chosen !== null && icons.includes(chosen) ? chosen : icons[0];
  return (
    <div aria-label={label} className="ip-grid" id={id} onKeyDown={(event) => moveWithinGrid(event)} role="group">
      {icons.map((icon) => (
        <button
          aria-label={CATEGORY_ICON_LABELS[icon]}
          aria-pressed={shown === icon}
          className="ip-opt"
          data-icon-pick={icon}
          key={icon}
          onClick={(event) => onPick(icon, event)}
          tabIndex={icon === stop ? 0 : -1}
          type="button"
        >
          <span className="ip-face">
            <CategoryIcon icon={icon} />
            {shown === icon && (
              <span aria-hidden="true" className="ip-tick">
                <svg fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" viewBox="0 0 24 24">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
              </span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

function moveWithinGrid(event: KeyboardEvent<HTMLDivElement>) {
  const grid = event.currentTarget;
  const items = Array.from(grid.querySelectorAll<HTMLButtonElement>("button[data-icon-pick]"));
  const at = items.findIndex((item) => item === document.activeElement);
  if (at === -1) return;
  const columns = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").length);
  const target: Record<string, number> = {
    ArrowLeft: at - 1,
    ArrowRight: at + 1,
    ArrowUp: at - columns,
    ArrowDown: at + columns,
    Home: 0,
    End: items.length - 1,
  };
  const next = target[event.key];
  if (next === undefined) return;
  event.preventDefault();
  items[Math.max(0, Math.min(items.length - 1, next))].focus();
}

// Names an icon had before #233, so an old search word still finds it. ("landmark" is the bank icon's key and is found anyway.)
const FORMER_LABELS: Partial<Record<CategoryIconKey, string>> = { wallet: "Income" };

// Search matches an icon's label, its key and the names of its groups, so "car" finds Transport and "Transport" lists it.
function iconMatches(icon: CategoryIconKey, query: string, groups: readonly CategoryIconGroup[]): boolean {
  const labels = groups.filter((group) => group.icons.includes(icon)).map((group) => group.label);
  return [CATEGORY_ICON_LABELS[icon], icon, FORMER_LABELS[icon] ?? "", ...labels].join(" ").toLowerCase().includes(query);
}
