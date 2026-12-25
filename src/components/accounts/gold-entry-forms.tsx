"use client";

import { type RefObject, useActionState, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { deleteGoldEntryAction, saveGoldEntryAction } from "@/app/accounts/actions";
import { Amount } from "@/components/dashboard/amount-visibility";
import { formatMoney } from "@/lib/accounts/money";
import { formatOpeningDate } from "@/lib/accounts/presentation";
import type { GoldEntryRecord } from "@/lib/gold/repository";
import { goldSellPreview } from "@/lib/gold/cost";
import { formatGrams, type GoldEntryKind } from "@/lib/gold/ledger";
import { goldPaidText, goldSellPreviewText } from "@/lib/gold/summary";
import type { GoldEntryFormState } from "@/lib/gold/validation";
import { isValidLocalDate } from "@/lib/investments/validation";

// Gold entry forms (#110): a starting holding, Buy, Sell and Price update, and the Entries list with Edit and Delete.
// Each form posts to a server action that repeats the rules; the database refuses an oversell and a bad shape.

const INITIAL_STATE: GoldEntryFormState = {};
const SUBMIT_CLASS = "inline-flex min-h-12 items-center justify-center rounded-2xl bg-mint px-5 text-[14px] font-semibold text-canvas transition-colors hover:bg-mint-hover disabled:cursor-wait disabled:opacity-60";
const DANGER_CLASS = "inline-flex min-h-12 items-center justify-center rounded-2xl border border-danger-line bg-danger-surface px-4 text-[14px] font-medium text-danger-ink transition-colors hover:bg-danger-hover disabled:cursor-wait disabled:opacity-60";
const ICON_BUTTON_CLASS = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-raised px-3 text-[13px] font-medium text-ink transition-colors hover:bg-raised-hover";
const SEGMENT_BUTTON = "inline-flex min-h-11 flex-1 items-center justify-center rounded-xl px-3 text-[13px] font-medium transition-colors";

const KIND_NAMES: Record<GoldEntryKind, string> = { starting: "Starting holding", buy: "Buy", sell: "Sell", price: "Price update" };

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p className="account-field-error" id={id}>{message}</p>;
}

// React clears uncontrolled fields after an action, so a rejected entry is put back as the owner typed it.
function useKeepEntriesOnError(formRef: RefObject<HTMLFormElement | null>, submitted: FormData | null, state: GoldEntryFormState) {
  useLayoutEffect(() => {
    const form = formRef.current;
    if (!form || !submitted || (!state.message && !state.errors)) return;
    for (const [name, value] of submitted.entries()) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement && field.type !== "hidden" && typeof value === "string") field.value = value;
    }
  }, [formRef, submitted, state]);
}

