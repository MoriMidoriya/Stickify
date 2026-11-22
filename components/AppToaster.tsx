"use client";

import type { CSSProperties } from "react";
import { Toaster } from "sonner";

/** Toasts styled from the app's own theme tokens, so they follow light/dark. */
export function AppToaster() {
  return (
    <Toaster
      position="top-center"
      closeButton
      duration={6000}
      style={
        {
          "--normal-bg": "var(--surface)",
          "--normal-text": "var(--fg)",
          "--normal-border": "var(--line)",
          "--border-radius": "14px",
        } as CSSProperties
      }
      toastOptions={{ style: { boxShadow: "var(--shadow)" } }}
    />
  );
}
