<script setup>
import { ref } from 'vue'

const id = defineModel({ default: '42' })
const installCmd = 'bun add bunway@2'
const feedback = ref('Copy')
async function copyInstall() {
  try {
    await navigator.clipboard.writeText(installCmd)
    feedback.value = 'Copied'
  } catch {
    feedback.value = 'Select text to copy'
  }
}
</script>

<template>
  <section class="hero">
    <div>
      <h1>Express-style <br>routing <em>on Bun.</em></h1>
      <p>Build an API with typed route parameters, familiar middleware and zero runtime dependencies.</p>
      <div class="actions">
        <a class="start" href="/guide/getting-started">Build your first API →</a>
        <a href="/guide/express-migration">Move from Express</a>
      </div>
      <div class="install">
        <code>{{ installCmd }}</code>
        <button @click="copyInstall" aria-live="polite">{{ feedback }}</button>
      </div>
      <a class="version" href="/guide/upgrade">bunWay 2.0.0 · Bun ≥ 1.4.0 · Upgrade</a>
    </div>
    <div class="editor">
      <div class="bar"><span>server.ts</span><span>TypeScript</span></div>
      <pre><code><b>import</b> bunway <b>from</b> <i>'bunway'</i>

<b>const</b> app = bunway()

app.<strong>get</strong>(<i>'/users/:id'</i>, (req, res) => {
  res.<strong>json</strong>({ id: req.params.id })
})

app.<strong>listen</strong>(3000)</code></pre>
      <div class="trace">
        <label>GET /users/<select v-model="id" aria-label="Example user ID">
          <option>42</option><option>17</option><option>91</option>
        </select></label>
        <svg viewBox="0 0 110 36" aria-hidden="true">
          <path d="M0 6H28C55 6 55 30 82 30H108m-6-6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2"/>
          <circle cx="55" cy="18" r="5" fill="currentColor"/>
        </svg>
        <output aria-live="polite">{ "id": "{{ id }}" }</output>
      </div>
      <div class="bar"><span>Change the ID to preview JSON</span><em>200 OK</em></div>
    </div>
  </section>
</template>

<style scoped>
.hero {
  display: grid; grid-template-columns: 1fr 1fr; align-items: center;
  gap: 5%; padding: clamp(48px, 5vw, 74px) 0;
}
.version, .install, .editor { font: 500 14px/1.65 var(--font-mono); }
.version { display: inline-block; margin-top: 14px; font-size: 13px; }
.version, em, i { font-style: normal; color: var(--brand-light); }
h1 { font: 700 clamp(44px, 5vw, 68px)/1.02 var(--font-display); letter-spacing: -.04em; margin: 0 0 24px; }
p { max-width: 42ch; color: #bfcbce; font-size: clamp(17px, 1.42vw, 20px); line-height: 1.6; }
.actions, .install, .bar, .trace { display: flex; align-items: center; }
.actions { gap: 16px 24px; flex-wrap: wrap; margin: 32px 0 22px; font-size: 15px; font-weight: 600; }
.start { background: var(--brand-light); color: #05211f; padding: 12px 18px; border-radius: 7px; }
.start:hover { background: #98f6ea; }
.install { gap: 14px; flex-wrap: wrap; }
.install code { user-select: all; }
.install::before { content: '$'; color: var(--brand); }
.install button { color: #b7c5ca; border-left: 1px solid var(--border-strong); padding: 6px 14px; }
.editor { min-width: 0; background: #0b1013; border: 1px solid #304245; border-radius: 16px; }
.bar, .trace { justify-content: space-between; padding: 14px 5%; font-size: 12px; color: #a8babb; }
.bar:first-child { border-bottom: 1px solid var(--border-mid); }
.bar:first-child span:first-child::before { content: 'TS'; color: #8bcaff; margin-right: 12px; }
pre { padding: 5%; overflow: auto; line-height: 1.8; color: #e0e8ee; }
b { color: #c9a7ff; }
strong { color: #91caff; }
.trace { background: radial-gradient(#1a3838 1px, transparent 1px) 0 0/10px 10px, #091918; color: #fff; font-size: 14px; padding-block: 26px; border-block: 1px solid #203736; }
svg { width: 21%; color: var(--brand); }
select { appearance: auto; cursor: pointer; background: #123b38; border: 1px solid var(--brand); color: white; border-radius: 5px; padding: 6px; }
@media(max-width: 930px) {
  .hero { grid-template-columns: 1fr; gap: 40px; max-width: 600px; margin: auto; }
  h1 { font-size: clamp(34px, 10.2vw, 66px); }
}
@media(max-width: 520px) {
  .hero { padding-block: 28px 38px; gap: 24px; }

  .actions { margin: 22px 0 14px; gap: 16px; font-size: 14px; }
  .start { padding: 12px; }
  .editor, .trace { font-size: clamp(11px, 3.2vw, 14px); }
  pre code { font-size: inherit; white-space: pre-wrap; }
  pre { padding: 14px 10px; line-height: 1.55; }
  .bar { font-size: 11px; }
  .version { font-size: 12px; margin-top: 8px; }
  svg { width: 14%; }
}
</style>
