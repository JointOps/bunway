<script setup lang="ts">
import DefaultTheme from 'vitepress/theme-without-fonts'
import { onMounted, onUnmounted, watch } from 'vue'
import LandingNavbar from './LandingNavbar.vue'
import { useRoute } from 'vitepress'

const { Layout } = DefaultTheme
const route = useRoute()

// VitePress 1.6 renders a second button inside each collapsible heading.
// Keep the heading as the single toggle and expose its actual state.
function syncControls() {
  // Keep the label as accessible text even when only the icon fits.
  document.querySelector('.DocSearch-Button')?.removeAttribute('aria-label')
  document.querySelector('.DocSearch-Button-Keys')?.setAttribute('aria-hidden', 'true')
  document.querySelectorAll('.VPSidebarItem > .item[role="button"]').forEach(item => {
    const caret = item.querySelector('.caret')
    if (!caret) {
      item.removeAttribute('role')
      item.removeAttribute('tabindex')
      return
    }
    caret.removeAttribute('role')
    caret.removeAttribute('tabindex')
    caret.setAttribute('aria-hidden', 'true')
    item.setAttribute('aria-expanded', String(!item.parentElement?.classList.contains('collapsed')))
  })
}

function handleSpace(event: KeyboardEvent) {
  if (event.key === ' ' && event.target instanceof HTMLElement &&
      event.target.matches('.VPSidebarItem > .item[aria-expanded]')) {
    event.preventDefault()
    event.target.click()
  }
}

let observer: MutationObserver | undefined
function watchSidebar() {
  observer?.disconnect()
  syncControls()
  if (route.path === '/') return
  const sidebar = document.querySelector('.VPSidebar')
  if (sidebar) observer?.observe(sidebar, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
}

onMounted(() => {
  observer = new MutationObserver(syncControls)
  watchSidebar()
  watch(() => route.path, watchSidebar, { flush: "post" })
  document.addEventListener('keydown', handleSpace)
})
onUnmounted(() => {
  observer?.disconnect()
  document.removeEventListener('keydown', handleSpace)
})
</script>

<template>
  <!-- Use the same links and search without mounting the docs shell on the landing page. -->
  <template v-if="route.path === '/'">
    <LandingNavbar />
    <Content />
  </template>
  <Layout v-else />
</template>
