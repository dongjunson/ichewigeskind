"use client";

import gsap from "gsap";
import { Check, ChevronLeft, ChevronRight, Copy, X } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { MasonryGrid } from "@/components/masonry-grid";

interface GalleryItem {
  id: string;
  src: string;
  thumbnailSrc?: string;
  alt: string;
  title: string;
  createdTime?: string;
  aspectRatio?: number;
}

interface GalleryResponse {
  images?: GalleryItem[];
  nextPageToken?: string | null;
  error?: string;
}

const GRID_COLS = "grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6";
const MASONRY_GUTTER = 6;
const LOADING_PLACEHOLDERS = Array.from(
  { length: 12 },
  (_, index) => `loading-placeholder-${index}`
);
const LOADING_DOTS = [0, 1, 2];
// Drive thumbnails accept `=s{N}` for the longest side. Request the smallest
// size that still covers the tile at the device pixel ratio.
const THUMB_SIZES = [200, 320, 480, 640];
const MAX_THUMB_SIZE = 640;
const EAGER_THUMB_SIZE = 480;

function pickThumbSize(longestSidePx: number) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const needed = longestSidePx * dpr;
  return THUMB_SIZES.find((size) => size >= needed) ?? MAX_THUMB_SIZE;
}

function withThumbSize(src: string, size: number) {
  return src.replace(/=s\d+$/, `=s${size}`);
}

function mergeGalleryItems(prev: GalleryItem[], incoming: GalleryItem[]) {
  if (incoming.length === 0) return prev;
  const existingIds = new Set(prev.map((item) => item.id));
  const filtered = incoming.filter((item) => !existingIds.has(item.id));
  return filtered.length > 0 ? [...prev, ...filtered] : prev;
}

// Drive omits dimensions for some files; once the thumbnail loads we know the
// real ratio and can let the masonry reflow. Small drifts are ignored.
function shouldUpdateAspectRatio(current: number | undefined, measured: number) {
  if (!Number.isFinite(measured) || measured <= 0) return false;
  if (!current) return true;
  return Math.abs(current - measured) / current > 0.02;
}

function getInitialViewerIndex(items: GalleryItem[], selectedImageId?: string | null) {
  if (!selectedImageId) return null;
  const index = items.findIndex((item) => item.id === selectedImageId);
  return index === -1 ? null : index;
}

function formatDriveDate(createdTime?: string) {
  return createdTime?.slice(0, 10) ?? null;
}

function getPhotoPath(id: string) {
  return `/photos/${encodeURIComponent(id)}`;
}

function getPhotoIdFromPath(pathname: string) {
  if (!pathname.startsWith("/photos/")) return null;
  const [, , id] = pathname.split("/");
  return id ? decodeURIComponent(id) : null;
}

function LoadingDots({ variant = "dark" }: { variant?: "dark" | "light" }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dotClassName =
    variant === "light" ? "bg-white/55 shadow-[0_0_10px_rgba(255,255,255,0.18)]" : "bg-primary/45";

  useEffect(() => {
    if (!containerRef.current) return;

    const ctx = gsap.context(() => {
      gsap
        .timeline({ repeat: -1 })
        .to(".loading-dot", {
          y: -3,
          opacity: 1,
          duration: 0.45,
          ease: "sine.inOut",
          stagger: 0.12,
        })
        .to(
          ".loading-dot",
          {
            y: 0,
            opacity: 0.45,
            duration: 0.45,
            ease: "sine.inOut",
            stagger: 0.12,
          },
          0.45
        );
    }, containerRef);

    return () => ctx.revert();
  }, []);

  return (
    <div ref={containerRef} className="relative z-10 flex items-center justify-center gap-1.5">
      {LOADING_DOTS.map((dot) => (
        <span
          key={dot}
          className={`loading-dot h-1.5 w-1.5 rounded-full opacity-45 ${dotClassName}`}
        />
      ))}
    </div>
  );
}

