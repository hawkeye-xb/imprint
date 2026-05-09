<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>

<template>
  <section class="hero">
    <h1>Your AI context, on you — not on any tool.</h1>
    <p class="lede">
      Tool-agnostic memory layer for AI coding assistants. Register once, plug
      one token into Claude Code, Cursor, Codex, Windsurf — your memory follows
      you across tools, devices, and project directories.
    </p>
    <div class="cta">
      <RouterLink to="/login">
        <button>Get started</button>
      </RouterLink>
      <a href="https://github.com/" target="_blank" rel="noopener">
        <button class="secondary">Source on GitHub</button>
      </a>
    </div>
  </section>

  <section class="how">
    <h2>How it works</h2>
    <ol>
      <li>Sign in, generate a Personal API Token.</li>
      <li>Paste the MCP config snippet into your AI tool.</li>
      <li>
        Your AI starts each session with <code>ls /</code> and stores
        memories with <code>write &lt;path&gt; &lt;content&gt;</code>.
      </li>
    </ol>
  </section>
</template>

<style scoped>
.hero {
  text-align: center;
  padding: 4rem 0 3rem;
}
.hero h1 {
  font-size: 2.5rem;
  margin: 0 0 1rem;
  color: var(--brand);
}
.lede {
  font-size: 1.125rem;
  color: var(--text-muted);
  max-width: 640px;
  margin: 0 auto 2rem;
}
.cta {
  display: flex;
  gap: 1rem;
  justify-content: center;
}
.cta a {
  text-decoration: none;
}
.how {
  max-width: 720px;
  margin: 3rem auto;
}
.how ol {
  padding-left: 1.5rem;
}
.how li {
  margin-bottom: 0.75rem;
}
</style>
