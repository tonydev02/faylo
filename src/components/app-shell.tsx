import Link from "next/link";
import { SettingsOpenerTracker } from "@/components/settings/settings-opener-tracker";
import { AccountMenu } from "@/components/shell/account-menu";
import { Icon, type IconName } from "@/components/shell/icons";
import { SearchForm } from "@/components/shell/search-form";
import { ShellFrame } from "@/components/shell/shell-frame";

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
    <Link aria-label="Faylo dashboard" className="inline-flex items-center gap-2.5" data-confirm-discard="true" href="/">
      <span className="flex size-9 items-center justify-center rounded-xl bg-forest text-mint">
        <Icon className="size-[21px]" name="mark" />
      </span>
      <span className="sidebar-label text-[20px] font-semibold tracking-[-0.05em] text-ink">Faylo</span>
    </Link>
  );
}

function SidebarNavigation({ activeSection }: { activeSection: AppSection }) {
  return (
    <nav aria-label="Primary navigation" className="app-sidebar-nav">
      <ul className="flex flex-col gap-1">
        {navigationItems.map((item) => {
          const active = item.section === activeSection;
          return (
            <li key={item.section}>
              <Link
                aria-current={active ? "page" : undefined}
                className="sidebar-link"
                data-confirm-discard="true"
                href={item.href}
                title={item.label}
              >
                <Icon className="size-[21px] shrink-0" name={item.icon} />
                <span className="sidebar-label">{item.label}</span>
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
                className={`nav-item nav-item-mobile${active ? " nav-item-active" : ""}`}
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

// Add transaction is always in the top bar (#127). Pages add their own add action in their page header, not here.
export function AppShell({
  children,
  activeSection = "overview",
  addTransactionHref = "/transactions/new",
  wide = false,
  search,
}: {
  children: React.ReactNode;
  activeSection?: AppSection;
  addTransactionHref?: string;
  // Fills the width beside the sidebar rather than the 1440px column (Categories, #144; Transactions, #131).
  wide?: boolean;
  // The applied search text and the filters a search keeps. Only the Transactions page passes it (#131).
  search?: { query: string; hiddenFields: Record<string, string> };
}) {
  return (
    <>
      <SettingsOpenerTracker />
      <ShellFrame
        brand={<Brand />}
        header={
          <header className="app-header sticky top-0 z-20 border-b border-border bg-chrome">
            <div className={`relative mx-auto flex h-16 ${wide ? "" : "max-w-[1440px] "}items-center gap-2 px-4 sm:px-6 lg:h-[68px] lg:gap-[18px] lg:px-8`}>
              <div className="mr-auto lg:hidden">
                <Brand />
              </div>
              <SearchForm applied={search?.query} hiddenFields={search?.hiddenFields} key={JSON.stringify([search?.query ?? "", search?.hiddenFields ?? {}])} />
              <div className="flex shrink-0 items-center gap-2 lg:gap-[18px]">
                <Link
                  aria-label="Add transaction"
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-mint/30 bg-forest px-3.5 text-[14px] font-semibold text-ink transition-colors hover:brightness-110 sm:px-4"
                  data-confirm-discard="true"
                  href={addTransactionHref}
                  scroll={false}
                >
                  <Icon className="size-4" name="plus" />
                  <span className="hidden sm:inline">Add transaction</span>
                  <span className="sm:hidden">Add</span>
                </Link>
                <AccountMenu />
              </div>
            </div>
          </header>
        }
        mobileNavigation={
          <div className="mobile-nav-shell fixed inset-x-0 bottom-0 z-30 border-t border-border bg-chrome px-2 pt-1.5 lg:hidden">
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
