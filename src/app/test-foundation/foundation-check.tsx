"use client";

import { useState } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import { Drawer } from "@/components/ui/drawer";

export function FoundationCheck() {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      <button className="page-add-button self-start" onClick={() => setOpen(true)} type="button">Open drawer</button>
      <Disclosure title="Details">
        <p>Disclosure body text.</p>
      </Disclosure>
      <Drawer onClose={() => setOpen(false)} open={open} title="Drawer check">
        <p>Drawer body text.</p>
        <button className="page-add-button" type="button">First action</button>
        <button className="page-add-button" type="button">Last action</button>
      </Drawer>
    </div>
  );
}
