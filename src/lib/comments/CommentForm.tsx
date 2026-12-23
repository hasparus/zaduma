/* eslint-disable solid/no-innerhtml -- Yace escapes Markdown source before adding highlight spans. */
import { createSignal, onMount, Show } from "solid-js";
import { markdown } from "yace/highlighters/markdown";

import {
  commentStatus,
  composerInput,
  composerSend,
  composerSurface,
} from "./commentClasses";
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
  busy: boolean;
  error: string;
  onSubmit: (draft: CommentDraft) => void;
}

const highlight = markdown();

export function CommentForm(props: Props) {
  const [name, setName] = createSignal(props.initial.name);
  const [body, setBody] = createSignal(props.initial.body);
  const { pointerFocus, trackPointer } = createFieldFocus(
    () => props.pointerOpened,
  );
  const canSubmit = () => !props.busy && body().trim().length > 0;
  let textarea: HTMLTextAreaElement | undefined;

  onMount(() => textarea?.focus());

  const submitLabel = () =>
    props.busy
      ? "Submitting…"
      : props.isReply
        ? "Submit reply"
        : "Submit comment";

  function updateDraft() {
    props.onDraft({ name: name(), body: body() });
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (canSubmit()) props.onSubmit({ name: name(), body: body() });
  }

  return (
    <form
      class="mt-2 mb-[0.65rem] [--composer-text-inset:9px]"
      aria-label={props.subject}
      aria-busy={props.busy}
      onPointerDown={trackPointer}
      onSubmit={submit}
    >
      <div
        class={composerSurface}
        classList={{
          "has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-(--comment-focus)":
            !pointerFocus(),
        }}
      >
        <div class={styles["comments-editor"]}>
          <textarea
            class={composerInput}
            id="comment-body"
            ref={textarea}
            aria-label={props.isReply ? "Reply" : "Comment"}
            aria-describedby="comment-markdown-hint"
            placeholder={props.isReply ? "Write a reply…" : "Write a comment…"}
            value={body()}
            rows={2}
            maxLength={commentLimits.body}
            onInput={(event) => {
              setBody(event.currentTarget.value);
              updateDraft();
            }}
            onKeyDown={(event) => handleMarkdownKey(event.currentTarget, event)}
          />
          {/* Yace escapes user text before adding the syntax spans. */}
          <pre
            class={composerInput}
            aria-hidden="true"
            translate="no"
            innerHTML={highlight(body()) + "<br>"}
          />
        </div>
        <div class="grid grid-cols-[minmax(0,1fr)_max-content_max-content] items-center gap-x-[0.65rem] gap-y-[0.12rem] ps-(--composer-text-inset) pe-[0.4rem] pt-1 pb-[0.3rem] @max-[315px]:grid-cols-[minmax(0,1fr)_max-content]">
          <input
            id="comment-name"
            class={composerInput}
            classList={{
              "min-h-[27px] w-full max-w-40 py-[0.1rem] pointer-coarse:min-h-[36px] @max-[315px]:col-span-full": true,
              "focus-visible:bg-(--comment-field-focus)": !pointerFocus(),
            }}
            aria-label="Name"
            placeholder="Name (optional)"
            autocomplete="nickname"
            value={name()}
            maxLength={commentLimits.name}
            onInput={(event) => {
              setName(event.currentTarget.value);
              updateDraft();
            }}
          />
          <em
            id="comment-markdown-hint"
            class="text-[0.6875rem] text-(--comment-muted)"
          >
            markdown supported
          </em>
          <button
            type="submit"
            class={composerSend}
            aria-label={submitLabel()}
            title={submitLabel()}
            disabled={!canSubmit()}
          >
            <SendIcon />
          </button>
        </div>
      </div>
      <Show when={props.error}>
        <p class={commentStatus} role="alert">
          {props.error}
        </p>
      </Show>
    </form>
  );
}
