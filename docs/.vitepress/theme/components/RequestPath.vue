<script setup>
import { ref, onBeforeUnmount } from 'vue'
defineProps({ userId: String })

const canvas = ref(null)
const state = ref('static')
const denied = ref(false)
const stage = ref(0)
let scene, motion, pendingContext, disposed = false

function releasePendingContext() {
  pendingContext?.getExtension('WEBGL_lose_context')?.loseContext()
  pendingContext = undefined
}

function fallback() {
  releasePendingContext()
  scene?.dispose()
  scene = undefined
  state.value = 'fallback'
  stage.value = 0
}
function stopForMotion() {
  if (motion.matches) fallback()
}

async function play() {
  if (state.value === 'loading') return
  if (state.value === 'playing') {
    scene.pause(true)
    state.value = 'paused'
    return
  }
  if (state.value === 'paused') {
    scene.pause(false)
    state.value = 'playing'
    return
  }
  if (!scene) {
    motion = matchMedia('(prefers-reduced-motion: reduce)')
    if (motion.matches || navigator.connection?.saveData ||
        navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 2) return fallback()
    motion.addEventListener('change', stopForMotion)
    state.value = 'loading'
    try {
      const context = canvas.value.getContext('webgl2', {
        alpha: true, antialias: true, powerPreference: 'low-power'
      })
      if (!context) return fallback()
      pendingContext = context
      const { createScene } = await import('./requestScene.js')
      if (disposed || state.value !== 'loading') return
      scene = createScene(canvas.value, context, step => {
        stage.value = step
        if (step === 3) state.value = 'done'
      }, fallback)
      pendingContext = undefined
    } catch {
      fallback()
      return
    }
  }
  state.value = 'playing'
  try { scene.play(denied.value) } catch { fallback() }
}

function toggle() {
  denied.value = !denied.value
  if (scene) {
    scene.pause(true)
    state.value = 'done'
    stage.value = 3
    scene.finish(denied.value)
  }
}

onBeforeUnmount(() => {
  disposed = true
  releasePendingContext()
  motion?.removeEventListener('change', stopForMotion)
  scene?.dispose()
})
</script>

<template>
  <section class="walkthrough" aria-labelledby="path-title">
    <div class="explain">
      <h2 id="path-title">Put the guard<br>before the route.</h2>
      <p>Protect the user route under <code>/api</code>. Register authentication before protected routes and mounts. A route can answer before a later guard runs.</p>
      <pre><code><span>app.use('/api', auth)</span>
app.use('/api', api)</code></pre>
      <a href="/guide/upgrade">Check your 1.x upgrade →</a>
    </div>
    <div class="diagram" :class="{ denied }">
      <div class="controls">
        <code>GET /api/users/{{ userId }}</code>
        <button v-if="state !== 'fallback'" @click="play" :aria-disabled="state === 'loading'">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path :d="state === 'playing' ? 'M3 2h3v12H3zM10 2h3v12h-3z' : 'M3 1v14l11-7z'" />
          </svg>
          {{ ({static:'Play in 3D', loading:'Loading…', playing:'Pause', paused:'Resume', done:'Replay'})[state] }}
        </button>
        <span v-else role="status">Static view</span>
      </div>
      <div class="board" aria-hidden="true">
        <img v-show="['static','loading','fallback'].includes(state)" loading="lazy" src="/request-path.svg" width="720" height="240" alt="">
        <svg v-if="denied && ['static','loading','fallback'].includes(state)" class="reject" viewBox="0 0 720 240">
          <path d="M315 58 360 40 405 58v23q0 43-45 68-45-25-45-68Z" fill="#432820" stroke="#ffbe96" stroke-width="3"/>
          <path d="M343 74l34 34m0-34-34 34" stroke="#ffbe96" stroke-width="7" stroke-linecap="round"/>
        </svg>
        <canvas ref="canvas" :class="{ active: ['playing','paused','done'].includes(state) }" @webglcontextlost.prevent="fallback" />
      </div>
      <div class="labels" aria-hidden="true">
        <span :class="{ lit: stage === 1 }">Request</span>
        <span :class="{ lit: stage === 2 }">Guard</span>
        <span :class="{ lit: stage === 3 }">{{ denied ? '401' : '200 JSON' }}</span>
      </div>
      <div class="result">
        <button :aria-pressed="denied" @click="toggle" :disabled="state === 'loading'">Anonymous</button>
        <span aria-live="polite">{{ denied ? '401 · auth stops the request' : '200 · auth calls next()' }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.walkthrough { border-block-start: 1px solid #2a373a; padding: clamp(56px,7vw,110px) 0; display: grid; grid-template-columns: 36fr 58fr; gap: 6%; align-items: center; }
h2 { font: 700 clamp(34px,3.4vw,50px)/1.08 var(--font-body); letter-spacing: -.04em; }
p { color: #bfcbce; margin: 20px 0; }
code, .labels { font: 500 14px/1.6 var(--font-mono); }
pre { margin-bottom: 22px; line-height: 1.6; }
pre span, button, a, .lit { color: var(--brand-light); }
.diagram { background: #0a1418; border: 1px solid #2a4246; border-radius: 16px; overflow: hidden; }
.controls,.result,button,.labels { display: flex; align-items: center; }
.controls,.result { justify-content: space-between; padding: 12px 4%; gap: 8px; flex-wrap: wrap; }
.controls { border-bottom: 1px solid #233439; }
button { gap: 8px; min-height: 40px; padding: 6px 12px; border: 1px solid #37706b; border-radius: 6px; font-size: 14px; font-weight: 600; }
button:hover { background: #153431; }
.board { position: relative; aspect-ratio: 3; background: radial-gradient(ellipse at 50% 65%,#103336,transparent 68%); }
canvas,img,.reject { position: absolute; inset: 0; width: 100%; height: 100%; }
canvas:not(.active) { visibility: hidden; }
.labels { color: #c1d0d6; padding-bottom: 18px; }
.labels span { text-align: center; flex: 1; }
.result { border-top: 1px solid #233439; font-size: 14px; }
.result button::before { content: ''; border: 1px solid currentColor; width: 11px; height: 11px; border-radius: 2px; }
.denied .result button::before { background: currentColor; }
.denied .result, .denied .labels span:last-child { color: #ffbe96; }
@media (max-width:930px) {
  .walkthrough { max-width: 600px; margin: auto; grid-template-columns: 1fr; gap: 28px; padding: 46px 0; }
}
@media (max-width:520px) {
  .result, .labels, .controls code, button { font-size: 12px; }
  button { padding-inline: 8px; }
  .result, .controls { padding-inline: 10px; }
}
</style>
