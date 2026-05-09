<script setup lang="ts">
import { useRouter } from "vue-router";
import { useHandleSignInCallback } from "@logto/vue";

const SESSION_KEY = "imprint:cli-flow";

const router = useRouter();
const { isLoading } = useHandleSignInCallback(() => {
  // If a CLI flow was in progress before signIn, resume it now.
  const cli = sessionStorage.getItem(SESSION_KEY);
  if (cli) {
    sessionStorage.removeItem(SESSION_KEY);
    try {
      const { port, state, name } = JSON.parse(cli) as {
        port: string;
        state: string;
        name: string;
      };
      const params = new URLSearchParams({ port, state, name });
      router.replace(`/cli-login?${params}`);
      return;
    } catch {
      /* fall through to default */
    }
  }
  router.replace("/dashboard");
});
</script>

<template>
  <div class="card">
    <h2 v-if="isLoading">Completing sign-in…</h2>
    <h2 v-else>Sign-in callback finished.</h2>
  </div>
</template>
