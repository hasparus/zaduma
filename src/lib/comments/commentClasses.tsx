export const commentMetaText =
  "text-(length:--comment-meta-size)/[1.4] text-(--comment-muted)";

export const commentStatus =
  "text-(length:--comment-meta-size)/[1.4] text-(--comment-muted) empty:m-0";

export const commentAction =
  "zaduma-hover-before inline-flex min-h-[24px] min-w-[24px] items-center px-1 text-(length:--comment-meta-size)/[1.4] font-normal hover:text-(--comment-ink) disabled:cursor-not-allowed disabled:opacity-60";

export const composerSurface =
  "@container border border-(--comment-line) bg-(--comment-paper) overflow-clip rounded-md";

export const composerInput =
  "border-0 bg-transparent text-inherit caret-(--comment-accent) [font:inherit] placeholder:text-(--comment-muted) placeholder:opacity-100 placeholder:[-webkit-text-fill-color:var(--comment-muted)] focus:outline-none";

export const composerSend =
  "pointer-coarse:size-[44px] focus-visible:outline-offset-1 inline-grid size-[32px] place-items-center border-0 bg-transparent p-0 text-(--comment-accent) enabled:hover:bg-current/5 disabled:cursor-not-allowed disabled:opacity-60 [&_svg]:size-[20px] rounded-md";
