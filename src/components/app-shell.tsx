import Link from "next/link";
import type { ReactNode } from "react";
import { formatEffectiveBalance } from "@/lib/accounts/presentation";
import { listAccounts, type TrackedAccount } from "@/lib/accounts/repository";
import { SettingsOpenerTracker } from "@/components/settings/settings-opener-tracker";

type IconName = "mark" | "overview" | "activity" | "accounts" | "categories" | "insights" | "settings" | "arrow" | "plus" | "shield" | "spark";

const iconPaths: Record<IconName, ReactNode> = {
  mark: (
    <>
      <path d="M5.5 14.2c0-4.4 3.1-7.3 8.8-9.4-.2 5.8-2.1 9.4-6.4 10.8" />
      <path d="M7 18.5c2.1-3.3 4.6-5.5 8.3-7.6" />
      <path d="M13.5 18.5h5" />
    </>
  ),
  overview: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="13.5" y="3.5" width="7" height="4.5" rx="1.8" />
      <rect x="13.5" y="10.5" width="7" height="10" rx="1.8" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
    </>
  ),
  activity: <path d="M3 12h4l2.2-6 4.2 12 2.2-6H21" />,
  accounts: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M3.5 9h17M7.5 15h3" />
    </>
  ),
  categories: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1.5" />
      <rect x="14" y="4" width="6" height="6" rx="1.5" />
      <rect x="4" y="14" width="6" height="6" rx="1.5" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" />
    </>
  ),
  insights: (
    <>
      <path d="M4 19.5V12m5 7.5V6m5 13.5v-5m5 5V9" />
      <path d="M2.5 20.5h19" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="m19.4 15 .1.1a1.7 1.7 0 0 1-2.4 2.4l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a1.7 1.7 0 0 1-3.4 0v-.2a1.7 1.7 0 0 0-2.9-1.2l-.1.1a1.7 1.7 0 0 1-2.4-2.4l.1-.1a1.7 1.7 0 0 0-1.2-2.9H4a1.7 1.7 0 0 1 0-3.4h.2a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a1.7 1.7 0 0 1 2.4-2.4l.1.1a1.7 1.7 0 0 0 2.9-1.2V2a1.7 1.7 0 0 1 3.4 0v.2a1.7 1.7 0 0 0 2.9 1.2l.1-.1a1.7 1.7 0 0 1 2.4 2.4l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.2a1.7 1.7 0 0 1 0 3.4h-.2a1.7 1.7 0 0 0-1.2 2.9Z" />
    </>
  ),
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  plus: <path d="M12 5v14m-7-7h14" />,
  shield: (
    <>
      <path d="M12 3.5 19 6v5.3c0 4.2-2.9 7.4-7 9.2-4.1-1.8-7-5-7-9.2V6l7-2.5Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  spark: (
    <>
      <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
      <path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" />
    </>
  ),
};

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      viewBox="0 0 24 24"
    >
      {iconPaths[name]}
    </svg>
  );
}

type AppSection = "overview" | "accounts" | "transactions" | "categories" | "settings";

const navigationItems: { label: string; icon: IconName; href: string; section: AppSection }[] = [
  { label: "Dashboard", icon: "overview", href: "/", section: "overview" },
  { label: "Transactions", icon: "activity", href: "/transactions", section: "transactions" },
  { label: "Accounts", icon: "accounts", href: "/accounts", section: "accounts" },
  { label: "Categories", icon: "categories", href: "/categories", section: "categories" },
  { label: "Settings", icon: "settings", href: "/settings", section: "settings" },
];

function Brand() {
  return (
    <Link aria-label="Faylo dashboard" className="inline-flex items-center gap-2.5" data-confirm-discard="true" href="/">
      <span className="flex size-9 items-center justify-center rounded-xl bg-forest text-mint">
        <Icon className="size-[21px]" name="mark" />
      </span>
      <span className="text-[20px] font-semibold tracking-[-0.05em] text-ink">Faylo</span>
    </Link>
  );
}

