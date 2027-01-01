<script setup>
import { ref, nextTick, computed, onMounted, onUnmounted } from 'vue'
const id = defineModel()
const options = [
  {
    name: 'Read a parameter',
    path: '/users/:id',
    url: '/users/42',
    method: 'GET',
    value: '{ id: req.params.id }',
    result: '{ "id": "42" }',
  },
  {
    name: 'Check server health',
    path: '/health',
    url: '/health',
    method: 'GET',
    value: '{ ok: true }',
    result: '{ "ok": true }',
  },
  {
    name: 'Echo a JSON body',
    path: '/echo',
    url: '/echo',
    method: 'POST',
    value: 'req.body',
    result: '{ "message": "Hi" }',
  },
]
const chosen = ref(0),
  current = computed(() => options[chosen.value])
const source = computed(() =>
  [
    'import bunway' + (chosen.value === 2 ? ', { json }' : '') + " from 'bunway'",
    '',
    'const app = bunway()',
    ...(chosen.value === 2 ? ['app.use(json())'] : []),
    '',
    'app.' + current.value.method.toLowerCase() + "('" + current.value.path + "', (req, res) => {",
    '  res.json(' + current.value.value + ')',
    '})',
    '',
    'app.listen(3000)',
  ].join('\n')
)
const copied = ref(false)
let timeout
async function copy() {
  try {
    await navigator.clipboard.writeText(source.value)
    copied.value = true
    clearTimeout(timeout)
    timeout = setTimeout(() => (copied.value = false), 1800)
  } catch {
    const selection = window.getSelection()
    selection.selectAllChildren(document.querySelector('#example pre'))
  }
}
onUnmounted(() => clearTimeout(timeout))
const picker = ref(null),
  trigger = ref(null),
  open = ref(false),
  index = ref(0)
function focus(i) {
  index.value = (i + options.length) % options.length
  nextTick(() => picker.value?.querySelectorAll('[role=option]')[index.value]?.focus())
}
function show() {
  open.value = true
  focus(chosen.value)
}
function close() {
  open.value = false
  trigger.value.focus()
}
function pick(i) {
  chosen.value = i
  copied.value = false
  close()
}
function outside(e) {
  if (!picker.value.contains(e.target)) open.value = false
}
function keys(e) {
  if (!open.value) return
  const actions = { ArrowDown: index.value + 1, ArrowUp: index.value - 1, Home: 0, End: options.length - 1 }
  if (Object.hasOwn(actions, e.key)) {
    e.preventDefault()
    focus(actions[e.key])
  } else if (e.key === 'Escape') {
    e.preventDefault()
    close()
  } else if (e.key.length === 1 && /[a-z]/i.test(e.key)) {
    const i = options.findIndex((x) => x.name.toLowerCase().startsWith(e.key.toLowerCase()))
    if (i >= 0) focus(i)
  }
}
onMounted(() => document.addEventListener('pointerdown', outside))
onUnmounted(() => document.removeEventListener('pointerdown', outside))
</script>
<template>
  <section id="example" class="demo">
    <div class="heading">
      <h2>From route to response.</h2>
      <div
        class="picker"
        ref="picker"
        @keydown="keys"
        @focusout="
          (e) => {
            if (!picker.contains(e.relatedTarget)) open = false
          }
        "
      >
        <button
          class="trigger"
          ref="trigger"
          :aria-expanded="open"
          aria-haspopup="listbox"
          aria-controls="examples"
          @click="open ? close() : show()"
          @keydown.down.prevent.stop="show"
          @keydown.up.prevent.stop="show"
        >
          <span class="method">{{ current.method }}</span>{{ current.name }}
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path d="m3 6 5 5 5-5" />
          </svg>
        </button>
        <div v-show="open" class="options" role="listbox" aria-label="Route examples" id="examples">
          <button
            v-for="(item, i) in options"
            :key="item.path"
            :tabindex="index === i ? 0 : -1"
            role="option"
            :aria-selected="chosen === i"
            @click="pick(i)"
          >
            <span class="method">{{ item.method }}</span><span
              >{{ item.name }}<small>{{ item.path }}</small></span
            ><b aria-hidden="true">{{ chosen === i ? '✓' : '' }}</b>
          </button>
        </div>
      </div>
    </div>
    <div class="workbench">
      <div class="editor">
        <header>
          <b>TS</b> server.ts
          <button class="copy" @click="copy" aria-live="polite">
            {{ copied ? 'Copied' : 'Copy code' }}
            <svg
              width="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <rect x="8" y="8" width="12" height="13" rx="2" />
              <path d="M15 5V3H4v13h1" />
            </svg>
          </button>
        </header>
        <!-- prettier-ignore -->
        <pre><code><i>import</i> bunway{{chosen===2?', { json }':''}} <i>from</i> <em>'bunway'</em>

