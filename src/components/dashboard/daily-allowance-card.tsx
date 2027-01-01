import Link from "next/link";
import type { ReactNode } from "react";
import { AllowanceAccountsPanel, AllowanceEditButton } from "@/components/dashboard/allowance-accounts";
import { Amount } from "@/components/dashboard/amount-visibility";
import { CARD, TITLE } from "@/components/dashboard/card-chrome";
import { MONTHLY_SELECTION } from "@/lib/categories/figures";
import type { AllowanceAccountsView } from "@/lib/dashboard/allowance-accounts";
import type { AllowanceBound, AllowanceWarning, DailyAllowance } from "@/lib/dashboard/daily-allowance";
import type { LaterAmount } from "@/lib/dashboard/later-expenses";

// The Daily allowance card (#279). Every figure and every word that depends on one comes from daily-allowance.ts.
const LINK = "inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4";
const BOUND_TEXT: Record<AllowanceBound, string> = { exact: "", at_least: "At least", at_most: "At most" };
const TONE_TEXT = { default: "text-ink", apricot: "text-apricot", rose: "text-rose" } as const;

type Ready = Extract<DailyAllowance, { kind: "ready" }>;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// Opens the overall monthly budget for this period, the first budget the card reads.
function setBudgetHref(periodKey: string | null): string {
  return `/categories?${periodKey === null ? "" : `month=${periodKey.slice(0, 7)}&`}selected=${MONTHLY_SELECTION}`;
}

function Warning({ warning }: { warning: AllowanceWarning }) {
  return (
    <p className={`mt-1.5 flex gap-2 text-[14px] font-medium leading-5 ${TONE_TEXT[warning.tone]}`} data-testid="daily-allowance-warning">
      <svg aria-hidden="true" className="mt-0.5 size-4 shrink-0" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
        {warning.tone === "apricot"
          ? <path d="M10.3 4.2L2.6 17.5a1.6 1.6 0 0 0 1.4 2.4h16a1.6 1.6 0 0 0 1.4-2.4L13.7 4.2a2 2 0 0 0-3.4 0zM12 9.5v4.5M12 16.8v.2" />
          : <path d="M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0zM12 7.5v5.5M12 16.3v.2" />}
      </svg>
      <span className="text-balance tracking-[-0.02em]">{warning.before}{warning.amount !== null && <Amount>{warning.amount}</Amount>}{warning.after}</span>
    </p>
  );
}

// The amounts joined as a list; an estimate says so after its amount (#296).
function LaterAmounts({ amounts }: { amounts: readonly LaterAmount[] }) {
  return (
    <>
      {amounts.map((amount, index) => (
        <span key={index}>
          {index > 0 && (index === amounts.length - 1 ? " and " : ", ")}
          <Amount>{amount.amount}</Amount>
          {amount.estimated && " (at today’s rate)"}
        </span>
      ))}
    </>
  );
}

// What the card has set aside from the expenses dated later in the period (#282, #296). Nothing to name, no line.
function LaterExpenses({ later }: { later: Ready["laterExpenses"] }) {
  if (later.kind === "none") return null;
  return (
    <p className="mt-1.5 text-pretty text-[13px] leading-5 tracking-[-0.02em] tabular-nums text-muted" data-testid="daily-allowance-later">
      {later.kind === "failed" ? "Expenses later this period could not be loaded, so none are set aside." : (
        <>
          Already set aside: <LaterAmounts amounts={later.total} /> of expenses later this period
          {later.fromBalance === "none" && ", from the budget only"}
          {Array.isArray(later.fromBalance) && <>, <LaterAmounts amounts={later.fromBalance} /> of it from the available balance</>}
        </>
      )}
    </p>
  );
}

// The days part: a space, then "÷ 3 days" as one piece that does not break. A screen reader hears "divided by 3 days".
function DaysPart({ daysLeft }: { daysLeft: number }) {
  return (
    <>
      {" "}
      <span aria-hidden="true" className="whitespace-nowrap">÷ {daysLeft} days</span>
      <span className="sr-only">, divided by {daysLeft} days</span>
    </>
  );
}

// One line of the card's list. count is the number of accounts that count, shown on Available balance only when the owner has
// chosen some (null otherwise). edit adds the Edit button. On a card narrower than 400px the count, the days and Edit take a
// line of their own, and the amount moves to the top right of the row. The narrow row also uses the tracking and gap of the
// warning and the later line, so the label, the days and the amount fit the 320px phone as in the mockup (#296).
function Row({ label, used, daysLeft, count = null, edit = false, children, note, quietNote }: {
  label: string;
  used: boolean;
  daysLeft: number;
  count?: number | null;
  edit?: boolean;
  children: ReactNode;
  note?: ReactNode;
  quietNote?: ReactNode;
}) {
  const days = used && daysLeft > 1 ? <DaysPart daysLeft={daysLeft} /> : null;
  const editButton = edit ? <AllowanceEditButton /> : null;
  return (
    <div className={`relative flex flex-wrap items-baseline justify-between gap-x-3 @max-[400px]:gap-x-2 @max-[400px]:tracking-[-0.02em] text-[14px] leading-6 ${used ? "text-ink" : "text-muted"}`}>
      <dt className={`min-w-0 flex-[1_1_0%] ${count === null ? "" : "@max-[400px]:basis-full"}`}>
        {label}
        {/* One element in every state, so Edit keeps its place, and the focus on it, when the count appears or goes (#296). */}
        <span className={count === null ? undefined : "@max-[400px]:block"}>
          {count !== null && (
            <>
              <span className="@max-[400px]:hidden"> · </span>
              {plural(count, "account")}
            </>
          )}
          {days}
          {editButton}
        </span>
      </dt>
      <dd className={`ml-auto whitespace-nowrap tabular-nums ${used ? "font-semibold" : ""} ${count === null ? "" : "@max-[400px]:absolute @max-[400px]:top-0 @max-[400px]:right-0"}`}>{children}</dd>
      {note && <dd className="basis-full text-[12px] leading-[18px] text-amber">{note}</dd>}
      {quietNote && <dd className="basis-full text-[12px] leading-[18px] text-muted">{quietNote}</dd>}
    </div>
  );
}