function Navigation({ mobile = false, activeSection }: { mobile?: boolean; activeSection: AppSection }) {
  return (
    <nav aria-label={mobile ? "Mobile primary navigation" : "Primary navigation"}>
      <ul className={mobile ? "grid grid-cols-4 gap-1" : "space-y-1"}>
        {navigationItems.filter((item) => !mobile || item.section !== "settings").map((item) => {
          const active = item.section === activeSection;
          return (
            <li key={item.section}>
              <Link
                aria-current={active ? "page" : undefined}
                className={`${mobile ? "nav-item nav-item-mobile" : "nav-item"}${active ? " nav-item-active" : ""}`}
                data-confirm-discard="true"
                href={item.href}
              >
                <Icon className="size-[18px] shrink-0" name={item.icon} />
                <span>{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function AccountShortcutGroup({ title, accounts }: { title: string; accounts: TrackedAccount[] }) {
  if (accounts.length === 0) return null;

  return (
    <details className="account-shortcut-group" open>
      <summary className="account-shortcut-heading">
        <span>{title}</span>
        <span className="rounded-md bg-raised px-1.5 py-0.5 text-[12px] tabular-nums text-muted">{accounts.length}</span>
      </summary>
      <ul className="mt-1 space-y-0.5">
        {accounts.map((account) => (
          <li key={account.id}>
            <Link
              aria-label={`Open ${account.name}, ${formatEffectiveBalance(account.balance, account.currencyCode)}`}
              className="account-shortcut"
              data-confirm-discard="true"
              href={`/accounts?selected=${account.id}`}
              title={account.name}
            >
              <span className="account-shortcut-content">
                <span className="account-shortcut-name">{account.name}</span>
                <span className="account-shortcut-balance">{formatEffectiveBalance(account.balance, account.currencyCode)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

function AccountShortcuts({ accounts }: { accounts: TrackedAccount[] | null }) {
  if (accounts === null) {
    return <p className="px-3 py-3 text-[13px] leading-5 text-muted">Account shortcuts are unavailable.</p>;
  }

  const active = accounts.filter((account) => account.status === "active");
  const bankAndCash = active.filter((account) => account.accountKind === "bank" || account.accountKind === "cash");
  const investments = active.filter((account) => account.accountKind === "investment");

  if (active.length === 0) {
    return (
      <div className="px-3 py-3">
        <p className="text-[13px] text-muted">No active accounts</p>
        <Link className="mt-1 inline-flex min-h-10 items-center text-[13px] font-medium text-mint underline underline-offset-4" data-confirm-discard="true" href="/accounts?create=account">Add an account</Link>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <AccountShortcutGroup accounts={bankAndCash} title="Bank & cash" />
      <AccountShortcutGroup accounts={investments} title="Investment ledger" />
    </div>
  );
}

function WorkspaceTitle({ activeSection }: { activeSection: AppSection }) {
  const labels: Record<AppSection, string> = {
    overview: "Dashboard",
    transactions: "Transactions",
    accounts: "Accounts",
    categories: "Categories",
    settings: "Settings",
  };

  return (
    <p className="hidden text-[13px] font-medium text-muted lg:block">
      Faylo <span className="mx-2 text-border">/</span><span className="text-ink">{labels[activeSection]}</span>
    </p>
  );
}

export async function AppShell({
  children,
  ownerId,
  accountShortcuts,
  activeSection = "overview",
  showAddTransaction = true,
  addTransactionHref = "/transactions/new",
}: {
  children: ReactNode;
  ownerId: string;
  accountShortcuts?: TrackedAccount[] | null;
  activeSection?: AppSection;
  showAddTransaction?: boolean;
  addTransactionHref?: string;
}) {
  const accountResult = accountShortcuts === undefined ? await listAccounts(ownerId) : null;
  const accounts = accountShortcuts !== undefined
    ? accountShortcuts
    : accountResult?.ok
      ? accountResult.value
      : null;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <SettingsOpenerTracker />
      <a className="skip-link" href="#main-content">Skip to main content</a>

      <aside className="app-sidebar fixed inset-y-0 left-0 z-30 hidden w-[240px] flex-col border-r border-border bg-chrome lg:flex">
        <div className="px-5 pt-6">
          <Brand />
        </div>
        <div className="px-3 pt-8">
          <p className="mb-3 px-3 text-[12px] font-medium text-muted">Workspace</p>
          <Navigation activeSection={activeSection} />
        </div>
        <div className="my-5 border-t border-border" />
        <div className="min-h-0 flex-1 overflow-y-auto px-3">
          <p className="mb-2 px-3 text-[12px] font-medium text-muted">Accounts</p>
          <AccountShortcuts accounts={accounts} />
        </div>
      </aside>

      <div className="lg:pl-[240px]">
        <header className="app-header sticky top-0 z-20 border-b border-border bg-chrome">
          <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="lg:hidden">
              <Brand />
            </div>
            <WorkspaceTitle activeSection={activeSection} />
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {showAddTransaction && (
                <Link
                  aria-label="Add transaction"
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-mint px-3.5 text-[14px] font-semibold text-canvas transition-colors hover:bg-[#a0d8b8] sm:px-4"
                  data-confirm-discard="true"
                  href={addTransactionHref}
                  scroll={false}
                >
                  <Icon className="size-4" name="plus" />
                  <span className="hidden sm:inline">Add transaction</span>
                  <span className="sm:hidden">Add</span>
                </Link>
              )}
              <Link aria-label="Open Settings" className="inline-flex size-11 items-center justify-center rounded-xl border border-border text-muted transition-colors hover:bg-raised hover:text-ink lg:hidden" data-confirm-discard="true" href="/settings">
                <Icon className="size-[18px]" name="settings" />
              </Link>
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="mx-auto min-h-[calc(100vh-64px)] max-w-[1440px] px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-7 sm:px-6 sm:pt-8 lg:px-8 lg:pb-16 lg:pt-10">
          {children}
        </main>
      </div>

      <div className="mobile-nav-shell fixed inset-x-0 bottom-0 z-30 border-t border-border bg-chrome px-2 pt-1.5 lg:hidden">
        <Navigation activeSection={activeSection} mobile />
      </div>
    </div>
  );
}

