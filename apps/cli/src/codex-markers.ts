/**
 * Managed-block markers for Codex's `~/.codex/config.toml`. Shared
 * between install and logout so the block-replace and block-remove
 * logic stays in lockstep.
 */
export const CODEX_MARK_BEGIN =
  "# === imprint:begin (managed — do not edit between markers) ===";
export const CODEX_MARK_END = "# === imprint:end ===";