// One entry form. A new entry sends its kind; an edit (entry given) keeps the stored kind and sends the entry id. A sell
// also shows the cost it removes (#111), worked out from the account's entries (the entry being edited is left out).
export function GoldEntryForm({
  accountId,
  kind,
  defaultDate,
  entry,
  entries,
  onCancel,
}: {
  accountId: string;
  kind: GoldEntryKind;
  defaultDate: string;
  entry?: GoldEntryRecord;
  entries?: readonly GoldEntryRecord[];
  onCancel?: () => void;
}) {
  const [state, formAction, pending] = useActionState(saveGoldEntryAction, INITIAL_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  const [submitted, setSubmitted] = useState<FormData | null>(null);
  // The sell's date and grams as typed, so the preview follows them (the inputs stay uncontrolled).
  const [sellDraft, setSellDraft] = useState({ occurredOn: entry?.occurredOn ?? defaultDate, grams: entry?.grams ?? "" });
  useKeepEntriesOnError(formRef, submitted, state);
  const idPrefix = entry ? `gold-edit-${entry.id}` : `gold-${kind}`;
  const errors = state.errors;
  const showsGrams = kind !== "price";
  const showsTotal = kind === "starting" || kind === "buy";
  const showsPrice = kind === "price";
  const isSell = kind === "sell";
  const sellPreview = isSell && entries && isValidLocalDate(sellDraft.occurredOn)
    ? goldSellPreviewText(goldSellPreview(entries.filter((candidate) => candidate.id !== entry?.id), {
      occurredOn: sellDraft.occurredOn,
      grams: sellDraft.grams.trim(),
    }))
    : null;

  return (
    <form
      action={(formData) => {
        setSubmitted(formData);
        if (isSell) setSellDraft({ occurredOn: String(formData.get("occurredOn") ?? ""), grams: String(formData.get("grams") ?? "") });
        formAction(formData);
      }}
      className="space-y-5"
      data-draft-guard="true"
      data-draft-submit="true"
      ref={formRef}
    >
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="accountId" type="hidden" value={accountId} />
      {entry ? <input name="entryId" type="hidden" value={entry.id} /> : <input name="kind" type="hidden" value={kind} />}
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="account-field-label" htmlFor={`${idPrefix}-date`}>Date</label>
          <input
            aria-describedby={errors?.occurredOn ? `${idPrefix}-date-error` : undefined}
            aria-invalid={Boolean(errors?.occurredOn)}
            className="account-field-control"
            defaultValue={entry?.occurredOn ?? defaultDate}
            id={`${idPrefix}-date`}
            name="occurredOn"
            onChange={isSell ? (event) => {
              const occurredOn = event.currentTarget.value;
              setSellDraft((draft) => ({ ...draft, occurredOn }));
            } : undefined}
            required
            type="date"
          />
          <FieldError id={`${idPrefix}-date-error`} message={errors?.occurredOn} />
        </div>
        {showsGrams && (
          <div>
            <label className="account-field-label" htmlFor={`${idPrefix}-grams`}>Grams</label>
            <input
              aria-describedby={errors?.grams ? `${idPrefix}-grams-error` : undefined}
              aria-invalid={Boolean(errors?.grams)}
              autoComplete="off"
              className="account-field-control tabular-nums"
              defaultValue={entry?.grams ?? ""}
              id={`${idPrefix}-grams`}
              inputMode="decimal"
              name="grams"
              onChange={isSell ? (event) => {
                const grams = event.currentTarget.value;
                setSellDraft((draft) => ({ ...draft, grams }));
              } : undefined}
              required
              type="text"
            />
            <FieldError id={`${idPrefix}-grams-error`} message={errors?.grams} />
          </div>
        )}
        {showsPrice && (
          <div>
            <label className="account-field-label" htmlFor={`${idPrefix}-price`}>Price per gram (¥)</label>
            <input
              aria-describedby={errors?.pricePerGram ? `${idPrefix}-price-error` : `${idPrefix}-price-help`}
              aria-invalid={Boolean(errors?.pricePerGram)}
              autoComplete="off"
              className="account-field-control tabular-nums"
              defaultValue={entry?.pricePerGram ?? ""}
              id={`${idPrefix}-price`}
              inputMode="numeric"
              name="pricePerGram"
              required
              type="text"
            />
            <p className="account-field-help" id={`${idPrefix}-price-help`}>Whole yen. Values use the latest price on or before each date.</p>
            <FieldError id={`${idPrefix}-price-error`} message={errors?.pricePerGram} />
          </div>
        )}
      </div>
      {sellPreview && <p className="account-field-help" id={`${idPrefix}-cost`}><Amount>{sellPreview}</Amount></p>}
      {showsTotal && (
        <div>
          <label className="account-field-label" htmlFor={`${idPrefix}-paid`}>Total paid (¥), optional</label>
          <input
            aria-describedby={errors?.totalPaid ? `${idPrefix}-paid-error` : `${idPrefix}-paid-help`}
            aria-invalid={Boolean(errors?.totalPaid)}
            autoComplete="off"
            className="account-field-control tabular-nums"
            defaultValue={entry?.totalPaid ?? ""}
            id={`${idPrefix}-paid`}
            inputMode="numeric"
            name="totalPaid"
            type="text"
          />
          <p className="account-field-help" id={`${idPrefix}-paid-help`}>Blank means the cost is unknown. A transfer that paid for it is recorded separately.</p>
          <FieldError id={`${idPrefix}-paid-error`} message={errors?.totalPaid} />
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button className={SUBMIT_CLASS} disabled={pending} type="submit">{pending ? "Saving entry…" : entry ? "Save entry" : kind === "starting" ? "Save starting holding" : "Save entry"}</button>
        {onCancel && <button className={ICON_BUTTON_CLASS} onClick={onCancel} type="button">Cancel</button>}
      </div>
    </form>
  );
}

// Add entry: one segmented control (Buy · Sell · Price update) and the matching form.
export function GoldAddEntry({ accountId, defaultDate, entries }: { accountId: string; defaultDate: string; entries: readonly GoldEntryRecord[] }) {
  const [choice, setChoice] = useState<"buy" | "sell" | "price">("buy");
  const options: { value: "buy" | "sell" | "price"; label: string }[] = [
    { value: "buy", label: "Buy" },
    { value: "sell", label: "Sell" },
    { value: "price", label: "Price update" },
  ];
  return (
    <div className="space-y-5">
      <div aria-label="Entry type" className="flex gap-1 rounded-2xl border border-border bg-canvas/40 p-1" role="group">
        {options.map((option) => (
          <button
            aria-pressed={choice === option.value}
            className={`${SEGMENT_BUTTON} ${choice === option.value ? "bg-raised text-ink shadow-sm" : "text-muted hover:text-ink"}`}
            key={option.value}
            onClick={() => setChoice(option.value)}
            type="button"
          >
            {option.label}
          </button>
        ))}
      </div>
      <GoldEntryForm accountId={accountId} defaultDate={defaultDate} entries={entries} key={choice} kind={choice} />
    </div>
  );
}

// One row of the Entries list (newest first): Edit opens the form for that entry, Delete asks for confirmation first.
// noPrice marks the entry that makes the gold cost unknown (#111). startEditing opens its edit form, as the add-price link
// asks, and brings the row into view.
export function GoldEntryRow({ accountId, entry, entries, currencyCode, archived, noPrice, startEditing }: {
  accountId: string;
  entry: GoldEntryRecord;
  entries: readonly GoldEntryRecord[];
  currencyCode: string;
  archived: boolean;
  noPrice: boolean;
  startEditing: boolean;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">(startEditing ? "edit" : "view");
  const rowRef = useRef<HTMLLIElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (startEditing) rowRef.current?.scrollIntoView({ block: "center" });
  }, [startEditing]);
  // Cancel closes the edit form and drops the entry from the address, so the inspector's link can open it again (#111).
  function closeEdit() {
    setMode("view");
    const params = new URLSearchParams(window.location.search);
    if (!params.has("entry")) return;
    params.delete("entry");
    const query = params.toString();
    router.replace(query ? `${window.location.pathname}?${query}` : window.location.pathname, { scroll: false });
  }
  const [deleteState, deleteAction, deletePending] = useActionState(deleteGoldEntryAction, INITIAL_STATE);
  const dateLabel = formatOpeningDate(entry.occurredOn);
  const title = KIND_NAMES[entry.kind];
  const grams = entry.grams === null ? "" : `${formatGrams(entry.grams)} g`;

  if (mode === "edit") {
    return (
      <li className="investment-history-edit" ref={rowRef}>
        <GoldEntryForm accountId={accountId} defaultDate={entry.occurredOn} entries={entries} entry={entry} kind={entry.kind} onCancel={closeEdit} />
      </li>
    );
  }

  if (mode === "delete") {
    return (
      <li className="investment-history-edit" ref={rowRef}>
        <form action={deleteAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
          <input name="returnScrollTop" type="hidden" value="0" />
          <input name="accountId" type="hidden" value={accountId} />
          <input name="entryId" type="hidden" value={entry.id} />
          {deleteState.message && <p className="account-form-message" role="alert">{deleteState.message}</p>}
          <label className="flex min-h-11 cursor-pointer items-start gap-3 text-[13px] leading-6 text-muted">
            <input className="account-checkbox mt-1" name="confirmDelete" required type="checkbox" value="on" />
            <span>Delete the {title.toLowerCase()} of {dateLabel}. The holding and value are recalculated from the remaining entries.</span>
          </label>
          <div className="flex flex-wrap gap-3">
            <button className={DANGER_CLASS} disabled={deletePending} type="submit">{deletePending ? "Deleting entry…" : "Delete entry"}</button>
            <button className={ICON_BUTTON_CLASS} onClick={() => setMode("view")} type="button">Cancel</button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li ref={rowRef}>
      <div className="account-movement-main">
        <strong>
          {title}
          {noPrice && <>{" "}<span className="investment-stale-chip gold-no-price-chip">No price</span></>}
        </strong>
        {/* The paid amount goes through Amount, so the amount toggle hides it (#135); "no total paid" is not an amount. */}
        <span>
          {[dateLabel, entry.kind === "price" ? null : grams].filter(Boolean).join(" · ")}
          {entry.totalPaid !== null && (entry.kind === "starting" || entry.kind === "buy")
            ? <> · paid <Amount>{formatMoney(entry.totalPaid, "JPY")}</Amount></>
            : goldPaidText(entry.kind, entry.totalPaid) ? <> · {goldPaidText(entry.kind, entry.totalPaid)}</> : null}
        </span>
      </div>
      <div className="account-movement-value">
        <strong>{entry.kind === "price" ? <><Amount>{formatMoney(entry.pricePerGram ?? "0", currencyCode)}</Amount> per g</> : grams}</strong>
        {!archived && (
          <span className="investment-history-actions">
            <button aria-label={`Edit ${title.toLowerCase()} of ${dateLabel}`} className={ICON_BUTTON_CLASS} onClick={() => setMode("edit")} type="button">Edit</button>
            <button aria-label={`Delete ${title.toLowerCase()} of ${dateLabel}`} className={ICON_BUTTON_CLASS} onClick={() => setMode("delete")} type="button">Delete</button>
          </span>
        )}
      </div>
    </li>
  );
}
