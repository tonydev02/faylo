"use client";

// The reporting period control (#196): [previous] [name] [next], and a panel with a year switcher and a 4x3 month grid
// (a bottom sheet on a phone). It replaces the Dashboard, Categories and Transactions period selects. Navigation uses
// the URL parameters those pages already read: ?month=YYYY-MM (Dashboard, Categories) and ?period=YYYY-MM (Transactions).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { periodRangeText } from "@/lib/dashboard/period-label";
import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { loadPeriodYear } from "@/lib/dashboard/period-actions";
import { lockDocumentScroll, unlockDocumentScroll } from "@/components/ui/drawer";
import {
  canGoNext,
  canGoNextYear,
  canGoPrevious,
  canGoPreviousYear,
  latestPeriodKey,
  monthTile,
  periodNameFor,
  shortPeriodNameFor,
  monthYearName,
  monthsOfYear,
  nextPeriodKey,
  ordinalDay,
  previousPeriodKey,
  shortMonthName,
} from "@/lib/dashboard/period-navigation";

export type PeriodControlProps = {
  // The period on screen. Null on Transactions when no period is selected ("All dates" or "Custom dates").
  selectedKey: string | null;
  currentKey: string;
  earliestKey: string;
  // Where the control navigates: the page path and the query parameters it keeps.
  pathname: string;
  keptParams: Record<string, string>;
  // The query parameter that carries the period: "month" or "period".
  param: "month" | "period";
  // Transactions: the panel also offers "All dates", and a From/To range without a period reads "Custom dates".
  allDates?: boolean;
  customRange?: boolean;
  // Whether the 12 periods after the current one open here (#231). "closed" (the Dashboard) shows them greyed out with a note.
  futureMonths: "open" | "closed";
  // Which edge of the card or toolbar the panel opens from.
  align?: "start" | "end";
  // The owner's period start day, and the selected period's real bounds. The panel explains a period that does not run
  // from the 1st only; null hides the note (no start day known, or no period selected).
  periodStartDay?: number | null;
  selectedBounds?: { startOn: string; endOn: string } | null;
};

const PHONE_QUERY = "(max-width: 700px)";

