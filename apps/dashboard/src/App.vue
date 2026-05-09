<script setup lang="ts">
import { RouterLink, RouterView } from "vue-router";
</script>

<template>
  <header class="topbar">
    <RouterLink to="/" class="brand">Imprint</RouterLink>
    <nav>
      <RouterLink to="/dashboard">Dashboard</RouterLink>
      <RouterLink to="/memories">Memories</RouterLink>
      <RouterLink to="/login">Login</RouterLink>
    </nav>
  </header>
  <main class="container">
    <RouterView />
  </main>
  <footer class="footer">
    <p>
      Open source under <a href="https://www.elastic.co/licensing/elastic-license">ELv2</a>.
    </p>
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
}
nav a {
  color: var(--text-muted);
  text-decoration: none;
}
nav a.router-link-active {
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
.footer a {
  color: var(--text-muted);
}
</style>
