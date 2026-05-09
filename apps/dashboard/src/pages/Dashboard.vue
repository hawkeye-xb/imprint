<script setup lang="ts">
import { onMounted, ref, computed } from "vue";
import { useRouter } from "vue-router";
import { useLogto } from "@logto/vue";
import { callbackUrl } from "../logto";
import { useApi } from "../api";
import type { Token } from "@imprint/shared";

const { isAuthenticated, isLoading: logtoLoading, signIn } = useLogto();
const router = useRouter();
const api = useApi();

const tokens = ref<Token[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

const newName = ref("");
const justCreated = ref<{ id: string; name: string; secret: string } | null>(null);
const creating = ref(false);

const apiBase = import.meta.env.VITE_API_BASE;
const mcpUrl = computed(() => `${apiBase}/mcp`);

// CLI tarball lives on this same dashboard origin (Pages serves /cli/latest.tgz).
const cliUrl = `${window.location.origin}/cli/latest.tgz`;
type Tool = "claude-code" | "cursor" | "codex";
const toolLabels: Record<Tool, string> = {
  "claude-code": "Claude Code",
  cursor: "Cursor",
  codex: "Codex",
};
const toolPaths: Record<Tool, string> = {
  "claude-code": "~/.claude/settings.json",
  cursor: "~/.cursor/mcp.json",
  codex: "~/.codex/config.toml",
};
const selectedTool = ref<Tool>("claude-code");
const installCmd = computed(
  () => `npx --yes ${cliUrl} install --tool ${selectedTool.value}`,
);
const targetPath = computed(() => toolPaths[selectedTool.value]);

const mcpConfig = computed(() => `{
  "mcpServers": {
    "imprint": {
      "type": "http",
      "url": "${mcpUrl.value}",
      "headers": {
        "Authorization": "Bearer <paste your token here>"
      }
    }
  }
}`);

async function loadTokens() {
  loading.value = true;
  error.value = null;
  try {
    tokens.value = await api.listTokens();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function createToken() {
  if (!newName.value.trim()) return;
  creating.value = true;
  error.value = null;
  try {
    const t = await api.createToken(newName.value.trim());
    justCreated.value = { id: t.id, name: t.name, secret: t.secret };
    newName.value = "";
    await loadTokens();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    creating.value = false;
  }
}

async function revokeToken(id: string) {
  if (!confirm("Revoke this token? Tools using it will stop working.")) return;
  try {
    await api.deleteToken(id);
    if (justCreated.value?.id === id) justCreated.value = null;
    await loadTokens();
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* ignore */
  }
}

function formatTime(seconds: number | null): string {
  if (seconds === null) return "never";
  return new Date(seconds * 1000).toLocaleString();
}

onMounted(async () => {
  if (logtoLoading.value) {
    return;
  }
  if (!isAuthenticated.value) {
    await signIn(callbackUrl);
    return;
  }
  await loadTokens();
});
</script>

<template>
  <h2>Tokens</h2>

  <div v-if="error" class="card error">{{ error }}</div>

  <div class="card">
    <h3>Create a Personal API Token</h3>
    <p>One token per device or AI tool. The plaintext is shown once — copy it then.</p>
    <input v-model="newName" placeholder="e.g. Claude Code MacBook" :disabled="creating" />
    <button @click="createToken" :disabled="creating || !newName.trim()" style="margin-top: 0.75rem">
      {{ creating ? "Creating…" : "Generate" }}
    </button>

    <div v-if="justCreated" class="generated">
      <p><strong>Copy now — this will not be shown again:</strong></p>
      <pre>{{ justCreated.secret }}</pre>
      <button class="secondary" @click="copy(justCreated.secret)">Copy</button>
    </div>
  </div>

  <div class="card">
    <h3>Existing tokens</h3>
    <p v-if="loading">Loading…</p>
    <p v-else-if="tokens.length === 0">No tokens yet.</p>
    <table v-else class="tokens">
      <thead>
        <tr>
          <th>Name</th>
          <th>Created</th>
          <th>Last used</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in tokens" :key="t.id">
          <td>{{ t.name }}</td>
          <td>{{ formatTime(t.createdAt) }}</td>
          <td>{{ formatTime(t.lastUsed) }}</td>
          <td>
            <button class="secondary" @click="revokeToken(t.id)">Revoke</button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>

  <div class="card">
    <h3>One-liner install</h3>
    <p>
      Tell your AI agent (or paste into a terminal) — opens a browser to authorize,
      then writes the MCP config into <code>{{ targetPath }}</code> automatically.
    </p>
    <div class="tool-tabs">
      <button
        v-for="(label, key) in toolLabels"
        :key="key"
        class="tool-tab"
        :class="{ active: selectedTool === key }"
        @click="selectedTool = key as Tool"
      >
        {{ label }}
      </button>
    </div>
    <pre>{{ installCmd }}</pre>
    <button class="secondary" @click="copy(installCmd)">Copy</button>
  </div>

  <details class="card">
    <summary><strong>Or configure manually</strong></summary>
    <p style="margin-top: 0.75rem">
      Paste into <code>~/.claude/settings.json</code> (or your tool's equivalent):
    </p>
    <pre>{{ mcpConfig }}</pre>
    <button class="secondary" @click="copy(mcpConfig)">Copy</button>
  </details>
</template>

<style scoped>
.error {
  border-color: #b91c1c;
  color: #b91c1c;
  background: #fef2f2;
}
.generated {
  margin-top: 1rem;
}
.tokens {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
}
.tokens th,
.tokens td {
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--border);
  text-align: left;
}
.tokens th {
  color: var(--text-muted);
  font-weight: 500;
}
.tool-tabs {
  display: flex;
  gap: 0.5rem;
  margin: 0.75rem 0;
}
.tool-tab {
  background: white;
  color: var(--text-muted);
  border: 1px solid var(--border);
  padding: 0.4rem 0.85rem;
  border-radius: 6px;
  font-size: 0.85rem;
}
.tool-tab.active {
  background: var(--brand);
  color: white;
  border-color: var(--brand);
}
.tool-tab:hover {
  background: var(--bg);
}
.tool-tab.active:hover {
  background: var(--brand-dark);
}
</style>
