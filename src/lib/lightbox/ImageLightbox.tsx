import {
  createSignal,
  createUniqueId,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js";

import styles from "./image-lightbox.module.css";

interface ImageSelection {
  trigger: HTMLAnchorElement;
  thumbnail: HTMLImageElement;
  width: number;
  height: number;
  caption: string;
}

const IMAGE_FRAME =
  "main.zaduma-prose a[zaduma-image][data-image-original-width]";
const OPEN_DURATION = 320;
const CLOSE_DURATION = 280;
const MOTION_EASING = "cubic-bezier(0.35, 0.6, 0.16, 1)";

export function ImageLightbox() {
  const captionId = createUniqueId();
  const [activeImage, setActiveImage] = createSignal<ImageSelection>();
  const [zoomed, setZoomed] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const [pull, setPull] = createSignal(0);
  const [phase, setPhase] = createSignal<"opening" | "closing">();
  const [animateViewer, setAnimateViewer] = createSignal(false);
  let dialog: HTMLDialogElement | undefined;
  let viewport: HTMLDivElement | undefined;
  let picture: HTMLDivElement | undefined;
  let closeButton: HTMLButtonElement | undefined;

  let unlock: (() => void) | undefined;
  let motion: Animation[] = [];
  let drag:
    | { id: number; x: number; y: number; time: number; pan: boolean }
    | undefined;
  let backdropPress = false;

  const motionDuration = () =>
    phase() === "closing" ? CLOSE_DURATION : OPEN_DURATION;
  const reducedMotion = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function lockScroll() {
    const root = document.documentElement;
    const overflow = root.style.overflow;
    const padding = root.style.paddingInlineEnd;
    const gap = window.innerWidth - root.clientWidth;
    if (gap > 0) {
      root.style.paddingInlineEnd = `${Number.parseFloat(getComputedStyle(root).paddingInlineEnd) + gap}px`;
    }
    root.style.overflow = "hidden";
    unlock = () => {
      root.style.overflow = overflow;
      root.style.paddingInlineEnd = padding;
      unlock = undefined;
    };
  }

  async function animate(element: HTMLElement, frames: Keyframe[]) {
    const animation = element.animate(frames, {
      duration: motionDuration(),
      easing: MOTION_EASING,
      fill: "both",
    });
    motion.push(animation);
    await Promise.allSettled([animation.finished]);
    animation.cancel();
    motion = motion.filter((active) => active !== animation);
  }

  function stopMotion() {
    for (const animation of motion) animation.cancel();
    motion = [];
  }

  function thumbnailTransform() {
    const image = activeImage()?.thumbnail;
    if (!image || !picture) return;
    const from = image.getBoundingClientRect();
    const to = picture.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return;
    if (from.bottom < 0 || from.top > innerHeight) return;
    return `translate(${from.x + from.width / 2 - to.x - to.width / 2}px, ${from.y + from.height / 2 - to.y - to.height / 2}px) scale(${from.width / to.width}, ${from.height / to.height})`;
  }

  async function loadOriginal(
    image: ImageSelection,
    opening: Promise<void> | undefined,
  ) {
    const request = new Image();
    request.src = image.trigger.href;
    const [decode] = await Promise.allSettled([request.decode(), opening]);
    if (activeImage() !== image || phase() === "closing") return;
    setLoaded(decode.status === "fulfilled");
    setFailed(decode.status === "rejected");
  }

  async function open(event: MouseEvent, image: ImageSelection) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !dialog
    )
      return;
    event.preventDefault();
    if (dialog.open) return;
    setAnimateViewer(event.detail > 0 && !reducedMotion());
    setPhase(animateViewer() ? "opening" : undefined);
    setZoomed(false);
    setPull(0);
    setLoaded(false);
    setFailed(false);
    lockScroll();
    setActiveImage(image);
    image.trigger.setAttribute("aria-expanded", "true");
    image.trigger.dataset.imageGhost = "faded";
    dialog.showModal();
    closeButton?.focus({ preventScroll: true });
    const transform = animateViewer() ? thumbnailTransform() : undefined;
    const opening =
      picture && transform
        ? animate(picture, [{ transform }, { transform: "none" }])
        : undefined;
    void loadOriginal(image, opening);
    if (!opening) {
      setPhase();
      return;
    }
    await opening;
    if (activeImage() === image && phase() === "opening") setPhase();
  }

  function finishClose() {
    const image = activeImage();
    if (!image) return;
    stopMotion();
    delete image.trigger.dataset.imageGhost;
    dialog?.close();
    setActiveImage();
    setZoomed(false);
    setPull(0);
    drag = undefined;
    setPhase();
    setAnimateViewer(false);
    unlock?.();
    image.trigger.setAttribute("aria-expanded", "false");
    if (image.trigger.isConnected) image.trigger.focus({ preventScroll: true });
  }

  async function close(immediate = false) {
    const image = activeImage();
    if (!image || !dialog?.open || phase() === "closing") return;
    const shouldAnimate = !immediate && animateViewer() && !reducedMotion();
    const from =
      shouldAnimate && picture ? getComputedStyle(picture).transform : "none";
    setPhase("closing");
    stopMotion();
    if (shouldAnimate && picture) {
      image.trigger.dataset.imageGhost = "restoring";
      const to = !zoomed() && !pull() ? thumbnailTransform() : undefined;
      await animate(
        picture,
        to
          ? [{ transform: from }, { transform: to }]
          : [{ opacity: 1 }, { opacity: 0 }],
      );
    }
    finishClose();
  }

  function toggleZoom() {
    if (phase() === "closing") return;
    stopMotion();
    setZoomed(!zoomed());
    requestAnimationFrame(() => {
      if (!viewport || !dialog?.open || phase() === "closing") return;
      viewport.scrollTo({
        left: zoomed() ? (viewport.scrollWidth - viewport.clientWidth) / 2 : 0,
        top: zoomed() ? (viewport.scrollHeight - viewport.clientHeight) / 2 : 0,
        behavior: "instant",
      });
      if (zoomed()) viewport.focus({ preventScroll: true });
    });
  }

  const onKeyDown: JSX.EventHandler<HTMLDialogElement, KeyboardEvent> = (
    event,
  ) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (
      (["+", "="].includes(event.key) && !zoomed()) ||
      (["-", "0"].includes(event.key) && zoomed())
    ) {
      event.preventDefault();
      toggleZoom();
    }
  };

  const onPointerDown: JSX.EventHandler<HTMLDivElement, PointerEvent> = (
    event,
  ) => {
    if (phase()) return;
    if (!event.isPrimary) {
      drag = undefined;
      setPull(0);
      return;
    }
    if (event.button !== 0 || (!zoomed() && event.pointerType !== "touch"))
      return;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      time: event.timeStamp,
      pan: zoomed(),
    };
    if (zoomed() && event.pointerType === "mouse")
      event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove: JSX.EventHandler<HTMLDivElement, PointerEvent> = (
    event,
  ) => {
    if (!drag || drag.id !== event.pointerId) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (Math.abs(x) > 5 || Math.abs(y) > 5) backdropPress = false;
    if (drag.pan) {
      if (event.pointerType !== "mouse" || !viewport) return;
      viewport.scrollBy(-x, -y);
      drag.x = event.clientX;
      drag.y = event.clientY;
    } else if (pull() > 0 || (y > 8 && y > Math.abs(x) * 1.2)) {
      event.currentTarget.setPointerCapture(event.pointerId);
      setPull(Math.max(0, y));
    }
  };

  const onPointerUp: JSX.EventHandler<HTMLDivElement, PointerEvent> = (
    event,
  ) => {
    if (!drag || drag.id !== event.pointerId) return;
    const distance = pull() > 0 ? Math.max(0, event.clientY - drag.y) : 0;
    const elapsed = Math.max(1, event.timeStamp - drag.time);
    drag = undefined;
    if (distance > 100 || (distance > 24 && distance / elapsed > 0.4))
      void close();
    else setPull(0);
  };

  onMount(() => {
    for (const trigger of document.querySelectorAll<HTMLAnchorElement>(
      IMAGE_FRAME,
    )) {
      const thumbnail = trigger.querySelector("img");
      const width = Number(trigger.dataset.imageOriginalWidth);
      const height = Number(trigger.dataset.imageOriginalHeight);
      if (!thumbnail || !width || !height) continue;

      trigger.setAttribute("aria-haspopup", "dialog");
      trigger.setAttribute("aria-expanded", "false");
      const caption =
        trigger
          .closest("figure")
          ?.querySelector("figcaption")
          ?.textContent?.trim() || thumbnail.alt;
      const image = { trigger, thumbnail, width, height, caption };
      const onClick = (event: MouseEvent) => void open(event, image);
      trigger.addEventListener("click", onClick);
      onCleanup(() => {
        trigger.removeEventListener("click", onClick);
        trigger.removeAttribute("aria-haspopup");
        trigger.removeAttribute("aria-expanded");
        delete trigger.dataset.imageGhost;
      });
    }
  });

  onCleanup(() => {
    setActiveImage();
    stopMotion();
    unlock?.();
    if (dialog?.open) dialog.close();
  });

  return (
    <dialog
      class="cursor-pointer"
      classList={{ [styles["image-lightbox"]!]: true }}
      aria-label="Image viewer"
      aria-describedby={captionId}
      data-zoomed={zoomed() || undefined}
      data-pulling={pull() > 0 || undefined}
      data-lifecycle={phase()}
      data-motion={animateViewer() || undefined}
      style={{
        "--lightbox-pull": `${pull()}px`,
        "--lightbox-duration": `${motionDuration()}ms`,
        "--lightbox-easing": MOTION_EASING,
      }}
      onCancel={(event) => {
        event.preventDefault();
        void close(true);
      }}
      onClose={() => {
        if (!dialog?.open) finishClose();
      }}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        backdropPress =
          event.button === 0 &&
          (event.target === dialog || event.target === viewport);
      }}
      onPointerUp={(event) => {
        if (
          backdropPress &&
          event.button === 0 &&
          !drag &&
          !pull() &&
          (event.target === dialog || event.target === viewport)
        )
          void close();
        backdropPress = false;
      }}
      ref={dialog}
    >
      <header class={styles["image-lightbox-toolbar"]}>
        <a
          class="cursor-pointer"
          classList={{ [styles["image-lightbox-control"]!]: true }}
          href={activeImage()?.trigger.href}
          target="_blank"
          rel="noreferrer"
          aria-label="Open original image"
          title="Open original image"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            aria-hidden="true"
          >
            <path d="M14 4h6v6M20 4l-9 9M10 4H4v16h16v-6" />
          </svg>
        </a>
        <button
          type="button"
          class="cursor-pointer"
          classList={{ [styles["image-lightbox-control"]!]: true }}
          aria-label={zoomed() ? "Fit image to screen" : "View original size"}
          aria-pressed={zoomed()}
          title={zoomed() ? "Fit to screen (0)" : "Original size (+)"}
          onClick={toggleZoom}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            aria-hidden="true"
          >
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 5 5M7 10.5h7" />
            <Show when={!zoomed()}>
              <path d="M10.5 7v7" />
            </Show>
          </svg>
        </button>
        <button
          type="button"
          class="cursor-pointer"
          classList={{ [styles["image-lightbox-control"]!]: true }}
          aria-label="Close image viewer"
          title="Close (Esc)"
          onClick={() => void close()}
          ref={closeButton}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            aria-hidden="true"
          >
            <path d="m6 6 12 12M6 18 18 6" />
          </svg>
        </button>
      </header>
      <div
        class={styles["image-lightbox-viewport"]}
        role="region"
        aria-label={
          zoomed()
            ? "Full-size image. Scroll or use the arrow keys to move around."
            : "Image"
        }
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll region must be focusable for native arrow-key panning
        tabIndex={zoomed() ? 0 : -1}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag = undefined;
          setPull(0);
        }}
        ref={viewport}
      >
        <Show when={activeImage()} keyed>
          {(image) => (
            <div
              class={styles["image-lightbox-picture"]}
              style={{
                "--lightbox-ratio": image.width / image.height,
                "--lightbox-width": `${image.width}px`,
              }}
              ref={picture}
            >
              <img
                src={
                  loaded()
                    ? image.trigger.href
                    : image.thumbnail.currentSrc || image.thumbnail.src
                }
                width={image.width}
                height={image.height}
                alt={image.thumbnail.alt}
                draggable={false}
              />
            </div>
          )}
        </Show>
      </div>
      <footer class={styles["image-lightbox-caption"]} id={captionId}>
        <p>{activeImage()?.caption}</p>
        <Show when={failed()}>
          <p role="status">Couldn't load the original. This is the preview.</p>
        </Show>
      </footer>
    </dialog>
  );
}
