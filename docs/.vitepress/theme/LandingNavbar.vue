<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useData } from 'vitepress'
import SiteSearch from './SiteSearch.vue'
import { VPSocialLinks } from 'vitepress/theme-without-fonts'

const { theme } = useData()
const panel = ref<HTMLElement>()
const toggle = ref<HTMLButtonElement>()
const opened = ref(false)
function dismiss(e: Event) {
  if (!panel.value?.contains(e.target as Node)) opened.value = false
}
function escape() {
  opened.value = false
  toggle.value?.focus()
}
onMounted(() => document.addEventListener('pointerdown', dismiss))
onUnmounted(() => document.removeEventListener('pointerdown', dismiss))
</script>

<template>
  <header class="site-header">
    <a class="skip" href="#VPContent">Skip to content</a>
    <div class="inner">
      <a class="brand" href="/">
        <svg aria-hidden="true" viewBox="0 0 32 32" width="30" height="30">
          <path
            d="M3 6h16a9 9 0 0 1 0 18h-8m5-5-5 5 5 5"
            fill="none"
            stroke="currentColor"
            stroke-width="3.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        bunWay
      </a>
      <SiteSearch />
      <nav aria-label="Main">
        <div
          ref="panel"
          class="navpanel"
          @keydown.esc="escape"
          @focusout="
            (e) => {
              if (!panel?.contains(e.relatedTarget as Node)) opened = false
            }
          "
        >
          <button ref="toggle" :aria-expanded="opened" aria-controls="nav-links" @click="opened = !opened">
            <span class="desktop">Docs</span><span class="mobile">Menu</span>
            <svg
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path d="m3 6 5 5 5-5" />
            </svg>
          </button>
          <div id="nav-links" v-show="opened" @click="opened = false">
            <a href="/guide/getting-started">Get started <span>→</span></a>
            <a href="/guide/overview">Overview</a>
            <a href="/guide/router">Routing</a>
            <a href="/guide/express-migration">Move from Express</a>
            <a href="/guide/upgrade">Upgrade to 2.0.0</a>
            <template v-for="item in theme.nav.slice(1)" :key="item.link">
              <a class="mobile" :href="item.link" :target="item.target">{{ item.text }}</a>
            </template>
            <a class="mobile" href="https://github.com/JointOps/bunway">GitHub ↗</a>
          </div>
        </div>
        <a
          class="desktop"
          v-for="item in theme.nav.slice(1)"
          :key="item.link"
          :href="item.link"
          :target="item.target"
        >
          {{ item.text }}<span v-if="item.target" aria-hidden="true"> ↗</span>
        </a>
      </nav>
      <VPSocialLinks :links="theme.socialLinks" />
    </div>
  </header>
</template>
<style scoped>
.site-header {
  position: sticky;
  top: 0;
  z-index: 20;
  background: #070809f7;
  border-bottom: 1px solid #242a2b;
}
.inner,
nav,
.brand,
button {
  display: flex;
  align-items: center;
}
.inner {
  max-width: 1600px;
  margin: auto;
  padding: 0 clamp(20px, 6vw, 100px);
  height: 78px;
}
.brand {
  gap: 9px;
  color: white;
  font: 700 26px var(--font-body);
  letter-spacing: -0.035em;
  margin-right: 28px;
}
.brand svg,
a:hover,
button:hover,
.skip,
#nav-links span {
  color: #69f4d5;
}
nav {
  margin-left: auto;
  gap: 34px;
  font-size: 15px;
  color: #d1dbdb;
}
nav a,
button {
  padding: 12px 0;
}
button {
  gap: 7px;
}
button[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
.navpanel {
  position: relative;
}
#nav-links {
  position: absolute;
  left: -18px;
  top: 100%;
  width: 260px;
  background: #152021;
  color: #f2f6f6;
  box-shadow: 0 18px 54px #000b;
  padding: 8px;
  border-radius: 12px;
  max-height: calc(100dvh - 88px);
  overflow: auto;
}
#nav-links a {
  padding: 10px 14px;
  display: flex;
  justify-content: space-between;
  border-radius: 6px;
  min-height: 44px;
}
#nav-links a:hover,
#nav-links a:focus-visible {
  background: #21302f;
  color: #69f4d5;
}
.VPSocialLinks {
  padding-left: 20px;
  border-left: 1px solid #364342;
  margin-left: 24px;
}
.skip {
  position: absolute;
  top: -200px;
  padding: 10px;
  background: #070809;
  z-index: 1;
}
.skip:focus {
  top: 5px;
}
.mobile,
#nav-links .mobile {
  display: none;
}
@media (max-width: 980px) {
  .inner {
    height: 66px;
  }
  .brand {
    font-size: 22px;
    margin-right: auto;
  }
  nav {
    margin-left: 13px;
  }
  button {
    min-height: 44px;
    padding-inline: 8px;
  }
  .VPSocialLinks,
  .desktop {
    display: none;
  }
  .mobile,
  #nav-links .mobile {
    display: flex;
  }
  #nav-links {
    right: 0;
    left: auto;
  }
}
</style>
