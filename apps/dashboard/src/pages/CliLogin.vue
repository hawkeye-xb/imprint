<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useLogto } from "@logto/vue";
import { callbackUrl } from "../logto";
import { useApi } from "../api";

const SESSION_KEY = "imprint:cli-flow";

const { isAuthenticated, isLoading, signIn } = useLogto();
const route = useRoute();
const api = useApi();

const port = String(route.query.port ?? "");
const state = String(route.query.state ?? "");
const name = String(route.query.name ?? `CLI ${new Date().toISOString().slice(0, 10)}`);

const status = ref<"checking" | "needs-auth" | "minting" | "redirecting" | "error">(
  "checking",
);
const errorMsg = ref<string | null>(null);

function validParams(): string | null {
  const portNum = Number.parseInt(port, 10);
  if (!Number.isFinite(portNum) || portNum < 1024 || portNum > 65535) {
    return "missing or invalid 'port' query parameter";
  }
  if (!state || state.length < 8 || state.length > 128) {
    return "missing or invalid 'state' query parameter";
  }
  return null;
}

async function complete() {
  status.value = "minting";
  try {
    const tok = await api.createToken(name);
    status.value = "redirecting";
    const params = new URLSearchParams({ token: tok.secret, state });
    // Localhost-only — browsers will only round-trip this to the CLI's
    // local server on the same machine. External attackers cannot bind
    // a port on the user's loopback.
    window.location.href = `http://localhost:${port}/callback?${params}`;
  } catch (e) {
    fail((e as Error).message);
  }
}

function fail(msg: string) {
  errorMsg.value = msg;
  status.value = "error";
  // Best-effort: tell the CLI it failed so it can exit cleanly instead
  // of waiting for a 5-minute timeout.
  fetch(`http://localhost:${port}/callback?error=${encodeURIComponent(msg)}&state=${encodeURIComponent(state)}`).catch(() => {});
}

async function startAuth() {
  // Stash the CLI continuation so /callback can route us back here after Logto.
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ port, state, name }),
  );
  await signIn(callbackUrl);
}

onMounted(async () => {
  const invalid = validParams();
  if (invalid) {
    fail(invalid);
    return;
  }
  if (isLoading.value) return; // wait for the watcher
  if (!isAuthenticated.value) {
    status.value = "needs-auth";
    await startAuth();
    return;
  }
  await complete();
});

watch([isLoading, isAuthenticated], async ([loading, authed]) => {
  if (loading) return;
  if (status.value !== "checking" && status.value !== "needs-auth") return;
  if (!authed) {
    if (status.value !== "needs-auth") {
      status.value = "needs-auth";
      await startAuth();
    }
    return;
  }
  if (validParams() === null) await complete();
});
</script>

<template>
  <div class="card">
    <h2>Authorizing CLI…</h2>
    <p v-if="status === 'checking'">Checking session…</p>
    <p v-else-if="status === 'needs-auth'">Redirecting to Logto…</p>
    <p v-else-if="status === 'minting'">Creating a token for "{{ name }}"…</p>
    <p v-else-if="status === 'redirecting'">
      Returning to the CLI on localhost:{{ port }}. You can close this tab.
    </p>
    <p v-else-if="status === 'error'" class="error">
      <strong>Authorization failed:</strong> {{ errorMsg }}
    </p>
  </div>
</template>

<style scoped>
.error {
  color: #b91c1c;
}
</style>
