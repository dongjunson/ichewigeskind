"use client";

import { useEffect } from "react";

// Old shared links may still point at removed or renamed sections.
const HASH_ALIASES: Record<string, string> = { work: "frames", timeline: "frames" };

export function SectionHashSync({ ids }: { ids: string[] }) {
  useEffect(() => {
    const sections = ids
      .map((id) => document.getElementById(id))
      .filter((section): section is HTMLElement => section !== null);
    if (sections.length === 0) return;

    const rawHash = window.location.hash.slice(1);
    const aliasedHash = HASH_ALIASES[rawHash];
    if (aliasedHash && ids.includes(aliasedHash)) {
      document.getElementById(aliasedHash)?.scrollIntoView({ behavior: "auto" });
    }

    let currentHash = window.location.hash.slice(1) || null;
    let frame: number | null = null;

    const syncHash = () => {
      frame = null;
      if (window.location.pathname.startsWith("/photos/")) return;

      let active: string | null = null;
      for (const section of sections) {
        if (section.getBoundingClientRect().top <= window.innerHeight / 2) {
          active = section.id;
        }
      }
      if (active === currentHash) return;
      currentHash = active;
      window.history.replaceState(
        window.history.state,
        "",
        active ? `#${active}` : window.location.pathname
      );
    };

    const requestSync = () => {
      if (frame === null) frame = window.requestAnimationFrame(syncHash);
    };

    window.addEventListener("scroll", requestSync, { passive: true });
    requestSync();
    return () => {
      window.removeEventListener("scroll", requestSync);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [ids]);

  return null;
}
