import { createSignal, onMount } from "solid-js";

import {
  commentStatus,
  composerInput,
  composerSend,
  composerSurface,
} from "./commentClasses";
import { createFieldFocus } from "./fieldFocus";
import { SendIcon } from "./SendIcon";

export function WebmentionForm(props: {
  target: string;
  pointerOpened: boolean;
  onVerified: () => void;
}) {
  const [source, setSource] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal("");
  const { pointerFocus, trackPointer } = createFieldFocus(
    () => props.pointerOpened,
  );
  const canSubmit = () => !busy() && source().trim().length > 0;
  const submitLabel = () => (busy() ? "Checking link…" : "Submit link");
  let input: HTMLInputElement | undefined;

  onMount(() => input?.focus());

  async function send(event: SubmitEvent) {
    event.preventDefault();
    if (!canSubmit()) return;

    const url = source().trim();
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) {
      setMessage("Enter a full URL starting with https:// or http://.");
      return;
    }

    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/webmention", {
        method: "POST",
        body: new URLSearchParams({ source: url, target: props.target }),
      });
      setMessage(
        response.ok
          ? "Link checked."
          : "Could not verify the link. Check that your page is public and links to this post.",
      );
      if (response.ok) props.onVerified();
    } catch {
      setMessage("Could not check the link. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      class="mt-2 mb-[0.65rem] [--composer-text-inset:9px]"
      aria-label="Respond on your own website"
      aria-busy={busy()}
      noValidate
      onPointerDown={trackPointer}
      onSubmit={(event) => void send(event)}
    >
      <p class="mb-[0.4rem] text-(--comment-muted)" id="webmention-hint">
        Link to <a href={props.target}>this post</a> from your page, then paste
        its URL.
      </p>
      <div
        class={composerSurface}
        classList={{
          "grid grid-cols-[minmax(0,1fr)_max-content] items-stretch pe-1 py-[3px]": true,
        }}
      >
        <input
          ref={input}
          class={composerInput}
          classList={{
            "min-w-0 px-(--composer-text-inset)": true,
            "focus-visible:bg-(--comment-field-focus)": !pointerFocus(),
          }}
          aria-label="Response URL"
          aria-describedby="webmention-hint"
          placeholder="Response URL"
          type="url"
          name="source"
          maxLength={4096}
          value={source()}
          disabled={busy()}
          onInput={(event) => {
            setSource(event.currentTarget.value);
            setMessage("");
          }}
        />
        <button
          type="submit"
          class={composerSend}
          classList={{ "self-center": true }}
          aria-label={submitLabel()}
          title={submitLabel()}
          disabled={!canSubmit()}
        >
          <SendIcon />
        </button>
      </div>
      <p class={commentStatus} role="status">
        {message()}
      </p>
    </form>
  );
}
