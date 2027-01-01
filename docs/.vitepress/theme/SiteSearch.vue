<script setup lang="ts">
import { ref, shallowRef, computed, nextTick, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute } from 'vitepress'
import type { Entry } from './catalog.data'

const route = useRoute()
const dialog = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()

const list = ref<HTMLElement>()
const query = ref('')
const selected = ref(0)
const limit = ref(12)
const loading = ref(false)
const failed = ref(false)
const apple = ref(false)
const lookup = shallowRef<typeof import('./lookup').search>()
const suggestions = [
  ['Getting started', '/guide/getting-started', 'Guide'],
  ['Upgrade from 1.x', '/guide/upgrade', 'Guide'],
  ['Routing', '/guide/router', 'Guide'],
  ['Middleware catalog', '/middleware/', 'Middleware'],
  ['API reference', '/api/', 'API'],
].map(([title, url, group]) => ({ title, url, group, text: '', section: '', aliases: '' }))
const term = computed(() => query.value.trim())
const results = computed<Entry[]>(() => (term.value ? (lookup.value?.(term.value) ?? []) : suggestions))
const visible = computed(() => results.value.slice(0, limit.value))
const active = computed(() => visible.value[selected.value])
const label = computed(() =>
  !term.value
    ? 'Quick links'
    : failed.value
      ? 'Search unavailable'
      : loading.value
        ? 'Searching…'
        : results.value.length + ' ' + (results.value.length === 1 ? 'result' : 'results')
)
function reset() {
  selected.value = 0
  limit.value = 12
  if (list.value) list.value.scrollTop = 0
}
watch(query, reset)
async function load() {
  if (lookup.value || loading.value) return
  failed.value = false
  loading.value = true
  try {
    lookup.value = (await import('./lookup')).search
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
function show() {
  if (!dialog.value?.open) {
    query.value = ''
    reset()
    dialog.value?.showModal()
  }
  input.value?.focus()
  void load()
}
function reload() {
  window.location.reload()
}
function close() {
  dialog.value?.close()
}
function shortcut(e: KeyboardEvent) {
  if (e.isComposing || e.defaultPrevented || e.altKey || dialog.value?.open) return
  const target = e.target as HTMLElement
  const editing = target?.isContentEditable || target?.closest?.('input,textarea,select,[role="textbox"]')
  if (
    ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') ||
    (e.key === '/' && !editing && !e.metaKey && !e.ctrlKey)
  ) {
    e.preventDefault()
    show()
  }
}
function choose(index: number) {
  selected.value = index
  if (index >= limit.value) limit.value = index + 12
  nextTick(() => list.value?.querySelectorAll('a')[index]?.scrollIntoView({ block: 'nearest' }))
}
function keys(e: KeyboardEvent) {
  if (e.isComposing || !active.value) return
  const n = results.value.length
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    choose((selected.value + (e.key === 'ArrowDown' ? 1 : -1) + n) % n)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) window.open(active.value.url, '_blank', 'noopener')
    else list.value?.querySelectorAll('a')[selected.value]?.click()
  }
}
function more() {
  const next = limit.value
  input.value?.focus()
  choose(next)
}
function suggest(value: string) {
  query.value = value
  input.value?.focus()
}
function clear() {
  query.value = ''
  input.value?.focus()
}
function snippet(row: Entry) {
  const text = row.text
  const offset = text.toLowerCase().indexOf(term.value.toLowerCase())
  const start = offset > 55 ? offset - 38 : 0
  return (start ? '…' : '') + text.slice(start, start + 140) + (text.length > start + 140 ? '…' : '')
}

watch(() => route.path, close)
onMounted(() => {
  apple.value = /Mac|iPhone|iPad/.test(navigator.platform)
  window.addEventListener('keydown', shortcut)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut)
  close()
})
</script>

<template>
  <button
    class="find"
    type="button"
    aria-label="Search documentation"
    aria-haspopup="dialog"
    aria-keyshortcuts="Meta+k Control+k /"
    @click="show"
  >
    <svg viewBox="0 0 24 24" width="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <path d="m15 15 6 6" />
    </svg>
    <span>Search</span><kbd aria-hidden="true">{{ apple ? '⌘' : 'Ctrl' }} K</kbd>
  </button>

  <dialog ref="dialog" class="finder" aria-label="Search bunWay documentation" @click.self="close">
    <div class="surface">
      <div class="field">
        <svg
          viewBox="0 0 24 24"
          width="22"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
        <input
          ref="input"
          v-model="query"
          role="combobox"
          aria-expanded="true"
          aria-controls="search-results"
          aria-autocomplete="list"
          :aria-activedescendant="active ? 'hit-' + selected : undefined"
          aria-label="Search documentation"
          placeholder="Search guides, middleware, API…"
          maxlength="128"
          autocomplete="off"
          autocapitalize="off"
          :spellcheck="false"
          enterkeyhint="go"
          @keydown="keys"
        />
        <button v-if="query" type="button" aria-label="Clear search" @click="clear">×</button>
        <button type="button" class="dismiss" aria-label="Esc to close search" @click="close">Esc</button>
      </div>
      <div class="status" role="status">{{ label }}</div>
      <div ref="list" class="hits" id="search-results" role="listbox" aria-label="Search results">
        <a
          v-for="(row, i) in visible"
          :id="'hit-' + i"
          :key="row.url"
          :href="row.url"
          :target="row.group === 'API' ? '_self' : undefined"
          role="option"
          :aria-selected="i === selected"
          tabindex="-1"
          @click="close"
        >
          <div>
            <small
              >{{ row.group }}<span v-if="row.section"> / {{ row.section }}</span></small
            >
            <strong>{{ row.title }}</strong>
            <p v-if="row.text">{{ snippet(row) }}</p>
          </div>
          <span class="arrow" aria-hidden="true">↵</span>
        </a>
      </div>
      <div v-if="term && !results.length" class="empty">
        <template v-if="failed"
          >Couldn’t load the index. <button @click="reload">Reload page</button></template
        >
        <template v-else-if="!loading"
          >No matches for “{{ term }}”. Try
          <button
            @click="suggest('routing')"
          >
            routing
          </button>
          or
          <button
            @click="suggest('JWT')"
          >
            JWT</button
          >.</template
        >
      </div>
      <button v-if="visible.length < results.length" class="more" @click="more">Show more results ↓</button>
      <div class="hint" aria-hidden="true">
        ↑ ↓ &nbsp; Navigate &nbsp; · &nbsp; ↵ &nbsp; Open &nbsp; · &nbsp; Esc &nbsp; Close
      </div>
    </div>
  </dialog>
