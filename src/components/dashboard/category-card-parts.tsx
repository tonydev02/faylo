import Link from "next/link";
import { LINK_ACTION, TITLE } from "@/components/dashboard/card-chrome";

// The title of a category card, with the period it covers at the right (#201).
export function CategoryCardHeader({ id, title, periodName }: { id: string; title: string; periodName: string | null }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className={TITLE} id={id}>{title}</h2>
      {periodName !== null && <p className="text-[13px] text-muted">{periodName}</p>}
    </div>
  );
}

// The row's one link: its name, stretched over the whole row (the li is `relative`), so the figures stay plain text.
export function CategoryRowLink({ href, name }: { href: string; name: string }) {
  return <Link className="break-words text-[15px] font-medium text-ink after:absolute after:inset-0 after:content-[''] hover:text-mint" href={href}>{name}</Link>;
}

export function MoreLink({ href, count, noun }: { href: string; count: number; noun: "categories" | "budgets" }) {
  if (count === 0) return <Link className={LINK_ACTION} href={href}>{`All ${noun}`}</Link>;
  return <Link className={`${LINK_ACTION} gap-1`} href={href}>{`${count} more`}<span className="sr-only">{` ${count === 1 ? (noun === "categories" ? "category" : "budget") : noun}`}</span><span aria-hidden="true">→</span></Link>;
}