function GalleryCard({
  item,
  onClick,
  onMeasure,
  tileSize,
  eager = false,
}: {
  item: GalleryItem;
  onClick: () => void;
  onMeasure?: (aspectRatio: number) => void;
  /** Longest side of the tile in CSS px, once the masonry has measured it. */
  tileSize?: number;
  /** Render the image in the server HTML instead of waiting for the viewport gate. */
  eager?: boolean;
}) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [useFallback, setUseFallback] = useState(!item.thumbnailSrc);
  // 0 means "not measured yet"; eager tiles start at a mid size so the SSR
  // markup already carries a src, and every tile only ever upgrades.
  const [thumbSize, setThumbSize] = useState(eager ? EAGER_THUMB_SIZE : 0);
  const [nearViewport, setNearViewport] = useState(eager);
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const createdDate = formatDriveDate(item.createdTime);
  const fallbackSrc = item.src ?? "/placeholder.svg";
  const imageSrc =
    useFallback || !item.thumbnailSrc
      ? fallbackSrc
      : withThumbSize(item.thumbnailSrc, thumbSize || EAGER_THUMB_SIZE);
  // Tiles overlap at the top-left before the masonry positions them, which
  // would make the browser eagerly fetch every lazy image. Only start loading
  // once the positioned tile is actually approaching the viewport.
  const shouldLoad = nearViewport && (eager || thumbSize > 0);

  useEffect(() => {
    const card = cardRef.current;
    if (!card || nearViewport) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setNearViewport(true);
      },
      { rootMargin: "900px 0px", threshold: 0 }
    );

    observer.observe(card);
    return () => observer.disconnect();
  }, [nearViewport]);

  useEffect(() => {
    if (!tileSize) return;
    const wanted = pickThumbSize(tileSize);
    setThumbSize((current) => (wanted > current ? wanted : current));
  }, [tileSize]);

  const markImageLoaded = () => setImageLoaded(true);
  const reportMeasure = (node: HTMLImageElement) => {
    if (node.naturalWidth > 0 && node.naturalHeight > 0) {
      onMeasure?.(node.naturalWidth / node.naturalHeight);
    }
  };

  const syncImageElement = (node: HTMLImageElement | null) => {
    if (!node?.complete) return;
    if (node.naturalWidth > 0) {
      markImageLoaded();
      reportMeasure(node);
    } else if (imageSrc !== fallbackSrc) {
      setUseFallback(true);
    } else {
      markImageLoaded();
    }
  };

  const handleImageError = () => {
    if (imageSrc !== fallbackSrc) {
      setImageLoaded(false);
      setUseFallback(true);
      return;
    }
    markImageLoaded();
  };

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onClick}
      className="gallery-card block h-full w-full text-left"
    >
      <div className="relative h-full w-full overflow-hidden bg-secondary">
        <div
          className={`absolute inset-0 z-20 flex items-center justify-center bg-secondary transition-opacity duration-300 ${
            imageLoaded ? "opacity-0 pointer-events-none" : "opacity-100"
          }`}
        >
          <LoadingDots />
        </div>
        {shouldLoad && (
          <Image
            ref={syncImageElement}
            src={imageSrc}
            alt={item.alt}
            fill
            unoptimized
            // Always lazy: React 19 auto-preloads eager images and Next emits
            // those as `Link` headers, which cannot carry a referrer policy.
            // Drive answers hotlinks that include a Referer with 429.
            loading="lazy"
            referrerPolicy="no-referrer"
            className={`gallery-card__image object-cover transition-opacity duration-500 ease-out ${
              imageLoaded ? "opacity-100 z-10" : "opacity-0 z-0"
            }`}
            sizes="(max-width: 640px) 33vw, (max-width: 768px) 25vw, (max-width: 1024px) 16vw, 12vw"
            onLoad={(event) => {
              markImageLoaded();
              reportMeasure(event.currentTarget);
            }}
            onError={handleImageError}
          />
        )}
        {createdDate && (
          <span className="gallery-card__date pointer-events-none absolute right-2 bottom-2 z-30 inline-flex h-5 min-w-[4.5rem] items-center justify-center rounded-sm border border-white/25 bg-black/75 px-1.5 font-date text-[10px] font-medium leading-none text-white shadow-sm backdrop-blur-sm">
            {createdDate}
          </span>
        )}
      </div>
    </button>
  );
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const DOUBLE_TAP_ZOOM = 2.5;
const WHEEL_ZOOM_SENSITIVITY = 0.002;
const SWIPE_THRESHOLD = 48;

interface ZoomState {
  scale: number;
  x: number;
  y: number;
}

const ZOOM_RESET: ZoomState = { scale: 1, x: 0, y: 0 };

