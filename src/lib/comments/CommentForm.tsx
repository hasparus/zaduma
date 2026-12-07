/* eslint-disable solid/no-innerhtml -- Yace escapes Markdown source before adding highlight spans. */
import { createSignal, onMount, Show } from "solid-js";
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
  initial: CommentDraft;
  onDraft: (draft: CommentDraft) => void;
  onCancel: () => void;
  onSubmit: (draft: CommentDraft, id: string) => Promise<void>;
}

const highlight = markdown();

export function CommentForm(props: Props) {
  const [name, setName] = createSignal(props.initial.name);
  const [body, setBody] = createSignal(props.initial.body);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  let submissionId: string | undefined;
  let nameInput: HTMLInputElement | undefined;
  let textarea: HTMLTextAreaElement | undefined;

  onMount(() => (name() ? textarea : nameInput)?.focus());

  function updateDraft() {
    submissionId = undefined;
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
      submissionId ??= crypto.randomUUID();
      await props.onSubmit({ name: name(), body: body() }, submissionId);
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
      class={styles["comments-form"]}
      aria-label={props.subject}
      onSubmit={(event) => void submit(event)}
    >
      <label class={styles["comments-name"]}>
        Name
        <input
          id="comment-name"
          ref={nameInput}
          value={name()}
          required
          maxLength={commentLimits.name}
          disabled={busy()}
          onInput={(event) => {
            setName(event.currentTarget.value);
            updateDraft();
          }}
        />
      </label>
      <div class={styles["comments-form-label"]}>
        <label for="comment-body">{props.isReply ? "Reply" : "Comment"}</label>
        <span id="comment-markdown-hint">Markdown supported</span>
      </div>
      <div class={styles["comments-editor"]}>
        <textarea
          id="comment-body"
          ref={textarea}
          aria-describedby="comment-markdown-hint"
          value={body()}
          rows={3}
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
      <Show when={error()}>
        <p role="alert">{error()}</p>
      </Show>
      <div class={styles["comments-form-actions"]}>
        <button
          type="button"
          classList={{
            [styles["comments-action"]!]: true,
            ["zaduma-hover-before"]: true,
          }}
          disabled={busy()}
          onClick={() => props.onCancel()}
        >
          Cancel
        </button>
        <button
          type="submit"
          classList={{
            [styles["comments-action"]!]: true,
            [styles["comments-submit"]!]: true,
            ["zaduma-hover-before"]: true,
          }}
          disabled={busy()}
        >
          {busy()
            ? "Submitting…"
            : props.isReply
              ? "Submit reply"
              : "Submit comment"}
        </button>
      </div>
    </form>
  );
}