function BoundAmount({ bound, amount }: { bound: AllowanceBound; amount: string }) {
  return <>{bound !== "exact" && `${BOUND_TEXT[bound]} `}<Amount>{amount}</Amount></>;
}

// The budget's note: the expenses not counted and the stale rates, joined with " · ".
function budgetNote(budget: NonNullable<Ready["budget"]>): string | null {
  const parts: string[] = [];
  if (budget.uncountedExpenses > 0) parts.push(`${plural(budget.uncountedExpenses, "expense")} not counted · rate missing`);
  parts.push(...budget.stale);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function BalanceNote({ balance }: { balance: Ready["balance"] }) {
  const parts: ReactNode[] = [];
  if (balance.excluded.length > 0) {
    parts.push(<span key="excluded">Excludes {balance.excluded.map((amount, index) => <span key={amount}>{index > 0 && ", "}<Amount>{amount}</Amount></span>)} · rate missing</span>);
  }
  if (balance.unavailableCount > 0) parts.push(<span key="unavailable">{plural(balance.unavailableCount, "balance")} unavailable</span>);
  for (const text of balance.stale) parts.push(<span key={text}>{text}</span>);
  return parts.map((part, index) => <span key={index}>{index > 0 && " · "}{part}</span>);
}

function Figures({ allowance, periodKey, editable }: { allowance: Ready; periodKey: string | null; editable: boolean }) {
  const { balance, budget, daysLeft, figure, warning } = allowance;
  const hasBalanceNote = balance.excluded.length > 0 || balance.unavailableCount > 0 || balance.stale.length > 0;
  return (
    <>
      {figure === null ? (
        <p className="mt-3 text-[24px] font-semibold leading-8 tracking-[-0.02em] text-amber" data-testid="daily-allowance-figure">{allowance.missing}</p>
      ) : (
        <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-[clamp(32px,12cqw,44px)] font-semibold leading-[1.15] tracking-[-0.03em] tabular-nums" data-testid="daily-allowance-figure">
          {figure.bound !== "exact" && <><span className="text-[17px] font-medium leading-[22px] tracking-normal text-fog">{BOUND_TEXT[figure.bound]}</span>{" "}</>}
          <Amount className={TONE_TEXT[figure.tone]}>{figure.amount}</Amount>{" "}
          <span className="text-[15px] font-medium leading-[22px] tracking-normal text-muted">{daysLeft === 1 ? "for today" : "a day"}</span>
        </p>
      )}
      {warning !== null && <Warning warning={warning} />}
      <LaterExpenses later={allowance.laterExpenses} />
      <dl className="mt-3 grid gap-1 border-t border-border pt-2.5">
        {budget === null
          ? <Row daysLeft={daysLeft} label="No budget set" used={false}><Link className={`${LINK} -my-2.5`} href={setBudgetHref(periodKey)}>Set a budget</Link></Row>
          : (
            <Row daysLeft={daysLeft} label="Budget left" note={budgetNote(budget)} used={budget.used}>
              <BoundAmount amount={budget.amount} bound={budget.bound} />
            </Row>
          )}
        <Row
          count={balance.pickedCount}
          daysLeft={daysLeft}
          edit={editable}
          label="Available balance"
          note={hasBalanceNote && <BalanceNote balance={balance} />}
          quietNote={balance.fellBack ? "The accounts you ticked are archived, so all accounts count again." : null}
          used={balance.used}
        >
          {balance.amount === null ? (balance.excluded.length > 0 ? "Rate missing" : "Unavailable") : <BoundAmount amount={balance.amount} bound={balance.bound} />}
        </Row>
      </dl>
    </>
  );
}

// The section is a size container, so the figure is sized by the card's own width, which is narrow at 1024px.
// accounts: the Edit panel's rows (#296), null when the accounts could not be read. Only a ready card has the panel.
export function DailyAllowanceCard({ allowance, periodKey, accounts }: { allowance: DailyAllowance; periodKey: string | null; accounts: AllowanceAccountsView | null }) {
  const section = (
    <section aria-labelledby="daily-allowance-title" className={`${CARD} @container`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className={TITLE} id="daily-allowance-title">Daily allowance</h2>
        {allowance.kind !== "unavailable" && <span className="text-[13px] leading-5 tabular-nums text-muted">{plural(allowance.daysLeft, "day")} left</span>}
      </div>
      {allowance.kind === "unavailable" && <p className="mt-3 text-[14px] leading-5 text-clay" role="alert">Daily allowance is unavailable. Try reloading the Dashboard.</p>}
      {allowance.kind === "no_account" && (
        <p className="mt-3 text-[14px] leading-5 text-muted">No bank or cash account yet. <Link className={LINK} href="/accounts/new">Add an account</Link></p>
      )}
      {allowance.kind === "ready" && <Figures allowance={allowance} editable={accounts !== null} periodKey={periodKey} />}
    </section>
  );
  if (allowance.kind === "ready" && accounts !== null) {
    return <AllowanceAccountsPanel picked={accounts.picked} rows={accounts.rows}>{section}</AllowanceAccountsPanel>;
  }
  return section;
}