function clampNumber(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function ImageViewer({
  items,
  currentIndex,
  onClose,
  onPrev,
  onNext,
}: {
  items: GalleryItem[];
  currentIndex: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const [loadedImageId, setLoadedImageId] = useState<string | null>(null);
  const [failedImageId, setFailedImageId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState<ZoomState>(ZOOM_RESET);
  const [animateZoom, setAnimateZoom] = useState(true);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const zoomRef = useRef<ZoomState>(ZOOM_RESET);
  zoomRef.current = zoom;
  // Displayed image size at scale 1, used to keep the photo from being panned
  // out of view.
  const imageBoxRef = useRef({ width: 0, height: 0 });
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<{
    pointerType: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    pinchStartDistance: number | null;
    pinchStartScale: number;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const item = items[currentIndex];
  const itemId = item?.id;

  const clampPan = useCallback((next: ZoomState): ZoomState => {
    const overlay = overlayRef.current;
    const viewportWidth = overlay?.clientWidth ?? window.innerWidth;
    const viewportHeight = overlay?.clientHeight ?? window.innerHeight;
    const { width, height } = imageBoxRef.current;
    const maxX = Math.max(0, (width * next.scale - viewportWidth) / 2);
    const maxY = Math.max(0, (height * next.scale - viewportHeight) / 2);
    return {
      scale: next.scale,
      x: clampNumber(next.x, -maxX, maxX),
      y: clampNumber(next.y, -maxY, maxY),
    };
  }, []);

  // Zoom so that the point under the cursor stays put.
  const zoomAt = useCallback(
    (nextScale: number, clientX: number, clientY: number, animate: boolean) => {
      const overlay = overlayRef.current;
      if (!overlay) return;
      const current = zoomRef.current;
      const scale = clampNumber(nextScale, MIN_ZOOM, MAX_ZOOM);
      const rect = overlay.getBoundingClientRect();
      const px = clientX - (rect.left + rect.width / 2);
      const py = clientY - (rect.top + rect.height / 2);
      const ratio = scale / current.scale;
      const next = clampPan({
        scale,
        x: px - (px - current.x) * ratio,
        y: py - (py - current.y) * ratio,
      });
      zoomRef.current = next;
      setAnimateZoom(animate);
      setZoom(next);
    },
    [clampPan]
  );

  const resetZoom = useCallback((animate = true) => {
    zoomRef.current = ZOOM_RESET;
    setAnimateZoom(animate);
    setZoom(ZOOM_RESET);
  }, []);

  useEffect(() => {
    if (!item) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft") onPrev();
      if (e.key === "ArrowRight") onNext();
      if (e.key === "+" || e.key === "=") {
        zoomAt(zoomRef.current.scale * 1.25, window.innerWidth / 2, window.innerHeight / 2, true);
      }
      if (e.key === "-") {
        zoomAt(zoomRef.current.scale / 1.25, window.innerWidth / 2, window.innerHeight / 2, true);
      }
      if (e.key === "0") resetZoom();
    };
    window.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [item, onClose, onPrev, onNext, zoomAt, resetZoom]);

  // Wheel and trackpad pinch zoom. Registered manually so it can be
  // non-passive and stop the browser from zooming the page itself.
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const factor = Math.exp(-delta * WHEEL_ZOOM_SENSITIVITY * (e.ctrlKey ? 2 : 1));
      zoomAt(zoomRef.current.scale * factor, e.clientX, e.clientY, false);
    };
    overlay.addEventListener("wheel", handleWheel, { passive: false });
    return () => overlay.removeEventListener("wheel", handleWheel);
  }, [zoomAt]);

  // Every photo starts at its natural fit.
  useEffect(() => {
    if (!itemId) return;
    zoomRef.current = ZOOM_RESET;
    setZoom(ZOOM_RESET);
    setAnimateZoom(false);
    imageBoxRef.current = { width: 0, height: 0 };
  }, [itemId]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  if (!item) return null;
  const imageError = failedImageId === item.id;
  const imageLoading = loadedImageId !== item.id && !imageError;
  const hasMultipleItems = items.length > 1;
  const isZoomed = zoom.scale > 1.001;

  const measureImage = (node: HTMLImageElement) => {
    imageBoxRef.current = { width: node.offsetWidth, height: node.offsetHeight };
  };

  const markImageLoaded = () => {
    if (imageRef.current) measureImage(imageRef.current);
    setFailedImageId(null);
    setLoadedImageId(item.id);
  };

  const markImageFailed = () => {
    setFailedImageId(item.id);
  };

  const syncImageElement = (node: HTMLImageElement | null) => {
    imageRef.current = node;
    if (!node?.complete) return;

    if (node.naturalWidth > 0) {
      markImageLoaded();
    } else {
      markImageFailed();
    }
  };

  const copyUrl = async () => {
    const url = `${window.location.origin}${getPhotoPath(item.id)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const textArea = document.createElement("textarea");
      textArea.value = url;
      textArea.style.position = "fixed";
      textArea.style.left = "-9999px";
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
    }
    setCopied(true);
  };

  const isControl = (target: EventTarget | null) =>
    target instanceof Element && target.closest("button") !== null;

  const pinchDistance = () => {
    const [a, b] = Array.from(pointersRef.current.values());
    if (!a || !b) return null;
    return Math.hypot(b.x - a.x, b.y - a.y);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isControl(e.target)) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      gestureRef.current = {
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
        pinchStartDistance: null,
        pinchStartScale: zoomRef.current.scale,
      };
    } else if (pointersRef.current.size === 2 && gestureRef.current) {
      gestureRef.current.pinchStartDistance = pinchDistance();
      gestureRef.current.pinchStartScale = zoomRef.current.scale;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || !pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size >= 2 && gesture.pinchStartDistance) {
      const distance = pinchDistance();
      if (!distance) return;
      const [a, b] = Array.from(pointersRef.current.values());
      const scale = gesture.pinchStartScale * (distance / gesture.pinchStartDistance);
      zoomAt(scale, (a.x + b.x) / 2, (a.y + b.y) / 2, false);
      gesture.moved = true;
      return;
    }

    const dx = e.clientX - gesture.lastX;
    const dy = e.clientY - gesture.lastY;
    gesture.lastX = e.clientX;
    gesture.lastY = e.clientY;
    if (Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY) > 4) {
      gesture.moved = true;
    }
    if (zoomRef.current.scale <= 1) return;

    const next = clampPan({
      scale: zoomRef.current.scale,
      x: zoomRef.current.x + dx,
      y: zoomRef.current.y + dy,
    });
    zoomRef.current = next;
    setAnimateZoom(false);
    setZoom(next);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    if (!gesture) return;

    if (pointersRef.current.size > 0) {
      // One finger lifted after a pinch: keep panning with the remaining one.
      const remaining = Array.from(pointersRef.current.values())[0];
      gesture.lastX = remaining.x;
      gesture.lastY = remaining.y;
      gesture.pinchStartDistance = null;
      return;
    }

    if (gesture.moved) suppressClickRef.current = true;
    const wasPinch = gesture.pinchStartScale !== zoomRef.current.scale && gesture.moved;
    const canSwipe =
      gesture.pointerType === "touch" &&
      hasMultipleItems &&
      zoomRef.current.scale <= 1 &&
      !wasPinch;
    if (canSwipe) {
      const deltaX = e.clientX - gesture.startX;
      const deltaY = e.clientY - gesture.startY;
      const isHorizontalSwipe =
        Math.abs(deltaX) > SWIPE_THRESHOLD && Math.abs(deltaX) > Math.abs(deltaY) * 1.4;
      if (isHorizontalSwipe) {
        if (deltaX > 0) onPrev();
        else onNext();
      }
    }
    gestureRef.current = null;
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isControl(e.target)) return;
    if (zoomRef.current.scale > 1) {
      resetZoom();
    } else {
      zoomAt(DOUBLE_TAP_ZOOM, e.clientX, e.clientY, true);
    }
  };

  const imageTransition = animateZoom
    ? "transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms ease-out"
    : "opacity 500ms ease-out";
  const imageCursor = isZoomed ? (gestureRef.current?.moved ? "grabbing" : "grab") : "zoom-in";

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex touch-none select-none items-center justify-center overflow-hidden bg-black/95"
      onClick={(e) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        if (e.target === e.currentTarget) onClose();
      }}
      onDoubleClick={handleDoubleClick}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      role="dialog"
      aria-modal="true"
      aria-label="Image viewer"
      tabIndex={-1}
    >
      <div className="absolute right-4 top-4 z-[60] flex items-center gap-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            copyUrl();
          }}
          className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 shadow-lg backdrop-blur-md transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          aria-label={copied ? "Copied URL" : "Copy URL"}
        >
          {copied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 shadow-lg backdrop-blur-md transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          aria-label="Close"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      {hasMultipleItems && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPrev();
            }}
            className="absolute left-3 top-1/2 z-[60] inline-flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/85 shadow-lg backdrop-blur-md transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:left-4 sm:h-14 sm:w-14"
            aria-label="Previous"
          >
            <ChevronLeft className="h-7 w-7 sm:h-8 sm:w-8" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onNext();
            }}
            className="absolute right-3 top-1/2 z-[60] inline-flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/85 shadow-lg backdrop-blur-md transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 sm:right-4 sm:h-14 sm:w-14"
            aria-label="Next"
          >
            <ChevronRight className="h-7 w-7 sm:h-8 sm:w-8" />
          </button>
        </>
      )}

      {isZoomed && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            resetZoom();
          }}
          className="absolute bottom-5 left-1/2 z-[60] -translate-x-1/2 rounded-full border border-white/15 bg-black/45 px-3 py-1.5 font-date text-[11px] tracking-[0.08em] text-white/80 shadow-lg backdrop-blur-md transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          aria-label="Reset zoom"
        >
          {Math.round(zoom.scale * 100)}%
        </button>
      )}

      <div className="pointer-events-none relative z-[50] flex max-h-[90vh] max-w-[90vw] items-center justify-center min-h-[200px]">
        {imageLoading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <LoadingDots variant="light" />
          </div>
        )}
        {imageError && (
          <div className="max-w-[70vw] rounded-md border border-white/15 bg-black/45 px-4 py-3 text-center text-sm text-white/75 shadow-lg backdrop-blur-md">
            Image could not be loaded.
          </div>
        )}
        {/* biome-ignore lint/performance/noImgElement: Drive proxy images need natural lightbox sizing. */}
        <img
          ref={syncImageElement}
          key={item.id}
          src={`/api/gallery/image?id=${encodeURIComponent(item.id)}`}
          alt={item.alt}
          draggable={false}
          className={`pointer-events-auto max-h-[90vh] max-w-full w-auto object-contain ${
            imageLoading || imageError ? "opacity-0" : "opacity-100"
          }`}
          style={{
            transform: `translate3d(${zoom.x}px, ${zoom.y}px, 0) scale(${zoom.scale})`,
            transition: imageTransition,
            cursor: imageCursor,
            willChange: isZoomed ? "transform" : undefined,
          }}
          onLoad={markImageLoaded}
          onError={markImageFailed}
        />
      </div>
    </div>
  );
}

export function Gallery({
  initialItems = [],
  initialNextPageToken = null,
  initialSelectedImage = null,
}: {
  initialItems?: GalleryItem[];
  initialNextPageToken?: string | null;
  initialSelectedImage?: GalleryItem | null;
}) {
  const selectedImageId = initialSelectedImage?.id ?? null;
  const seededItems = initialSelectedImage
    ? mergeGalleryItems(initialItems, [initialSelectedImage])
    : initialItems;
  const [items, setItems] = useState<GalleryItem[]>(seededItems);
  const [loading, setLoading] = useState(initialItems.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(
    getInitialViewerIndex(seededItems, selectedImageId)
  );
  const [nextPageToken, setNextPageToken] = useState<string | null>(initialNextPageToken);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  useEffect(() => {
    if (initialItems.length > 0) return;
    fetch("/api/gallery")
      .then((res) => {
        if (!res.ok) {
          return res.json().then((d: GalleryResponse) => {
            throw new Error(d.error ?? "Failed to load");
          });
        }
        return res.json() as Promise<GalleryResponse>;
      })
      .then((data) => {
        setItems(data.images ?? []);
        setNextPageToken(data.nextPageToken ?? null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [initialItems.length]);

  useEffect(() => {
    if (!initialSelectedImage) return;
    setItems((prev) => mergeGalleryItems(prev, [initialSelectedImage]));
  }, [initialSelectedImage]);

  useEffect(() => {
    if (!selectedImageId) return;
    if (getPhotoIdFromPath(window.location.pathname) !== selectedImageId) return;
    const index = items.findIndex((item) => item.id === selectedImageId);
    if (index !== -1) setViewerIndex(index);
  }, [items, selectedImageId]);

  useEffect(() => {
    const syncViewerWithLocation = () => {
      const photoId = getPhotoIdFromPath(window.location.pathname);
      if (!photoId) {
        setViewerIndex(null);
        return;
      }

      const index = items.findIndex((item) => item.id === photoId);
      if (index !== -1) {
        setViewerIndex(index);
      }
    };

    window.addEventListener("popstate", syncViewerWithLocation);
    return () => window.removeEventListener("popstate", syncViewerWithLocation);
  }, [items]);

  useEffect(() => {
    const handleOpenRequest = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      const index = items.findIndex((item) => item.id === id);
      if (index === -1) return;
      setViewerIndex(index);
      window.history.pushState({ photoId: id }, "", getPhotoPath(id));
    };

    window.addEventListener("gallery:open", handleOpenRequest);
    return () => window.removeEventListener("gallery:open", handleOpenRequest);
  }, [items]);

  const loadMore = async () => {
    if (!nextPageToken || loadingMore) return;

    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const params = new URLSearchParams({ pageToken: nextPageToken });
      const res = await fetch(`/api/gallery?${params.toString()}`);
      const data = (await res.json()) as GalleryResponse;

      if (!res.ok) {
        throw new Error(data.error ?? "Failed to load more");
      }

      setItems((prev) => mergeGalleryItems(prev, data.images ?? []));
      setNextPageToken(data.nextPageToken ?? null);
    } catch (e) {
      setLoadMoreError(e instanceof Error ? e.message : "Failed to load more");
    } finally {
      setLoadingMore(false);
    }
  };

  const updateAspectRatio = (id: string, measured: number) => {
    setItems((prev) => {
      const index = prev.findIndex((item) => item.id === id);
      if (index === -1 || !shouldUpdateAspectRatio(prev[index].aspectRatio, measured)) return prev;
      const next = prev.slice();
      next[index] = { ...prev[index], aspectRatio: Math.round(measured * 1000) / 1000 };
      return next;
    });
  };

  const openViewer = (index: number) => {
    const item = items[index];
    if (!item) return;
    setViewerIndex(index);
    window.history.pushState({ photoId: item.id }, "", getPhotoPath(item.id));
  };
  const closeViewer = () => {
    setViewerIndex(null);
    if (window.location.pathname.startsWith("/photos/")) {
      window.history.replaceState(null, "", "/#frames");
    }
  };
  // Next.js patches history.replaceState to update its router, so it must not
  // run inside a setState updater (React forbids updating another component
  // mid-render). Compute the target index first, then update state and URL.
  const stepViewer = (direction: 1 | -1) => {
    if (viewerIndex === null || items.length === 0) return;
    const nextIndex = (viewerIndex + direction + items.length) % items.length;
    setViewerIndex(nextIndex);
    const item = items[nextIndex];
    if (item) {
      window.history.replaceState({ photoId: item.id }, "", getPhotoPath(item.id));
    }
  };
  const goPrev = () => stepViewer(-1);
  const goNext = () => stepViewer(1);

  return (
    <section id="frames" className="w-full pb-16 sm:pb-24">
      <div className="flex items-end justify-between px-6 pb-8 pt-16 md:px-16 md:pb-10 md:pt-24 lg:px-24">
        <div>
          <p className="font-sans text-[11px] uppercase tracking-[0.28em] text-muted-foreground">
            Archive
          </p>
          <h2 className="mt-2 font-serif text-3xl text-primary md:text-4xl">All frames</h2>
        </div>
        {!loading && !error && (
          <p className="font-date text-xs text-muted-foreground">
            {items.length}
            {nextPageToken ? "+" : ""} frames
          </p>
        )}
      </div>
      {loading && (
        <div className={`grid ${GRID_COLS} gap-0`}>
          {LOADING_PLACEHOLDERS.map((placeholder) => (
            <div
              key={placeholder}
              className="relative aspect-square overflow-hidden bg-secondary flex items-center justify-center"
            >
              <LoadingDots />
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="p-8 text-center">
          <p className="text-muted-foreground font-sans text-sm">{error}</p>
        </div>
      )}

      {!loading && !error && (
        <>
          <MasonryGrid
            className="gallery-grid"
            items={items}
            gutter={MASONRY_GUTTER}
            renderItem={(item, index, rect) => (
              <GalleryCard
                item={item}
                tileSize={rect ? Math.max(rect.w, rect.h) : undefined}
                onClick={() => openViewer(index)}
                onMeasure={(ratio) => updateAspectRatio(item.id, ratio)}
                eager={index < 6}
              />
            )}
          />
          {nextPageToken && (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="more-button-soft text-[12px] font-serif italic tracking-[0.03em] text-primary/80 underline underline-offset-4 decoration-primary/30 transition-colors hover:text-primary hover:decoration-primary/60 focus-visible:outline-none focus-visible:text-primary disabled:opacity-40"
              >
                {loadingMore ? "loading..." : "more"}
              </button>
            </div>
          )}
          {loadMoreError && (
            <div className="mt-2 text-center">
              <p className="text-xs text-muted-foreground">{loadMoreError}</p>
            </div>
          )}
        </>
      )}

      {viewerIndex !== null && (
        <ImageViewer
          items={items}
          currentIndex={viewerIndex}
          onClose={closeViewer}
          onPrev={goPrev}
          onNext={goNext}
        />
      )}
    </section>
  );
}
