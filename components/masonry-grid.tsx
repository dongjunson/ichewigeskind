"use client";

// Adapted from the React Bits <Masonry /> component (reactbits.dev), rewritten
// for TypeScript, real image aspect ratios, and scroll-triggered reveals.

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

gsap.registerPlugin(ScrollTrigger);

export interface MasonryItem {
  id: string;
  /** width / height. Falls back to a square when unknown. */
  aspectRatio?: number;
}

interface MasonryGridProps<T extends MasonryItem> {
  items: T[];
  renderItem: (item: T, index: number, rect: TileRect | null) => ReactNode;
  /** Space between tiles in px. */
  gutter?: number;
  /** Media queries and matching column counts, checked in order. */
  columnQueries?: readonly string[];
  columnValues?: readonly number[];
  defaultColumns?: number;
  ease?: string;
  duration?: number;
  stagger?: number;
  /** Vertical offset tiles travel while fading in. */
  revealOffset?: number;
  className?: string;
}

export interface TileRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DEFAULT_COLUMN_QUERIES = [
  "(min-width:1440px)",
  "(min-width:1024px)",
  "(min-width:768px)",
  "(min-width:640px)",
];
const DEFAULT_COLUMN_VALUES = [8, 7, 6, 4];
const MAX_STAGGER_STEPS = 12;
// Slow, film-like surfacing: a long fade with a soft ease and a gentle blur.
const REVEAL_DURATION = 1.8;
const REVEAL_EASE = "power2.out";
const REVEAL_BLUR = "blur(8px)";

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function useMedia(queries: readonly string[], values: readonly number[], defaultValue: number) {
  // Server and first client render agree on the default; the real value is
  // only consumed inside effects, so it never reaches the hydrated markup.
  const [value, setValue] = useState(defaultValue);

  useEffect(() => {
    const lists = queries.map((query) => window.matchMedia(query));
    const update = () => {
      const index = lists.findIndex((list) => list.matches);
      setValue(values[index] ?? defaultValue);
    };
    update();
    for (const list of lists) list.addEventListener("change", update);
    return () => {
      for (const list of lists) list.removeEventListener("change", update);
    };
  }, [queries, values, defaultValue]);

  return value;
}

function useMeasuredWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    setWidth(Math.round(node.getBoundingClientRect().width));
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}

export function MasonryGrid<T extends MasonryItem>({
  items,
  renderItem,
  gutter = 6,
  columnQueries = DEFAULT_COLUMN_QUERIES,
  columnValues = DEFAULT_COLUMN_VALUES,
  defaultColumns = 3,
  ease = "power3.out",
  duration = 0.8,
  stagger = 0.12,
  revealOffset = 36,
  className = "",
}: MasonryGridProps<T>) {
  const columns = useMedia(columnQueries, columnValues, defaultColumns);
  const [containerRef, width] = useMeasuredWidth<HTMLDivElement>();
  const tileRefs = useRef(new Map<string, HTMLDivElement>());
  const targets = useRef(new Map<string, TileRect>());
  const positioned = useRef(new Set<string>());
  const revealed = useRef(new Set<string>());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const staggerRef = useRef(stagger);
  staggerRef.current = stagger;

  const layout = useMemo(() => {
    if (!width) return null;

    const columnWidth = Math.floor((width - gutter * (columns - 1)) / columns);
    const slack = width - (columnWidth * columns + gutter * (columns - 1));
    const offsetX = Math.floor(slack / 2);
    const columnHeights = new Array<number>(columns).fill(0);

    const rects = new Map<string, TileRect>();
    for (const item of items) {
      const column = columnHeights.indexOf(Math.min(...columnHeights));
      const ratio = item.aspectRatio && item.aspectRatio > 0 ? item.aspectRatio : 1;
      const h = Math.round(columnWidth / ratio);
      rects.set(item.id, {
        x: offsetX + column * (columnWidth + gutter),
        y: columnHeights[column],
        w: columnWidth,
        h,
      });
      columnHeights[column] += h + gutter;
    }

    const height = Math.max(0, Math.max(...columnHeights) - gutter);
    return { rects, height };
  }, [columns, gutter, items, width]);

  useEffect(() => {
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, []);

  // Position tiles: newcomers are parked hidden below their slot and revealed
  // once they scroll into view; settled tiles tween to their new slot.
  useLayoutEffect(() => {
    if (!layout) return;
    const reduceMotion = prefersReducedMotion();

    const revealTile = (id: string, delay: number) => {
      const element = tileRefs.current.get(id);
      const target = targets.current.get(id);
      if (!element || !target) return;
      revealed.current.add(id);
      gsap.to(element, {
        x: target.x,
        y: target.y,
        width: target.w,
        height: target.h,
        opacity: 1,
        filter: "blur(0px)",
        duration: REVEAL_DURATION,
        ease: REVEAL_EASE,
        delay,
        overwrite: "auto",
        onComplete: () => {
          gsap.set(element, { clearProps: "filter" });
        },
      });
    };

    const getObserver = () => {
      if (observerRef.current) return observerRef.current;
      observerRef.current = new IntersectionObserver(
        (entries) => {
          let step = 0;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const element = entry.target as HTMLDivElement;
            const id = element.dataset.masonryId;
            observerRef.current?.unobserve(element);
            if (!id || revealed.current.has(id)) continue;
            revealTile(id, Math.min(step, MAX_STAGGER_STEPS) * staggerRef.current);
            step += 1;
          }
        },
        { rootMargin: "0px 0px 12% 0px", threshold: 0.01 }
      );
      return observerRef.current;
    };

    for (const [id, rect] of layout.rects) {
      const element = tileRefs.current.get(id);
      if (!element) continue;
      targets.current.set(id, rect);
      const target = { x: rect.x, y: rect.y, width: rect.w, height: rect.h };

      if (revealed.current.has(id)) {
        gsap.to(element, {
          ...target,
          duration: reduceMotion ? 0 : duration,
          ease,
          overwrite: "auto",
        });
        continue;
      }

      if (reduceMotion) {
        revealed.current.add(id);
        positioned.current.add(id);
        gsap.set(element, { ...target, opacity: 1 });
        continue;
      }

      gsap.set(element, {
        ...target,
        y: rect.y + revealOffset,
        opacity: 0,
        filter: REVEAL_BLUR,
      });
      if (!positioned.current.has(id)) {
        positioned.current.add(id);
        getObserver().observe(element);
      }
    }

    // Drop bookkeeping for tiles that were removed.
    for (const id of Array.from(targets.current.keys())) {
      if (!layout.rects.has(id)) {
        targets.current.delete(id);
        positioned.current.delete(id);
        revealed.current.delete(id);
      }
    }
  }, [layout, duration, ease, revealOffset]);

  // The container height drives page length, so scroll-based triggers further
  // down (e.g. the footer) need fresh measurements after each relayout.
  useEffect(() => {
    if (!layout) return;
    const frame = window.requestAnimationFrame(() => ScrollTrigger.refresh());
    return () => window.cancelAnimationFrame(frame);
  }, [layout]);

  return (
    <div
      ref={containerRef}
      className={`masonry-grid ${className}`.trim()}
      style={layout ? { height: layout.height } : undefined}
    >
      {items.map((item, index) => (
        <div
          key={item.id}
          data-masonry-id={item.id}
          className="masonry-tile"
          ref={(node) => {
            if (node) tileRefs.current.set(item.id, node);
            else tileRefs.current.delete(item.id);
          }}
        >
          {renderItem(item, index, layout?.rects.get(item.id) ?? null)}
        </div>
      ))}
    </div>
  );
}
