<script setup lang="ts">
import { onMounted } from "vue";
import { useRouter } from "vue-router";
import { useLogto } from "@logto/vue";
import { callbackUrl } from "../logto";

const { isAuthenticated, signIn } = useLogto();
const router = useRouter();

onMounted(async () => {
  if (isAuthenticated.value) {
    router.replace("/dashboard");
    return;
  }
  await signIn(callbackUrl);
});
</script>

<template>
  <div class="card">
    <h2>Redirecting to Logto…</h2>
    <p>If nothing happens, your popup blocker may have intercepted the redirect.</p>
  </div>
</template>