</template>
<style scoped>
.find,
.field,
.hits a {
  display: flex;
  align-items: center;
  gap: 10px;
}
.find {
  font: 500 14px var(--font-body);
  padding: 0 12px;
  color: #c4d2d0;
  border-radius: 8px;
  min-height: 40px;
  border: 1px solid #30413e;
  background: #0f1516;
}
.find:hover,
.find:focus-visible {
  color: #79ffe0;
  border-color: #69f4d5;
}
.find kbd {
  font: 12px var(--font-mono);
  margin-left: 12px;
  color: #b9c4c3;
}
:global(.VPNavBar .find) {
  margin-left: 26px;
}
:global(.VPNavBarSearch:empty) {
  padding: 0;
}
:global(html:has(dialog.finder[open])) {
  overflow: hidden;
}
.finder {
  white-space: normal;
  position: fixed;
  margin: 0 auto;
  inset: 10dvh 0 auto;
  width: min(670px, 94vw);
  max-width: none;
  max-height: none;
  background: transparent;
  border: 0;
  padding: 0;
  color: #f6fffc;
  font: 450 16px/1.5 var(--font-body);
  color-scheme: dark;
}
.finder::backdrop {
  background: #010606cc;
  backdrop-filter: blur(6px);
}
.surface {
  border-radius: 16px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: #0e1617;
  max-height: 78dvh;
  border: 1px solid #384b49;
}
.field,
.hint,
.status,
.more {
  flex: none;
}
.field {
  padding: 10px 18px;
  border-bottom: 1px solid #2d403d;
  color: #69f4d5;
}
.field:focus-within {
  border-color: #69f4d5;
}
.field input {
  font: inherit;
  min-width: 0;
  flex: 1;
  height: 44px;
  color: white;
  background: none;
  outline: none;
}
.field input::placeholder {
  color: #aabdbb;
}
.field button {
  color: #c8d6d4;
  min-width: 40px;
  height: 44px;
  font-size: 24px;
}
.field .dismiss {
  font: 13px var(--font-mono);
}
.finder button:hover {
  color: #69f4d5;
}
.status,
.hint,
.hits small {
  font: 500 12px/1.5 var(--font-mono);
  color: #abbcba;
}
.status {
  padding: 15px 22px 7px;
}
.hits {
  overflow: auto;
  overscroll-behavior: contain;
  padding: 0 9px 9px;
  scroll-padding: 8px;
}
.hits a {
  border-radius: 9px;
  padding: 11px 14px;
  justify-content: space-between;
  color: inherit;
  overflow-wrap: anywhere;
  line-height: 1.4;
}
.hits a:hover {
  background: #192526;
}
.hits a[aria-selected='true'] {
  background: #143633;
  box-shadow: inset 3px 0 #69f4d5;
}
.hits small,
.arrow,
.empty button,
.more {
  color: #7df5da;
}
.hits small span {
  color: #b0c3c0;
}
.hits strong {
  display: block;
  font-weight: 600;
  margin-top: 2px;
}
.hits p {
  font-size: 14px;
  color: #c7d4d2;
  margin: 4px 0 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.hits a:not([aria-selected='true']) .arrow {
  visibility: hidden;
}
.hint,
.more {
  padding: 13px 20px;
  border-top: 1px solid #2d403d;
}
.empty {
  padding: 8px 22px 28px;
  overflow-wrap: anywhere;
  overflow: auto;
}
.empty button {
  text-decoration: underline;
}
@media (max-width: 1120px) {
  .find {
    border: 0;
    background: none;
    min-width: 44px;
    min-height: 44px;
  }
  .find span,
  .find kbd {
    display: none;
  }
  :global(.VPNavBar .find) {
    margin-left: auto;
  }
}
@media (max-width: 640px) {
  .finder {
    top: 2dvh;
    width: 96vw;
  }
  .surface {
    max-height: 94dvh;
  }
  .hint {
    display: none;
  }
  .field {
    padding: 5px 10px;
    gap: 4px;
  }
  .field svg {
    width: 17px;
  }
  .field input {
    font-size: 16px;
  }
  .hits a {
    padding: 10px;
  }
  .hits .arrow {
    display: none;
  }
}
</style>
