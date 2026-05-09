import { createRouter, createWebHistory, type RouteRecordRaw } from "vue-router";

const routes: RouteRecordRaw[] = [
  { path: "/", name: "home", component: () => import("./pages/Home.vue") },
  { path: "/login", name: "login", component: () => import("./pages/Login.vue") },
  { path: "/dashboard", name: "dashboard", component: () => import("./pages/Dashboard.vue") },
  { path: "/memories", name: "memories", component: () => import("./pages/Memories.vue") },
  { path: "/:pathMatch(.*)*", redirect: "/" },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});