function subscribePhone(onChange: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isPhone(): boolean {
  return window.matchMedia(PHONE_QUERY).matches;
}

function notPhone(): boolean {
  return false;
}

// The period key a month parameter names, as "YYYY-MM".
function paramValue(key: string): string {
  return key.slice(0, 7);
}

function hrefFor(props: Pick<PeriodControlProps, "pathname" | "keptParams" | "param">, key: string | null): string {
  const params = new URLSearchParams(props.keptParams);
  if (key !== null) params.set(props.param, paramValue(key));
  const query = params.toString();
  return query === "" ? props.pathname : `${props.pathname}?${query}`;
}

// What the year cache holds for one year: the months with transactions, or a failed read.
type YearState = ReadonlySet<string> | "failed";

const CONTROL_BUTTON = "inline-flex h-11 items-center border border-stone bg-raised text-[14px] font-medium text-ink transition-colors hover:border-haze hover:bg-raised-hover focus-visible:z-[2] focus-visible:outline-2 focus-visible:outline-mint focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:border-track disabled:bg-canvas disabled:text-stone motion-reduce:transition-none";

export function PeriodControl(props: PeriodControlProps) {
  const { selectedKey, currentKey, earliestKey, align = "end", allDates = false, customRange = false, futureMonths, periodStartDay = null, selectedBounds = null } = props;
  const router = useRouter();
  const wrapRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const yearPrevRef = useRef<HTMLButtonElement>(null);
  const yearNextRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // The trigger's position while the panel is open: the panel is portalled to the body (so no ancestor stacking context
  // can put it under the bottom navigation) and placed from this rectangle on desktop.
  const [anchor, setAnchor] = useState<{ top: number; bottom: number; left: number; right: number } | null>(null);
  const [year, setYear] = useState(() => Number((selectedKey ?? currentKey).slice(0, 4)));
  const [cache, setCache] = useState<Record<number, YearState>>({});
  const phone = useSyncExternalStore(subscribePhone, isPhone, notPhone);
  const focusOnOpen = useRef(false);

  const latestKey = latestPeriodKey(currentKey);
  const lastKey = futureMonths === "open" ? latestKey : currentKey;
  const hasPeriod = selectedKey !== null;
  const prevEnabled = hasPeriod && canGoPrevious(selectedKey, earliestKey);
  const nextEnabled = hasPeriod && canGoNext(selectedKey, lastKey);
  const name = periodNameFor({ selectedKey, currentKey, customRange });
  const shortName = shortPeriodNameFor({ selectedKey, currentKey, customRange });

  // The months of the shown year, loaded once per year. Until a year loads, no month is dimmed.
  const loaded = cache[year];
  const yearKeys = monthsOfYear(year);
  const withTransactions = loaded !== undefined && loaded !== "failed" ? loaded : new Set(yearKeys);

  useEffect(() => {
    if (!open || cache[year] !== undefined) return;
    let active = true;
    loadPeriodYear({ year, earliestKey, currentKey }).then((result) => {
      if (active) setCache((previous) => ({ ...previous, [year]: result.ok ? new Set(result.withTransactions) : "failed" }));
    });
    return () => {
      active = false;
    };
  }, [open, year, cache, earliestKey, currentKey]);

  // Focus moves into the grid on open: the selected month, else the first month that can be chosen.
  useEffect(() => {
    if (!open || !focusOnOpen.current) return;
    focusOnOpen.current = false;
    const grid = gridRef.current;
    const target = grid?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not([disabled])')
      ?? grid?.querySelector<HTMLButtonElement>("button[data-key]:not([disabled])");
    target?.focus();
  }, [open, year]);

  // Keeps the desktop panel under the trigger while the page scrolls or the window resizes.
  useEffect(() => {
    if (!open) return;
    function measure() {
      const rect = nameRef.current?.getBoundingClientRect();
      if (rect) setAnchor({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
    }
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open]);

  // On a phone the sheet is modal: the page does not scroll behind it (the same lock as the drawers).
  useEffect(() => {
    if (!open || !phone) return;
    lockDocumentScroll();
    return unlockDocumentScroll;
  }, [open, phone]);

  // A click outside the control and its panel closes the panel (the phone scrim does the same).
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && (wrapRef.current?.contains(event.target) || panelRef.current?.contains(event.target))) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // A year button that becomes disabled would drop focus; the other year button takes it instead.
  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && active.disabled) {
      (active === yearPrevRef.current ? yearNextRef.current : yearPrevRef.current)?.focus();
    }
  }, [year, open]);

  function openPanel() {
    if (open) {
      setOpen(false);
      return;
    }
    setYear(Number((selectedKey ?? currentKey).slice(0, 4)));
    const rect = nameRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right });
    focusOnOpen.current = true;
    setOpen(true);
  }

  function closePanel() {
    setOpen(false);
    nameRef.current?.focus();
  }

  // The focused tile unmounts when the panel closes, so focus goes back to the name button first.
  function choose(key: string | null) {
    nameRef.current?.focus();
    setOpen(false);
    router.push(hrefFor(props, key), { scroll: false });
  }

  function onGridKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const tiles = Array.from(gridRef.current?.querySelectorAll<HTMLButtonElement>("button[data-key]") ?? []);
    const index = tiles.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    const enabled = tiles.map((tile, position) => (tile.disabled ? -1 : position)).filter((position) => position >= 0);
    let target: number | undefined;
    if (event.key === "Home") target = enabled[0];
    else if (event.key === "End") target = enabled[enabled.length - 1];
    else {
      const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 };
      const step = steps[event.key];
      if (step === undefined) return;
      let candidate = index + step;
      const direction = step > 0 ? 1 : -1;
      while (candidate >= 0 && candidate < tiles.length && tiles[candidate].disabled) candidate += direction;
      target = candidate >= 0 && candidate < tiles.length ? candidate : undefined;
    }
    event.preventDefault();
    if (target !== undefined && !tiles[target].disabled) tiles[target].focus();
  }

  // On desktop Tab can leave the panel; leaving it closes the panel. A null target (a click on non-focusable panel text) does not.
  function onPanelBlur(event: ReactFocusEvent<HTMLDivElement>) {
    if (phone) return;
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    if (wrapRef.current?.contains(next) || panelRef.current?.contains(next)) return;
    setOpen(false);
  }

  function onPanelKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel();
      return;
    }
    // On a phone the sheet is modal: Tab stays inside it.
    if (event.key !== "Tab" || !phone || !panelRef.current) return;
    const focusable = Array.from(panelRef.current.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // justify-center centres the chevron horizontally; grid would conflict with the inline-flex of CONTROL_BUTTON.
  const arrowClass = "h-11 w-11 shrink-0 justify-center p-0";
  const previous = prevEnabled ? (
    <Link aria-label="Previous period" className={`${CONTROL_BUTTON} ${arrowClass} rounded-l-[10px] hover:text-ink`} href={hrefFor(props, previousPeriodKey(selectedKey))} prefetch={false} scroll={false}>
      <ChevronIcon direction="left" />
    </Link>
  ) : (
    <button aria-label="Previous period" className={`${CONTROL_BUTTON} ${arrowClass} rounded-l-[10px]`} disabled type="button"><ChevronIcon direction="left" /></button>
  );
  const next = nextEnabled ? (
    <Link aria-label="Next period" className={`${CONTROL_BUTTON} ${arrowClass} -ml-px rounded-r-[10px] hover:text-ink`} href={hrefFor(props, nextPeriodKey(selectedKey))} prefetch={false} scroll={false}>
      <ChevronIcon direction="right" />
    </Link>
  ) : (
    <button aria-label="Next period" className={`${CONTROL_BUTTON} ${arrowClass} -ml-px rounded-r-[10px]`} disabled type="button"><ChevronIcon direction="right" /></button>
  );

  const panelId = "period-control-panel";
  const titleId = "period-control-title";
  const futureNoteId = "period-control-future-note";
  const yearMinimum = Number(earliestKey.slice(0, 4));
  const yearMaximum = Number(latestKey.slice(0, 4));

  const panel = open && anchor !== null ? (
    <>
      <div className="fixed inset-0 z-40 hidden bg-scrim max-[700px]:block" onClick={() => setOpen(false)} aria-hidden="true" />
      <div
        aria-describedby={futureMonths === "closed" ? futureNoteId : undefined}
        aria-labelledby={titleId}
        aria-modal={phone ? "true" : undefined}
        className={`fixed z-[41] flex w-[344px] max-w-[calc(100vw-32px)] flex-col gap-2 rounded-[12px] border border-stone bg-raised p-4 max-[700px]:inset-x-0 max-[700px]:bottom-0 max-[700px]:top-auto max-[700px]:max-h-[85vh] max-[700px]:w-auto max-[700px]:max-w-none max-[700px]:overflow-y-auto max-[700px]:rounded-b-none max-[700px]:rounded-t-[12px] max-[700px]:border-x-0 max-[700px]:border-b-0 max-[700px]:px-4 max-[700px]:pb-[calc(16px+env(safe-area-inset-bottom))]`}
        id={panelId}
        onBlur={onPanelBlur}
        onKeyDown={onPanelKeyDown}
        ref={panelRef}
        role="dialog"
        style={phone ? undefined : { top: anchor.bottom + 8, left: align === "start" ? anchor.left : undefined, right: align === "end" ? window.innerWidth - anchor.right : undefined }}
      >
        <span aria-hidden="true" className="mx-auto mb-1 hidden h-1 w-10 rounded-full bg-stone max-[700px]:block" />
            <div className="flex items-center justify-between gap-2">
              <p className="text-[15px] font-semibold text-ink" id={titleId}>Choose a period</p>
              <button aria-label="Close period choice" className="-mr-2.5 grid h-11 w-11 place-items-center rounded-[10px] text-ink hover:bg-raised-hover" onClick={closePanel} type="button">
                <CloseIcon />
              </button>
            </div>
            {allDates && (
              <button
                aria-pressed={!hasPeriod && !customRange}
                className="flex min-h-11 w-full items-center justify-between rounded-[10px] border border-stone bg-canvas px-3 text-[14px] font-medium text-ink hover:border-haze aria-[pressed=true]:border-mint aria-[pressed=true]:text-mint"
                onClick={() => choose(null)}
                type="button"
              >
                <span>All dates</span>
                {!hasPeriod && !customRange && <CheckIcon />}
              </button>
            )}
            <div className="mt-1 flex items-center justify-between">
              <button aria-label="Previous year" title="Previous year" className="grid h-11 w-11 place-items-center rounded-[10px] text-ink hover:bg-raised-hover active:bg-track disabled:cursor-not-allowed disabled:text-stone disabled:hover:bg-transparent" disabled={!canGoPreviousYear(year, yearMinimum)} onClick={() => setYear((value) => value - 1)} ref={yearPrevRef} type="button">
                <ChevronIcon direction="left" />
              </button>
              <span aria-live="polite" className="text-[16px] font-semibold tabular-nums text-ink">{year}</span>
              <button aria-label="Next year" title="Next year" className="grid h-11 w-11 place-items-center rounded-[10px] text-ink hover:bg-raised-hover active:bg-track disabled:cursor-not-allowed disabled:text-stone disabled:hover:bg-transparent" disabled={!canGoNextYear(year, yearMaximum)} onClick={() => setYear((value) => value + 1)} ref={yearNextRef} type="button">
                <ChevronIcon direction="right" />
              </button>
            </div>
            {loaded === "failed" && <p className="text-[12px] text-amber" role="alert">Months with transactions could not be loaded. Every month can still be chosen.</p>}
            <div className="mt-1 grid grid-cols-4 gap-2 max-[700px]:gap-1.5" onKeyDown={onGridKeyDown} ref={gridRef} role="group" aria-label={`Months of ${year}`}>
              {yearKeys.map((key) => {
                const tile = monthTile({ key, earliestKey, currentKey, lastKey, withTransactions, selectedKey: hasPeriod ? selectedKey : null });
                const firstEnabled = !tile.disabled && yearKeys.find((candidate) => !monthTile({ key: candidate, earliestKey, currentKey, lastKey, withTransactions, selectedKey: null }).disabled) === key;
                const inViewSelected = yearKeys.some((candidate) => candidate === selectedKey);
                const tabbable = tile.selected || (!inViewSelected && firstEnabled);
                const activity = tile.dimmed ? ", no transactions" : "";
                const suffix = tile.current ? ", so far"
                  : tile.upcoming ? (tile.disabled ? ", opens on Transactions and Categories" : `, upcoming${activity}`)
                    : tile.disabled ? (key < earliestKey ? ", before first transaction" : ", not yet") : activity;
                return (
                  <button
                    aria-label={`${monthYearName(key)}${suffix}`}
                    aria-pressed={tile.selected}
                    className="flex min-h-[52px] flex-col items-center justify-start gap-0.5 rounded-[10px] border border-transparent bg-surface px-0.5 pt-2 pb-1 text-[14px] font-medium whitespace-nowrap text-ink hover:border-haze active:bg-track focus-visible:outline-2 focus-visible:outline-mint focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:border-transparent disabled:bg-transparent disabled:text-stone aria-[pressed=true]:border-mint aria-[pressed=true]:bg-mint aria-[pressed=true]:text-canvas motion-reduce:transition-none"
                    data-key={key}
                    disabled={tile.disabled}
                    key={key}
                    onClick={() => choose(key)}
                    tabIndex={tabbable ? 0 : -1}
                    type="button"
                  >
                    <span className={tile.dimmed && !tile.selected ? "text-ash" : undefined}>{shortMonthName(key)}</span>
                    {tile.current && <span className={`text-[12px] leading-[14px] ${tile.selected ? "text-canvas" : "text-fog"}`}>so far</span>}
                    {tile.upcoming && !tile.disabled && <span className={`text-[12px] leading-[14px] ${tile.selected ? "text-canvas" : "text-fog"}`}>upcoming</span>}
                    {!tile.current && !tile.upcoming && tile.dimmed && <span className={`text-center text-[12px] leading-[14px] whitespace-normal ${tile.selected ? "text-canvas" : "text-slate"}`}>No activity</span>}
                  </button>
                );
              })}
            </div>
            {futureMonths === "closed" && <p className="mt-2 text-[13px] leading-[18px] text-fog" id={futureNoteId}>Future months open on Transactions and Categories.</p>}
            {selectedKey !== null && selectedBounds !== null && periodStartDay !== null && periodStartDay !== 1 && (
              <p className="mt-3 border-t border-border pt-3 text-[13px] leading-[18px] text-fog">
                Periods start on the {ordinalDay(periodStartDay)}. {monthYearName(selectedKey)} runs {periodRangeText(selectedBounds.startOn, selectedBounds.endOn)}.
              </p>
            )}
      </div>
    </>
  ) : null;
  return (
    <div className="period-control relative flex min-w-0 max-[700px]:w-full" ref={wrapRef}>
      <div className="period-group flex min-w-0 items-stretch max-[700px]:w-full" role="group" aria-label="Reporting period">
        {previous}
        <button
          aria-controls={panelId}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={name}
          className={`${CONTROL_BUTTON} period-name relative -ml-px w-[240px] min-w-0 justify-center gap-2 rounded-none px-2.5 whitespace-nowrap max-[700px]:w-auto max-[700px]:flex-1 ${open ? "!border-mint text-mint" : ""}${selectedKey !== null && selectedKey > currentKey ? " period-name--upcoming" : ""}`}
          onClick={openPanel}
          ref={nameRef}
          type="button"
        >
          <span aria-live="polite" className="min-w-0 overflow-hidden text-ellipsis">
            {/* The full name is the button's accessible name; the short form shows only where the card header is too narrow for it (globals.css). */}
            <span className="period-name-full">{name}</span>
            <span aria-hidden="true" className="period-name-short">{shortName}</span>
          </span>
          <ChevronIcon direction="down" className="size-4 shrink-0 text-muted" />
        </button>
        {next}
      </div>
      {panel !== null && createPortal(panel, document.body)}
    </div>
  );
}

function ChevronIcon({ direction, className = "size-[18px] shrink-0" }: { direction: "left" | "right" | "down"; className?: string }) {
  const path = direction === "left" ? "M15 6l-6 6 6 6" : direction === "right" ? "M9 6l6 6-6 6" : "M6 9l6 6 6-6";
  return (
    <svg aria-hidden="true" className={className} fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d={path} />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" className="size-5" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" className="size-[18px] text-mint" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}
