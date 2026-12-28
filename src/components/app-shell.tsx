import Link from "next/link";
import { SettingsOpenerTracker } from "@/components/settings/settings-opener-tracker";
import { AccountMenu } from "@/components/shell/account-menu";
import { AddTransactionLink } from "@/components/shell/add-transaction-link";
import { BrandMark } from "@/components/shell/brand-mark";
import { Icon, type IconName } from "@/components/shell/icons";
import { SearchForm } from "@/components/shell/search-form";
import { ShellFrame } from "@/components/shell/shell-frame";
import { ADD_TRANSACTION_CLASS, AVATAR_BUTTON_CLASS, SEARCH_FIELD_RADIUS_CLASS } from "@/components/shell/top-bar-classes";

export { Icon };

type AppSection = "overview" | "accounts" | "transactions" | "categories" | "settings";

// Settings is reached from the avatar menu, so it is not a navigation item.
const navigationItems: { label: string; icon: IconName; href: string; section: AppSection }[] = [
  { label: "Dashboard", icon: "overview", href: "/", section: "overview" },
  { label: "Accounts", icon: "accounts", href: "/accounts", section: "accounts" },
  { label: "Transactions", icon: "transfer", href: "/transactions", section: "transactions" },
  { label: "Categories", icon: "pie", href: "/categories", section: "categories" },
];

function Brand() {
  return (
    <Link aria-label="Faylo dashboard" className="inline-flex items-center gap-[7px]" data-confirm-discard="true" href="/">
      <BrandMark />
      <span className="sidebar-label text-[20px] font-semibold tracking-[-0.05em] text-ink">Faylo</span>
    </Link>
  );
}

function SidebarNavigation({ activeSection }: { activeSection: AppSection }) {
  return (
    <nav aria-label="Primary navigation" className="app-sidebar-nav">
      <p className="app-sidebar-section"><span>Workspace</span></p>
      <ul className="app-sidebar-list">
        {navigationItems.map((item) => {
          const active = item.section === activeSection;
          return (
            <li key={item.section}>
              <Link
                aria-current={active ? "page" : undefined}
                className="sidebar-link"
                data-confirm-discard="true"
                href={item.href}
              >
                <Icon className="size-[21px] shrink-0" name={item.icon} />
                <span className="sidebar-label">{item.label}</span>
                <span aria-hidden="true" className="sidebar-tip">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function MobileNavigation({ activeSection }: { activeSection: AppSection }) {
  return (
    <nav aria-label="Mobile primary navigation">
      <ul className="grid grid-cols-4 gap-1">
        {navigationItems.map((item) => {
          const active = item.section === activeSection;
          return (
            <li key={item.section}>
              <Link
                aria-current={active ? "page" : undefined}
                className={`nav-item-mobile${active ? " nav-item-active" : ""}`}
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

// The route's loading fallback keeps the top bar on screen, inert (#173): the phone logo, the search field (on phone its
// icon button) and the Add transaction and avatar. No ids and no menu: the page behind it renders those once it arrives.
// The search field is disabled, so it takes no focus or input while the route loads (#195, P-033).
function LoadingTopBar({ wide }: { wide: boolean }) {
  return (
    <header className="app-header sticky top-0 z-20 border-b border-border bg-chrome">
      <div className={`relative mx-auto flex h-16 ${wide ? "" : "max-w-[1440px] "}items-center gap-2 px-4 sm:px-6 lg:h-[68px] lg:gap-[18px] lg:px-8`}>
        <div className="mr-auto lg:hidden">
          <Brand />
        </div>
        <div className="flex items-center lg:mr-auto">
          <button aria-label="Search transactions" className={`inline-flex size-11 items-center justify-center ${SEARCH_FIELD_RADIUS_CLASS} border border-border text-muted sm:hidden`} disabled type="button">
            <Icon className="size-[18px]" name="search" />
          </button>
          <div className={`hidden min-h-11 min-w-0 items-center gap-2.5 ${SEARCH_FIELD_RADIUS_CLASS} border border-border bg-surface px-3 sm:flex sm:w-[min(30vw,348px)]`}>
            <Icon className="size-[18px] shrink-0 text-muted" name="search" />
            <input aria-label="Search transactions" className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-muted focus:outline-none" disabled placeholder="Search transactions" type="text" />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 lg:gap-[18px]">
          <span aria-disabled="true" aria-label="Add transaction" className={ADD_TRANSACTION_CLASS} role="link">
            <Icon className="size-4 text-mint" name="plus" />
            <span className="hidden sm:inline">Add transaction</span>
            <span className="sm:hidden">Add</span>
          </span>
          <button aria-label="Account menu" className={AVATAR_BUTTON_CLASS} disabled type="button">
            <Icon className="size-[18px]" name="user" />
          </button>
        </div>
      </div>
    </header>
  );
}

// Add transaction is always in the top bar (#127). Pages add their own add action in their page header, not here.
export function AppShell({
  children,
  activeSection = "overview",
  addTransactionHref = "/transactions/new",
  wide = false,
  loading = false,
  search,
}: {
  children: React.ReactNode;
  activeSection?: AppSection;
  addTransactionHref?: string;
  // Fills the width beside the sidebar rather than the 1440px column (Categories, #144; Transactions, #131).
  wide?: boolean;
  // A route's loading fallback: the navigation stays, and the top bar keeps its Add transaction and avatar inert (#162, #173).
  loading?: boolean;
  // The applied search text and the filters a search keeps. Only the Transactions page passes it (#131).
  search?: { query: string; hiddenFields: Record<string, string> };
}) {
  return (
    <>
      {loading ? null : <SettingsOpenerTracker />}
      <ShellFrame
        brand={<Brand />}
        loading={loading}
        header={loading ? <LoadingTopBar wide={wide} /> :
          <header className="app-header sticky top-0 z-20 border-b border-border bg-chrome">
            <div className={`relative mx-auto flex h-16 ${wide ? "" : "app-header-column max-w-[1440px] "}items-center gap-2 px-4 sm:px-6 lg:h-[68px] lg:gap-[18px] lg:px-8`}>
              <div className="mr-auto lg:hidden">
                <Brand />
              </div>
              <SearchForm applied={search?.query} hiddenFields={search?.hiddenFields} key={JSON.stringify([search?.query ?? "", search?.hiddenFields ?? {}])} />
              <div className="flex shrink-0 items-center gap-2 lg:gap-[18px]">
                <AddTransactionLink href={addTransactionHref} />
                <AccountMenu />
              </div>
            </div>
          </header>
        }
        mobileNavigation={
          <div className="mobile-nav-shell fixed inset-x-0 bottom-0 z-30 border-t border-border bg-chrome px-1.5 pt-1.5 lg:hidden">
            <MobileNavigation activeSection={activeSection} />
          </div>
        }
        navigation={<SidebarNavigation activeSection={activeSection} />}
        wide={wide}
      >
        {children}
      </ShellFrame>
    </>
  );
}