<i>const</i> app = <b>bunway</b>()
<template v-if="chosen===2">app.<b>use</b>(json())
</template>
app.<b>{{current.method.toLowerCase()}}</b>(<em>'{{current.path}}'</em>, (req, res) => {
  res.<b>json</b>({{current.value}})
})

app.<b>listen</b>(<strong>3000</strong>)</code></pre>
      </div>
      <div class="io" aria-live="polite">
        <header>Request <span>Example</span></header>
        <div class="line">
          <span class="method">{{ current.method }}</span> <code v-if="chosen === 0">/users/{{ id }}</code
          ><code v-else>{{ current.url }}</code>
        </div>
        <div v-if="chosen === 0" class="ids" role="group" aria-label="Choose user ID">
          <button
            v-for="value in ['42', '17', '91']"
            :key="value"
            :aria-pressed="id === value"
            @click="id = value"
          >
            {{ value }}
          </button>
        </div>
        <code v-if="chosen === 2" class="body">Content-Type: application/json<br />{{ current.result }}</code>
        <div class="out">
          <header>Response <span>200 OK</span></header>
          <code>{{ chosen === 0 ? '{ "id": "' + id + '" }' : current.result }}</code>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.demo {
  padding: clamp(56px, 7vw, 110px) 0;
}
.heading,
.trigger,
.options button,
header,
.line,
.ids {
  display: flex;
  align-items: center;
  gap: 16px;
}
.heading {
  justify-content: space-between;
  margin-bottom: 32px;
  flex-wrap: wrap;
}
.picker {
  position: relative;
  width: 288px;
  max-width: 100%;
  font-weight: 550;
  font-size: 15px;
  color: white;
}
.trigger,
.options button {
  padding: 13px 16px;
  width: 100%;
  text-align: left;
  border-radius: 8px;
}
.trigger {
  border: 1px solid #3d504e;
  background: #0f1617;
  min-height: 52px;
}
.trigger:hover,
.trigger[aria-expanded='true'] {
  border-color: var(--mint);
}
.trigger svg,
.options b,
header span {
  margin-left: auto;
}
.trigger[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
.options {
  position: absolute;
  top: calc(100% + 8px);
  width: 100%;
  background: #172021;
  z-index: 4;
  box-shadow: 0 18px 54px #000b;
  border-radius: 12px;
  padding: 5px;
}
.options button:hover:not(:focus-visible) {
  background: #1e2c2e;
}
.options button:focus-visible {
  background: #263736;
  outline-offset: -2px;
}
.options button[aria-selected='true'],
.method,
.out span {
  color: var(--mint);
}
.options small,
.method,
header,
.ids,
.io code {
  font: 500 13px/1.6 var(--font-mono);
}
.options small {
  display: block;
  color: #b4c1be;
}
.method {
  width: 34px;
}
.workbench {
  display: grid;
  grid-template-columns: 56% 44%;
  border-radius: 15px;
  background: #0c1113;
  border: 1px solid #293636;
  overflow: hidden;
}
.editor {
  min-width: 0;
  border-right: 1px solid #293636;
  background: #0c1012;
}
header {
  height: 57px;
  color: #e1eaea;
  border-bottom: 1px solid #273233;
  padding: 0 6%;
  gap: 10px;
}
header span {
  color: #a6b8b7;
}
.copy {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  color: #b8c8c7;
  margin-left: auto;
}
.copy:hover {
  color: var(--mint);
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  overflow: auto;
  padding: 36px 6%;
  font: 500 clamp(14px, 1.21vw, 18px)/1.85 var(--font-mono);
  color: #f4f6f5;
}
b {
  color: #90caff;
}
i {
  color: #c8abff;
  font-style: normal;
}
em {
  color: #79e7bf;
  font-style: normal;
}
strong {
  color: #ffbf97;
}
.io {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.io code,
.line .method {
  font-size: clamp(14px, 1.25vw, 19px);
}
.line,
.ids,
.body {
  margin: 22px 6% 0;
}
.ids {
  gap: 6px;
  margin-top: 12px;
}
.ids button {
  padding: 10px 15px;
  border-radius: 5px;
  background: #182021;
}
.ids button[aria-pressed='true'] {
  background: #1a3936;
  color: var(--mint);
}
.ids button:hover {
  color: var(--mint);
}
.out {
  margin-top: auto;
  background: #0a1b1b;
  border-top: 1px solid #243e3d;
}
.out code {
  display: block;
  padding: 26px 6% 40px;
  color: #a3f9da;
}
@media (max-width: 860px) {
  .workbench {
    grid-template-columns: 1fr;
  }
  .editor {
    border: 0;
  }
  .io {
    border-top: 1px solid #293636;
  }
  .out {
    margin-top: 24px;
  }
  pre {
    font-size: clamp(10px, 2.96vw, 15px);
    padding: 24px 4%;
  }
  .heading {
    gap: 22px;
    margin-bottom: 18px;
  }
  .picker {
    width: 100%;
  }
  .io code {
    font-size: 13px;
  }
  header {
    height: 48px;
  }
}
</style>
