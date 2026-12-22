"use client";

import { useState } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import { Drawer } from "@/components/ui/drawer";

export function FoundationCheck() {
  const [open, setOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <button className="page-add-button self-start" onClick={() => setOpen(true)} type="button">Open drawer</button>
      <button className="page-add-button self-start" onClick={() => setFormOpen(true)} type="button">Open form sheet</button>
      <Disclosure count={2} headingLevel={4} title="Details">
        <p>Disclosure body text.</p>
      </Disclosure>
      <Drawer onClose={() => setOpen(false)} open={open} title="Drawer check">
        <p>Drawer body text.</p>
        <button className="page-add-button" type="button">First action</button>
        <button className="page-add-button" type="button">Last action</button>
        <label className="flex flex-col gap-1">
          <span>Draft name</span>
          <input className="rounded-lg border border-border bg-raised p-2 text-ink" type="text" />
        </label>
        <div aria-hidden="true" className="h-[1200px]" />
      </Drawer>
      <Drawer onClose={() => setFormOpen(false)} open={formOpen} size="form" title="Form check">
        <p>Form body text.</p>
        <button className="page-add-button" type="button">Form action</button>
        <div aria-hidden="true" className="h-[1200px]" />
      </Drawer>
    </div>
  );
}
