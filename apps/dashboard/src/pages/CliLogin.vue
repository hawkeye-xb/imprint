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

// Hydrate from URL first, then from sessionStorage. The sessionStorage
// path matters when we come back from a Logto *logout* (Switch Account
// flow) — Logto strips query params from post-logout redirects unless
// the exact URL with query is whitelisted, so we don't rely on that.
const hydrated = (() => {
  const fromUrl = {
    port: String(route.query.port ?? ""),
    state: String(route.query.state ?? ""),
    name: String(route.query.name ?? ""),
  };
  if (fromUrl.port || fromUrl.state) return fromUrl;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) return JSON.parse(raw) as { port: string; state: string; name: string };
  } catch {
    /* fall through */
  }
  return fromUrl;
})();

const port = hydrated.port;
const state = hydrated.state;
const name = hydrated.name || `CLI ${new Date().toISOString().slice(0, 10)}`;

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
  // Stash CLI params for the round-trip. We use a plain post-logout
  // URL (no query) so Logto only needs `${origin}/cli-login` whitelisted —
  // params come back via sessionStorage instead.
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ port, state, name }),
  );
  const postLogoutUrl = `${window.location.origin}/cli-login`;
  await signOut(postLogoutUrl);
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
    const msg = (e as Error).message;
    // Stale id_token (`"exp" claim timestamp check failed`) means the
    // Logto session client-side cache is expired. Re-run signIn — if
    // Logto still has a valid SSO cookie this is silent; otherwise
    // it'll prompt the user once. We come back to this page via
    // sessionStorage and the confirm flow continues with a fresh JWT.
    if (/jwt|"exp"|401|expired/i.test(msg)) {
      sessionStorage.setItem(
        SESSION_KEY,
        JSON.stringify({ port, state, name }),
      );
      await signIn(callbackUrl);
      return;
    }
    fail(msg);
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
