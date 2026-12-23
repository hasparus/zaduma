/* eslint-disable solid/no-innerhtml -- The comments API returns HTML rendered with raw HTML escaped. */
import {
  createMemo,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
} from "solid-js";

import {
  commentAction,
  commentMetaText,
  commentStatus,
} from "./commentClasses";
import { CommentForm } from "./CommentForm";
import type { CommentDraft } from "./CommentForm";
import type { PublicComment } from "./config";
import { WebmentionForm } from "./WebmentionForm";

import styles from "./post-comments.module.css";

const compactDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function groupThreads(comments: PublicComment[]) {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const repliesByRoot = new Map<string, string[]>();
  for (const comment of comments) {
    if (!comment.parentId) repliesByRoot.set(comment.id, []);
  }
  for (const comment of comments) {
    if (!comment.parentId) continue;
    let parent = byId.get(comment.parentId);
    while (parent?.parentId) parent = byId.get(parent.parentId);
    if (parent) repliesByRoot.get(parent.id)?.push(comment.id);
  }
  return { byId, repliesByRoot };
}

const externalLabels = {
  reply: "Reply",
  mention: "Mention",
  like: "Like",
  repost: "Repost",
};

interface DraftState {
  draft: CommentDraft;
  id?: string;
  busy?: boolean;
  error?: string;
}

