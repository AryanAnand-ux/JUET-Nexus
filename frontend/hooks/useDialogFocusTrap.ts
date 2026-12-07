"use client";

import { useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

/**
 * Pure helper computing the wrapped target index for modal Tab cycling.
 */
export function getNextTrapFocusIndex(
  currentIndex: number,
  total: number,
  shiftKey: boolean
): number {
  if (total <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= total) {
    return shiftKey ? total - 1 : 0;
  }
  return shiftKey ? (currentIndex - 1 + total) % total : (currentIndex + 1) % total;
}

export function getNextTabIndexForKey(
  key: string,
  currentIndex: number,
  total: number,
  orientation: "horizontal" | "vertical" = "horizontal"
): number | null {
  if (total <= 0) return null;
  const nextKeys = orientation === "vertical" ? ["ArrowDown", "ArrowRight"] : ["ArrowRight", "ArrowDown"];
  const prevKeys = orientation === "vertical" ? ["ArrowUp", "ArrowLeft"] : ["ArrowLeft", "ArrowUp"];
  if (nextKeys.includes(key)) {
    return (currentIndex + 1) % total;
  }
  if (prevKeys.includes(key)) {
    return (currentIndex - 1 + total) % total;
  }
  if (key === "Home") return 0;
  if (key === "End") return total - 1;
  return null;
}

export function handleTabListKeyDown(
  e: { key: string; currentTarget: EventTarget | null; preventDefault: () => void },
  orientation: "horizontal" | "vertical" = "horizontal"
): void {
  const target = e.currentTarget as HTMLElement | null;
  const list =
    target?.getAttribute("role") === "tablist"
      ? target
      : target?.closest<HTMLElement>('[role="tablist"]');
  if (!list) return;
  const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])'));
  if (tabs.length === 0) return;
  const active = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
  const currentIndex = active ? tabs.indexOf(active) : -1;
  if (currentIndex === -1) return;

  const nextIndex = getNextTabIndexForKey(e.key, currentIndex, tabs.length, orientation);
  if (nextIndex === null) return;

  e.preventDefault();
  const nextTab = tabs[nextIndex];
  nextTab?.focus();
  nextTab?.click();
}

/**
 * Traps keyboard Tab focus inside an open modal dialog, handles Escape once,
 * and restores focus to the opener element when closed.
 */
export function useDialogFocusTrap(
  isOpen: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  onClose?: () => void
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;

    const getFocusables = (): HTMLElement[] => {
      if (!container) return [];
      return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => {
          if (el.getAttribute("aria-hidden") === "true") return false;
          if (typeof window !== "undefined") {
            const style = window.getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden") return false;
          }
          return true;
        }
      );
    };

    // Move initial focus inside the dialog cleanly
    const focusables = getFocusables();
    if (focusables.length > 0) {
      focusables[0].focus();
    } else {
      container?.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (onCloseRef.current) {
          e.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (e.key !== "Tab" || !container) return;

      const items = getFocusables();
      if (items.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const currentIndex = active ? items.indexOf(active) : -1;

      if (currentIndex === -1) {
        e.preventDefault();
        const targetIndex = getNextTrapFocusIndex(-1, items.length, e.shiftKey);
        items[targetIndex]?.focus();
        return;
      }

      if (e.shiftKey && currentIndex === 0) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (!e.shiftKey && currentIndex === items.length - 1) {
        e.preventDefault();
        items[0].focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, containerRef]);
}
