/* eslint-disable solid/no-innerhtml -- Yace escapes Markdown source before adding highlight spans. */
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { markdown } from "yace/highlighters/markdown";

import { commentLimits } from "./config";
import { handleMarkdownKey } from "./editorKeys";
import styles from "./post-comments.module.css";

export interface CommentDraft {
  name: string;
  body: string;
}

interface Props {
  subject: string;
  isReply: boolean;
  pointerOpened: boolean;
  initial: CommentDraft;
  onDraft: (draft: CommentDraft) => void;
  onCancel: () => void;
  onSubmit: (draft: CommentDraft) => Promise<void>;
}

const highlight = markdown();

export function CommentForm(props: Props) {
  const [name, setName] = createSignal(props.initial.name);
  const [body, setBody] = createSignal(props.initial.body);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [pointerFocus, setPointerFocus] = createSignal(false);
  let textarea: HTMLTextAreaElement | undefined;

  // Text inputs match :focus-visible even after a pointer click.
  // Override that heuristic until the next keyboard focus navigation.
  function onTab(event: KeyboardEvent) {
    if (event.key === "Tab") setPointerFocus(false);
  }

  onMount(() => {
    setPointerFocus(props.pointerOpened);
    document.addEventListener("keydown", onTab, true);
    textarea?.focus();
  });
  onCleanup(() => document.removeEventListener("keydown", onTab, true));

  const submitLabel = () =>
    busy() ? "Submitting…" : props.isReply ? "Submit reply" : "Submit comment";

  function updateDraft() {
    setError("");
    props.onDraft({ name: name(), body: body() });
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy()) return;
    if (!name().trim() || !body().trim()) {
      setError("Enter a name and a comment.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      await props.onSubmit({ name: name(), body: body() });
    } catch (error_) {
      setError(
        error_ instanceof Error
          ? error_.message
          : "Could not submit your comment.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      class={styles["comment-composer"]}
      aria-label={props.subject}
      aria-busy={busy()}
      data-pointer-focus={pointerFocus() ? "" : undefined}
      onPointerDown={(event) => {
        if (
          event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLInputElement
        )
          setPointerFocus(true);
      }}
      onSubmit={(event) => void submit(event)}
    >
      <div class={styles["composer-surface"]}>
        <div class={styles["comments-editor"]}>
          <textarea
            id="comment-body"
            ref={textarea}
            aria-label={props.isReply ? "Reply" : "Comment"}
            aria-describedby="comment-markdown-hint"
            placeholder={props.isReply ? "Write a reply…" : "Write a comment…"}
            value={body()}
            rows={2}
            required
            maxLength={commentLimits.body}
            disabled={busy()}
            onInput={(event) => {
              setBody(event.currentTarget.value);
              updateDraft();
            }}
            onKeyDown={(event) => handleMarkdownKey(event.currentTarget, event)}
          />
          {/* Yace escapes user text before adding the syntax spans. */}
          <pre
            aria-hidden="true"
            translate="no"
            innerHTML={highlight(body()) + "<br>"}
          />
        </div>
        <div class={styles["composer-footer"]}>
          <input
            id="comment-name"
            class={styles["composer-name"]}
            aria-label="Name"
            placeholder="Your name"
            autocomplete="nickname"
            value={name()}
            required
            maxLength={commentLimits.name}
            disabled={busy()}
            onInput={(event) => {
              setName(event.currentTarget.value);
              updateDraft();
            }}
          />
          <em id="comment-markdown-hint" class={styles["composer-hint"]}>
            markdown supported
          </em>
          <div class={styles["composer-actions"]}>
            <button
              type="button"
              class={styles["composer-icon"]}
              aria-label="Cancel"
              title="Cancel"
              disabled={busy()}
              onClick={() => props.onCancel()}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="square"
                aria-hidden="true"
              >
                <path d="m6 6 12 12M6 18 18 6" />
              </svg>
            </button>
            <button
              type="submit"
              class={styles["composer-icon"]}
              aria-label={submitLabel()}
              title={submitLabel()}
              disabled={busy()}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="square"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M20 4 14 20l-3.5-6.5L4 10l16-6Zm0 0-9.5 9.5" />
              </svg>
            </button>
          </div>
        </div>
      </div>
      <Show when={error()}>
        <p class={styles["comments-status"]} role="alert">
          {error()}
        </p>
      </Show>
    </form>
  );
}
