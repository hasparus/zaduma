import { createSignal, onCleanup, onMount } from "solid-js";

export function createFieldFocus(openedWithPointer: () => boolean) {
  const [pointerFocus, setPointerFocus] = createSignal(false);

  // Text inputs match :focus-visible even after a pointer click.
  // Override that heuristic until the next keyboard focus navigation.
  function onTab(event: KeyboardEvent) {
    if (event.key === "Tab") setPointerFocus(false);
  }

  onMount(() => {
    setPointerFocus(openedWithPointer());
    document.addEventListener("keydown", onTab, true);
  });
  onCleanup(() => document.removeEventListener("keydown", onTab, true));

  function trackPointer(event: PointerEvent) {
    if (
      event.target instanceof HTMLTextAreaElement ||
      event.target instanceof HTMLInputElement
    )
      setPointerFocus(true);
  }

  return { pointerFocus, trackPointer };
}
