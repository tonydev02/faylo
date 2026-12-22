// Reference-counted scroll lock. The first lock hides overflow on the target and the last unlock restores the
// value it found, so stacked or sibling drawers never leave the page locked or unlocked too early.
export type OverflowTarget = { style: { overflow: string } };

export type ScrollLock = { lock(): void; unlock(): void };

export function createScrollLock(target: OverflowTarget): ScrollLock {
  let count = 0;
  let savedOverflow = "";
  return {
    lock() {
      if (count === 0) {
        savedOverflow = target.style.overflow;
        target.style.overflow = "hidden";
      }
      count += 1;
    },
    unlock() {
      if (count === 0) return;
      count -= 1;
      if (count === 0) target.style.overflow = savedOverflow;
    },
  };
}
