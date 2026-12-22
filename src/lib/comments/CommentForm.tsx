/* eslint-disable solid/no-innerhtml -- Yace escapes Markdown source before adding highlight spans. */
import { createSignal, onMount, Show } from "solid-js";
import { markdown } from "yace/highlighters/markdown";

import { commentLimits } from "./config";
import { handleMarkdownKey } from "./editorKeys";
import { createFieldFocus } from "./fieldFocus";
import { SendIcon } from "./SendIcon";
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
  onSubmit: (draft: CommentDraft) => Promise<void>;
}

const highlight = markdown();

export function CommentForm(props: Props) {
  const [name, setName] = createSignal(props.initial.name);
  const [body, setBody] = createSignal(props.initial.body);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const { pointerFocus, trackPointer } = createFieldFocus(
    () => props.pointerOpened,
  );
  const canSubmit = () => !busy() && body().trim().length > 0;
  let textarea: HTMLTextAreaElement | undefined;

  onMount(() => textarea?.focus());

  const submitLabel = () =>
    busy() ? "Submitting…" : props.isReply ? "Submit reply" : "Submit comment";

  function updateDraft() {
    setError("");
    props.onDraft({ name: name(), body: body() });
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!canSubmit()) return;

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
      onPointerDown={trackPointer}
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
            placeholder="Name (optional)"
            autocomplete="nickname"
            value={name()}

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
          <button
            type="submit"
            class={styles["composer-icon"]}
            aria-label={submitLabel()}
            title={submitLabel()}
            disabled={!canSubmit()}
          >
            <SendIcon />
          </button>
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
