import { createSignal } from "solid-js";

import styles from "./post-comments.module.css";

export function WebmentionForm(props: {
  target: string;
  onVerified: () => void;
}) {
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal("");

  async function send(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    if (busy()) return;
    const source = new FormData(event.currentTarget).get("source");
    if (typeof source !== "string") return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/webmention", {
        method: "POST",
        body: new URLSearchParams({ source, target: props.target }),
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
      class={styles["comments-form"]}
      aria-label="Respond on your own website"
      onSubmit={(event) => void send(event)}
    >
      <p>
        Write on your own site and <a href={props.target}>link to this post</a>.
        If your site does not send link notifications, submit your response’s
        URL here.
      </p>
      <label class={styles["comments-name"]}>
        Response URL
        <input
          type="url"
          name="source"
          required
          maxLength={4096}
          disabled={busy()}
        />
      </label>
      <div class={styles["comments-form-actions"]}>
        <button
          type="submit"
          classList={{
            [styles["comments-action"]!]: true,
            [styles["comments-submit"]!]: true,
            ["zaduma-hover-before"]: true,
          }}
          disabled={busy()}
        >
          {busy() ? "Checking link…" : "Submit link"}
        </button>
      </div>
      <p class={styles["comments-status"]} role="status">
        {message()}
      </p>
    </form>
  );
}
