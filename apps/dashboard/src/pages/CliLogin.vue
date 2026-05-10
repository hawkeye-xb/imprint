<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useLogto } from "@logto/vue";
import { callbackUrl } from "../logto";
import { useApi } from "../api";

const SESSION_KEY = "imprint:cli-flow";

const { isAuthenticated, isLoading, signIn, signOut, getIdTokenClaims } = useLogto();
const route = useRoute();
const api = useApi();

const port = String(route.query.port ?? "");
const state = String(route.query.state ?? "");
const name = String(route.query.name ?? `CLI ${new Date().toISOString().slice(0, 10)}`);

const status = ref<
  "checking" | "needs-auth" | "confirm" | "minting" | "redirecting" | "error"
>("checking");
const errorMsg = ref<string | null>(null);
const userEmail = ref<string | null>(null);
const identityLoading = ref(false);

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

async function loadIdentity() {
  identityLoading.value = true;
  try {
    const claims = await getIdTokenClaims();
    userEmail.value = claims?.email ?? claims?.sub ?? null;
  } catch {
    userEmail.value = null;
  } finally {
    identityLoading.value = false;
  }
}

async function authorize() {
  await complete();
}

async function switchAccount() {
  // Re-save CLI params — Callback.vue removes them from sessionStorage
  // after the first OAuth round-trip, so we stash them again before
  // signing out so the next login can route back here.
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ port, state, name }),
  );
  const postLogoutUrl = `${window.location.origin}/cli-login?port=${encodeURIComponent(port)}&state=${encodeURIComponent(state)}&name=${encodeURIComponent(name)}`;
  await signOut(postLogoutUrl);
}

async function complete() {
  status.value = "minting";
  try {
    const tok = await api.createToken(name);
    status.value = "redirecting";
    const params = new URLSearchParams({ token: tok.secret, state });
    window.location.href = `http://localhost:${port}/callback?${params}`;
  } catch (e) {
    fail((e as Error).message);
  }
}

function fail(msg: string) {
  errorMsg.value = msg;
  status.value = "error";
  fetch(`http://localhost:${port}/callback?error=${encodeURIComponent(msg)}&state=${encodeURIComponent(state)}`).catch(() => {});
}

async function startAuth() {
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
  // Show confirmation page — user must explicitly authorize before we mint a PAT.
  status.value = "confirm";
  await loadIdentity();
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
  if (validParams() === null) {
    status.value = "confirm";
    await loadIdentity();
  }
});
</script>

<template>
  <div class="card">
    <h2>Authorizing CLI…</h2>

    <!-- checking / needs-auth -->
    <p v-if="status === 'checking'">Checking session…</p>
    <p v-else-if="status === 'needs-auth'">Redirecting to Logto…</p>

    <!-- confirmation page -->
    <div v-else-if="status === 'confirm'" class="confirm">
      <p class="prompt">
        <strong>{{ name }}</strong> wants to create a Personal API Token for your Imprint account.
      </p>
      <div class="identity">
        <span class="label">Logged in as</span>
        <span v-if="identityLoading" class="email">Loading…</span>
        <span v-else-if="userEmail" class="email">{{ userEmail }}</span>
        <span v-else class="email unknown">Unable to determine identity</span>
      </div>
      <div class="actions">
        <button class="btn primary" @click="authorize">Authorize</button>
        <button class="btn secondary" @click="switchAccount">Switch Account</button>
      </div>
    </div>

    <!-- minting / redirecting -->
    <p v-else-if="status === 'minting'">Creating a token for "{{ name }}"…</p>
    <p v-else-if="status === 'redirecting'">
      Returning to the CLI on localhost:{{ port }}. You can close this tab.
    </p>

    <!-- error -->
    <p v-else-if="status === 'error'" class="error">
      <strong>Authorization failed:</strong> {{ errorMsg }}
    </p>
  </div>
</template>

<style scoped>
.error {
  color: #b91c1c;
}
.confirm {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}
.prompt {
  margin: 0;
  font-size: 1rem;
}
.identity {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem 1rem;
  background: #f3f4f6;
  border-radius: 8px;
}
.label {
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #6b7280;
}
.email {
  font-size: 1rem;
  font-weight: 600;
  word-break: break-all;
}
.email.unknown {
  font-weight: 400;
  color: #9ca3af;
}
.actions {
  display: flex;
  gap: 0.75rem;
  margin-top: 0.25rem;
}
.btn {
  padding: 0.625rem 1.25rem;
  border: none;
  border-radius: 6px;
  font-size: 0.9375rem;
  font-weight: 500;
  cursor: pointer;
  transition: opacity 0.15s;
}
.btn:hover {
  opacity: 0.85;
}
.btn.primary {
  background: var(--brand, #2563eb);
  color: white;
}
.btn.secondary {
  background: #e5e7eb;
  color: #374151;
}
</style>
