<script setup lang="ts">
import { ref } from "vue";

const tokenName = ref("");
const generated = ref<string | null>(null);

function generate() {
  // Placeholder. Real impl calls POST /api/v1/tokens with Logto JWT.
  generated.value = "imp_PLACEHOLDER_token_will_be_returned_by_api";
}

const mcpConfig = `{
  "mcpServers": {
    "imprint": {
      "type": "http",
      "url": "https://api.imprint.hawkeye-xb.com/mcp",
      "headers": {
        "Authorization": "Bearer <your token here>"
      }
    }
  }
}`;
</script>

<template>
  <h2>Tokens</h2>

  <div class="card">
    <h3>Create a Personal API Token</h3>
    <p>One token per device or AI tool. Revoke any time.</p>
    <input v-model="tokenName" placeholder="e.g. Claude Code MacBook" />
    <button @click="generate" style="margin-top: 0.75rem">Generate</button>

    <div v-if="generated" class="generated">
      <p><strong>Copy this now — it will not be shown again:</strong></p>
      <pre>{{ generated }}</pre>
    </div>
  </div>

  <div class="card">
    <h3>MCP config snippet</h3>
    <p>Paste into <code>~/.claude/settings.json</code> (or your tool's equivalent):</p>
    <pre>{{ mcpConfig }}</pre>
  </div>
</template>

<style scoped>
.generated {
  margin-top: 1rem;
}
</style>
