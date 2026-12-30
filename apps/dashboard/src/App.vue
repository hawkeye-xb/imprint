<script setup lang="ts">
import { watch } from "vue";
import { RouterLink, RouterView, useRouter } from "vue-router";
import { useLogto } from "@logto/vue";
import { callbackUrl, postSignOutUrl } from "./logto";
import { useApi, SessionExpiredError } from "./api";

const { isAuthenticated, isLoading, signIn, signOut } = useLogto();
const router = useRouter();
const api = useApi();

async function handleLogin() {
  await signIn(callbackUrl);
}

async function handleLogout() {
  await signOut(postSignOutUrl);
  router.push("/");
}

// Verify the session with the worker as soon as Logto reports
// authenticated. The SDK may still claim `isAuthenticated === true` after
// the worker has rejected the JWT (key rotation, audience change, user
// row deleted, etc) — without this ping we'd silently render a "logged
// in" dashboard whose every action 401s. The ping is fire-and-forget:
// `authedFetch` redirects on 401, otherwise it succeeds and we ignore
// the body.
let sessionPinged = false;
watch(
  [isAuthenticated, isLoading],
  async ([authed, loading]) => {
    if (loading || sessionPinged || !authed) return;
    sessionPinged = true;
    try {
      await api.me();
    } catch (err) {
      if (err instanceof SessionExpiredError) return;
      // Network / 5xx — keep the user on the page, they'll see the
      // failure when they try to act. Don't redirect on transient
      // errors or we'd loop on Cloudflare blips.
      console.warn("session ping failed (non-auth):", err);
    }
  },
  { immediate: true },
);
</script>

<template>
  <header class="topbar">
    <RouterLink to="/" class="brand">Imprint</RouterLink>
    <nav>
      <RouterLink v-if="isAuthenticated" to="/dashboard">Dashboard</RouterLink>
      <button v-if="!isAuthenticated" class="link-btn" @click="handleLogin">Login</button>
      <button v-else class="link-btn" @click="handleLogout">Logout</button>
    </nav>
  </header>
  <main class="container">
    <RouterView />
  </main>
  <footer class="footer">
    <p>Imprint — tool-agnostic memory for AI coding assistants.</p>
  </footer>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 1rem 2rem;
  border-bottom: 1px solid var(--border);
  background: white;
}
.brand {
  font-weight: 700;
  color: var(--brand);
  text-decoration: none;
  font-size: 1.25rem;
}
nav {
  display: flex;
  gap: 1.5rem;
  align-items: center;
}
nav a {
  color: var(--text-muted);
  text-decoration: none;
}
nav a.router-link-active {
  color: var(--brand);
}
.link-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  font: inherit;
}
.link-btn:hover {
  background: none;
  color: var(--brand);
}
.container {
  max-width: 960px;
  margin: 0 auto;
  padding: 2rem;
  min-height: calc(100vh - 130px);
}
.footer {
  text-align: center;
  padding: 1rem;
  color: var(--text-muted);
  font-size: 0.875rem;
}
</style>
