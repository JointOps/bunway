<script setup lang="ts">
import { useData } from 'vitepress'
import { VPNavBarSearch, VPSocialLinks } from 'vitepress/theme-without-fonts'

const { theme } = useData()
</script>

<template>
  <header class="site-header">
    <a class="skip" href="#VPContent">Skip to content</a>
    <div class="inner">
      <a class="brand" href="/">
        <svg aria-hidden="true" viewBox="0 0 32 32" width="26" height="26">
          <path d="M3 6h16a9 9 0 0 1 0 18h-8m5-5-5 5 5 5" fill="none"
            stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        bunWay
      </a>
      <VPNavBarSearch />
      <nav aria-label="Main">
        <a v-for="item in theme.nav" :key="item.link" :href="item.link" :target="item.target">
          {{ item.text }}<span v-if="item.target" aria-hidden="true"> ↗</span>
        </a>
      </nav>
      <VPSocialLinks :links="theme.socialLinks" />
    </div>
  </header>
</template>

<style scoped>
.site-header { position: sticky; top: 0; z-index: 20; background: var(--bg-base); border-bottom: 1px solid var(--border-mid); }
.inner, nav, .brand { display: flex; align-items: center; }
.inner { max-width: 1184px; padding: 0 clamp(18px, 4vw, 48px); margin: auto; min-height: 64px; }
.brand { gap: 9px; color: white; font: 700 21px/1 var(--font-display); letter-spacing: -.035em; margin-right: auto; }
svg, a:hover, .skip { color: var(--brand-light); }
nav { gap: 26px; font-size: 14px; color: #c4cfd3; }
nav a { padding: 10px 0; }
.VPSocialLinks { padding-left: 20px; border-left: 1px solid var(--border-strong); margin-left: 24px; }
.skip { position: absolute; top: -200px; padding: 10px; background: var(--bg-base); z-index: 1; }
.skip:focus { top: 5px; }
@media (max-width: 767px) {
  .inner { flex-wrap: wrap; padding-top: 4px; }
  .VPSocialLinks { padding-left: 8px; margin-left: 8px; }
  nav { order: 1; width: 100%; justify-content: space-between; gap: 4px; font-size: 13px; }
  .brand { font-size: 18px; gap: 4px; }
  .site-header { position: relative; }
}
</style>