export function PostComments(props: { postPath: string; canonical: string }) {
  const [comments, setComments] = createSignal<PublicComment[]>([]);
  const [loadState, setLoadState] = createSignal<"loading" | "ready" | "error">(
    "loading",
  );
  const [composing, setComposing] = createSignal<string>();
  const [pointerOpened, setPointerOpened] = createSignal(false);
  const [externalOpen, setExternalOpen] = createSignal(false);
  const [folded, setFolded] = createSignal<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = createSignal<{ subject: string; text: string }>();
  const [drafts, setDrafts] = createSignal(new Map<string, DraftState>());
  const [refreshFailed, setRefreshFailed] = createSignal(false);
  const discussion = createMemo(() => groupThreads(comments()));
  const controller = new AbortController();
  const endpoint = () =>
    "/api/comments?" + new URLSearchParams({ post: props.postPath }).toString();

  let latestRead = 0;

  async function load(showLoading = true) {
    const read = ++latestRead;
    setRefreshFailed(false);
    if (showLoading) setLoadState("loading");
    try {
      const response = await fetch(endpoint(), { signal: controller.signal });
      if (!response.ok) throw new Error("Could not load comments.");
      const result = (await response.json()) as { comments: PublicComment[] };
      if (read !== latestRead) return;
      setComments(result.comments);
      if (showLoading && result.comments.length === 0) setComposing("new");
      setLoadState("ready");
    } catch {
      if (read !== latestRead || controller.signal.aborted) return;
      if (showLoading) setLoadState("error");
      else setRefreshFailed(true);
    }
  }

  onMount(() => void load());
  onCleanup(() => controller.abort());

  function toggleComposer(id: string, event: MouseEvent) {
    if (composing() === id) {
      closeComposer(id);
      return;
    }
    setPointerOpened(event.detail > 0);
    setNotice(undefined);
    setExternalOpen(false);
    setComposing(id);
    document.getElementById("comment-body")?.focus();
  }

  function closeComposer(id: string) {
    setComposing(undefined);
    document.getElementById("comment-action-" + id)?.focus();
  }

  function saveDraft(subject: string, entry?: DraftState) {
    setDrafts((current) => {
      const next = new Map(current);
      if (entry) next.set(subject, entry);
      else next.delete(subject);
      return next;
    });
  }

  async function submit(subject: string, draft: CommentDraft) {
    const current = drafts().get(subject);
    if (current?.busy) return;

    const pending = {
      draft,
      id: current?.id ?? crypto.randomUUID(),
      busy: true,
    };
    saveDraft(subject, pending);
    try {
      const response = await fetch(endpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...draft,
          id: pending.id,
          parentId: subject === "new" ? null : subject,
        }),
      });
      if (!response.ok) {
        const error = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        throw new Error(
          error?.message ?? "Could not submit your comment. Try again.",
        );
      }
    } catch (error) {
      if (drafts().get(subject) === pending)
        saveDraft(subject, {
          ...pending,
          busy: false,
          error:
            error instanceof Error
              ? error.message
              : "Could not submit your comment.",
        });
      return;
    }
    void load(false);
    if (drafts().get(subject) !== pending) return;
    saveDraft(subject);
    if (composing() === subject) closeComposer(subject);
    setNotice({
      subject,
      text: subject === "new" ? "Comment submitted." : "Reply submitted.",
    });
  }

  function Composer(properties: { id: string; name?: string }) {
    const entry = () => drafts().get(properties.id);
    return (
      <Show when={composing() === properties.id}>
        <CommentForm
          subject={
            properties.name ? "Reply to " + properties.name : "Leave a comment"
          }
          isReply={properties.id !== "new"}
          pointerOpened={pointerOpened()}
          initial={entry()?.draft ?? { name: "", body: "" }}
          busy={entry()?.busy ?? false}
          error={entry()?.error ?? ""}
          onDraft={(draft) => saveDraft(properties.id, { draft })}
          onSubmit={(draft) => void submit(properties.id, draft)}
        />
      </Show>
    );
  }

  function SubmissionNotice(properties: { id: string }) {
    return (
      <p class={commentStatus} role="status">
        {notice()?.subject === properties.id ? notice()?.text : ""}
      </p>
    );
  }

  function Entry(properties: { entry: PublicComment }) {
    const comment = () => properties.entry;
    const directParent = () => {
      const id = comment().parentId;
      return id ? discussion().byId.get(id) : undefined;
    };
    const nestedParent = () => {
      const parent = directParent();
      return parent?.parentId ? parent : undefined;
    };
    return (
      <article
        class="min-w-0 scroll-my-4 wrap-anywhere"
        id={"comment-" + comment().id}
        tabIndex={-1}
        aria-labelledby={"comment-author-" + comment().id}
      >
        <header class="flex items-baseline justify-between gap-[0.65rem]">
          <div class="flex min-w-0 flex-wrap items-baseline gap-x-[0.45rem]">
            <h3
              class="leading-[1.4] font-bold"
              id={"comment-author-" + comment().id}
            >
              <Show when={comment().authorUrl} fallback={comment().name}>
                {(author) => (
                  <a href={author()} rel="ugc nofollow">
                    {comment().name}
                  </a>
                )}
              </Show>
            </h3>
            <Show when={nestedParent()}>
              {(target) => (
                <a
                  class={commentMetaText}
                  classList={{
                    "underline underline-offset-[0.2em] decoration-(--comment-line)": true,
                  }}
                  href={"#comment-" + target().id}
                  aria-label={"In reply to " + target().name}
                  onClick={(event) => {
                    event.preventDefault();
                    document.getElementById("comment-" + target().id)?.focus();
                  }}
                >
                  to {target().name}
                </a>
              )}
            </Show>
          </div>
          <div class="ms-auto flex flex-none flex-wrap items-baseline gap-x-[0.45rem] whitespace-nowrap tabular-nums">
            <a
              href={comment().sourceUrl}
              aria-label={
                comment().external
                  ? "View original response"
                  : "Comment permalink"
              }
              rel={comment().external ? "ugc nofollow" : undefined}
            >
              <time class={commentMetaText} dateTime={comment().createdAt}>
                {compactDate.format(new Date(comment().createdAt))}
              </time>
            </a>
            <button
              type="button"
              id={"comment-action-" + comment().id}
              class={commentAction}
              classList={{
                "pointer-coarse:min-w-[44px] pointer-coarse:justify-end text-(--comment-muted)": true,
              }}
              aria-label={"Reply to " + comment().name}
              aria-expanded={composing() === comment().id}
              onClick={(event) => toggleComposer(comment().id, event)}
            >
              Reply
            </button>
          </div>
        </header>
        <div
          classList={{
            [styles["comments-copy"]!]: true,
            ["zaduma-prose"]: true,
          }}
          innerHTML={comment().html}
        />
        <Show when={comment().external}>
          <a
            class={commentMetaText}
            classList={{
              "underline underline-offset-[0.2em] decoration-(--comment-line)": true,
            }}
            href={comment().sourceUrl}
            rel="ugc nofollow"
          >
            {externalLabels[comment().kind]} from{" "}
            {new URL(comment().sourceUrl).hostname}
          </a>
        </Show>
        <Composer id={comment().id} name={comment().name} />
        <SubmissionNotice id={comment().id} />
      </article>
    );
  }

  function toggleThread(id: string) {
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
        const subject = composing();
        if (subject && discussion().repliesByRoot.get(id)?.includes(subject)) {
          setComposing(undefined);
        }
      }
      return next;
    });
  }

  return (
    <section
      classList={{
        [styles["post-comments"]!]: true,
        "mt-8 pt-4 font-(family-name:--comment-font) text-(length:--comment-size)/normal font-normal text-(--comment-ink) [&_:where(:focus-visible)]:outline-2 [&_:where(:focus-visible)]:outline-offset-3 [&_:where(:focus-visible)]:outline-(--comment-focus)": true,
      }}
      aria-labelledby="post-comments-title"
    >
      <header class="flex flex-wrap items-baseline justify-between gap-[0.65rem]">
        <h2 class="leading-[1.4] font-semibold" id="post-comments-title">
          Comments
        </h2>
        <Show when={loadState() === "ready"}>
          <div class="flex flex-wrap gap-x-2 gap-y-[0.15rem]">
            <button
              type="button"
              id="comment-action-new"
              class={commentAction}
              classList={{
                "pointer-coarse:min-h-[44px] text-(--comment-accent) underline decoration-(--comment-line) underline-offset-[0.2em]": true,
              }}
              aria-expanded={composing() === "new"}
              onClick={(event) => toggleComposer("new", event)}
            >
              Comment
            </button>
            <button
              type="button"
              class={commentAction}
              classList={{ "text-(--comment-muted)": true }}
              aria-expanded={externalOpen()}
              aria-controls="external-comment"
              onClick={(event) => {
                setPointerOpened(event.detail > 0);
                setComposing(undefined);
                setExternalOpen(!externalOpen());
              }}
            >
              Webmention
            </button>
          </div>
        </Show>
      </header>
      <SubmissionNotice id="new" />
      <p class={commentStatus} role="status">
        {loadState() === "loading"
          ? "Loading comments…"
          : loadState() === "error"
            ? "Comments are temporarily unavailable."
            : refreshFailed()
              ? "Could not refresh comments."
              : ""}
      </p>
      <Show when={loadState() === "error"}>
        <button
          type="button"
          class={commentAction}
          classList={{ "text-(--comment-muted)": true }}
          onClick={() => void load()}
        >
          Try again
        </button>
      </Show>
      <Show when={refreshFailed()}>
        <button
          type="button"
          class={commentAction}
          classList={{ "text-(--comment-muted)": true }}
          onClick={() => void load(false)}
        >
          Retry loading comments
        </button>
      </Show>
      <Composer id="new" />
      <div id="external-comment" hidden={!externalOpen()}>
        <Show when={externalOpen()}>
          <WebmentionForm
            target={props.canonical}
            pointerOpened={pointerOpened()}
            onVerified={() => void load(false)}
          />
        </Show>
      </div>
      <For each={[...discussion().repliesByRoot.keys()]}>
        {(rootId) => {
          const root = () => discussion().byId.get(rootId)!;
          const replies = () => discussion().repliesByRoot.get(rootId) ?? [];
          const open = () => !folded().has(rootId);
          const count = () => replies().length;
          const label = () =>
            count() === 1 ? "1 reply" : count() + " replies";
          return (
            <div class="py-3">
              <Entry entry={root()} />
              <Show when={count() > 0}>
                <div class={styles["comments-replies"]}>
                  <button
                    type="button"
                    class={commentAction}
                    classList={{
                      [styles["comments-fold"]!]: true,
                      "text-(--comment-muted)": true,
                    }}
                    aria-controls={"comment-replies-" + rootId}
                    aria-expanded={open()}
                    aria-label={
                      (open()
                        ? "Hide replies to "
                        : "Show " + label() + " to ") + root().name
                    }
                    onClick={() => toggleThread(rootId)}
                  >
                    <span
                      class={styles["comments-fold-marker"]}
                      aria-hidden="true"
                    >
                      <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
                        <path
                          d="M1.5 5.25 4 2.75l2.5 2.5"
                          stroke="currentColor"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </span>
                    <Show when={!open()}>{label()}</Show>
                  </button>
                  <div
                    class="space-y-2"
                    classList={{ [styles["comments-reply-list"]!]: true }}
                    id={"comment-replies-" + rootId}
                    hidden={!open()}
                  >
                    <For each={replies()}>
                      {(id) => <Entry entry={discussion().byId.get(id)!} />}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          );
        }}
      </For>
    </section>
  );
}
