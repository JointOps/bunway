<script setup>
import { ref, onBeforeUnmount } from 'vue'
const install = 'bun add bunway@2'
const feedback = ref('')
let timer
async function copy() {
  try {
    await navigator.clipboard.writeText(install)
    feedback.value = 'Copied'
  } catch {
    feedback.value = 'Select the command to copy'
  }
  clearTimeout(timer)
  timer = setTimeout(() => (feedback.value = ''), 2200)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <section class="hero">
    <div class="intro">
      <a class="release" href="/guide/upgrade"><span />bunWay 2.0.0 <i /> Bun ≥ 1.4.0 <b>↗</b></a>
      <h1>Express-style<br />routing <em>on Bun.</em></h1>
      <p>Build APIs with typed routes, familiar middleware and zero runtime dependencies.</p>
      <div class="actions">
        <a href="/guide/getting-started" class="start">Get started <span>→</span></a>
        <div class="install">
          <code>{{ install }}</code>
          <button @click="copy" aria-label="Copy install command">
            <svg
              viewBox="0 0 24 24"
              width="18"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <rect x="8" y="8" width="12" height="13" rx="2" />
              <path d="M15 5V3H4v13h1" />
            </svg>
          </button>
          <small aria-live="polite">{{ feedback }}</small>
        </div>
      </div>
      <a class="move" href="/guide/express-migration"
        >Moving from Express? <span>See the migration guide ↗</span></a
      >
    </div>
    <div class="machine" aria-hidden="true">
      <img fetchpriority="high" src="/route-stack.svg" width="880" height="800" alt="" />
      <svg class="signal" viewBox="0 0 880 800" fill="none">
        <path
          d="M-50 90L190 216L227 199L364 270M521 278L687 190L738 215L960 99M440 392V535M506 594L801 748M353 601L95 736"
          stroke="#81ffe7"
          stroke-width="1.8"
        />
        <g stroke="#effffb" stroke-width="4">
          <path d="M-50 90L190 216L227 199L364 270" />
          <path d="M521 278L687 190L738 215L960 99" />
          <path d="M440 392V535" />
          <path d="M506 594L801 748" />
          <path d="M353 601L95 736" />
        </g>
      </svg>
    </div>
    <div class="rail">
      <a href="#example"><span>↓</span> Try a route</a>
      <a href="#guard"
        ><svg width="16" height="18" viewBox="0 0 16 18" stroke="currentColor" fill="none" aria-hidden="true">
          <path d="M8 1 15 5V13L8 17 1 13V5Z M1 5 8 9 15 5 M8 9V17" />
        </svg>
        Explore in 3D</a
      >
    </div>
  </section>
</template>

<style scoped>
.hero {
  position: relative;
  display: grid;
  align-items: center;
  min-height: clamp(clamp(640px, 53vw, 855px), calc(95svh - 78px), 900px);
  padding: 84px 0 132px;
  isolation: isolate;
}
.intro {
  position: relative;
  z-index: 1;
  width: max-content;
  max-width: 100%;
}
.release,
.rail a,
.move,
.actions,
.install,
.start {
  display: flex;
  align-items: center;
}
.release {
  width: fit-content;
  gap: 13px;
  font: 500 13px var(--font-mono);
  color: #cfdbd9;
}
.release span {
  width: 7px;
  height: 7px;
  background: var(--mint);
  border-radius: 50%;
  box-shadow: 0 0 12px #42e7c6;
}
.release i {
  height: 12px;
  width: 1px;
  background: #5a6464;
}
.release b {
  color: var(--mint);
}
h1 {
  margin: 34px 0 24px;
  font: 800 clamp(58px, 6.32vw, 102px)/0.99 var(--font-body);
  letter-spacing: -0.042em;
  color: #f5f7f4;
}
em {
  color: var(--mint);
  font-style: normal;
}
p {
  font: 440 clamp(18px, 1.48vw, 23px)/1.53 var(--font-body);
  letter-spacing: -0.018em;
  color: #bfc9c9;
  max-width: 39ch;
}
.actions {
  gap: 14px;
  margin-top: 38px;
  flex-wrap: wrap;
}
.install,
.start {
  height: 56px;
  border-radius: 8px;
}
.start {
  color: #041712;
  background: var(--mint);
  padding: 0 22px;
  gap: 24px;
  font-weight: 700;
  transition: background 0.18s;
}
.start:hover {
  background: #b1ffed;
}
.start span {
  font-size: 24px;
  transition: transform 0.18s;
}
.start:hover span {
  transform: translateX(3px);
}
.install {
  border: 1px solid #354241;
  position: relative;
  background: #0a0f10;
  padding-left: 18px;
  gap: 12px;
}
.install code {
  font: 500 14px var(--font-mono);
  user-select: all;
}
.install code::before {
  content: '$ ';
  color: var(--mint);
}
.install button {
  padding: 15px;
  color: #b2bdbb;
}
.install small {
  position: absolute;
  top: 100%;
  right: 0;
  color: var(--mint);
  font-size: 12px;
}
.move {
  margin-top: 28px;
  font-size: 14px;
  color: #9ba9a9;
  gap: 6px;
  flex-wrap: wrap;
  width: fit-content;
}
.move span {
  color: #e3eeeb;
}
.move:hover span,
.release:hover,
.rail a:hover,
.install button:hover {
  color: var(--mint);
}
.machine {
  position: absolute;
  left: 44%;
  top: 47%;
  width: 65%;
  transform: translateY(-50%);
  pointer-events: none;
  background: radial-gradient(closest-side, #11403b88, transparent);
  mask-image:
    linear-gradient(90deg, transparent, #000 19%, #000 89%, transparent),
    linear-gradient(180deg, transparent, #000 10%, #000 83%, transparent 96%);
  mask-composite: intersect;
}
.machine img {
  width: 100%;
  height: auto;
}
.signal {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.signal path {
  opacity: 0.45;
}
.signal g path {
  opacity: 1;
  stroke-dasharray: 23 470;
  stroke-dashoffset: 150;
  filter: drop-shadow(0 0 5px #44ffe2);
}
@media (prefers-reduced-motion: no-preference) {
  .hero:hover .signal g path {
    animation: packet 3s linear 1;
  }
  .signal g path:nth-child(even) {
    animation-delay: 0.5s;
  }
}
@keyframes packet {
  to {
    stroke-dashoffset: -343;
  }
}
.rail {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  border-bottom: 1px solid #30403e;
  display: flex;
  justify-content: space-between;
  padding: 18px 0;
}
.rail a {
  position: relative;
  font: 500 13px var(--font-mono);
  color: #c4d3cf;
  gap: 11px;
  min-height: 40px;
}
.rail a:last-child {
  background: #070809;
  padding-left: 12px;
}
.rail span,
.rail svg {
  color: var(--mint);
  font-size: 19px;
}
@media (max-width: 1000px) {
  .machine {
    width: 71%;
    left: 43%;
  }
  p {
    max-width: 31ch;
  }
  .actions {
    gap: 8px;
  }
  .start {
    gap: 14px;
    padding: 0 15px;
  }
  .install {
    gap: 0;
  }
}
@media (max-width: 800px) {
  .hero {
    display: block;
    min-height: 0;
    padding: 48px 0 0;
  }
  .machine {
    position: relative;
    left: 50%;
    top: auto;
    transform: translateX(-50%);
    width: min(123%, 560px);
    margin: -3% 0 -6%;
  }
  h1 {
    font-size: clamp(38px, 11.6vw, 75px);
    margin: 25px 0 18px;
  }
  p {
    font-size: 17px;
    max-width: 39ch;
  }
  .actions {
    margin-top: 25px;
  }
  .install,
  .start {
    height: 49px;
  }
  .start {
    font-size: 14px;
    gap: 12px;
  }
  .install {
    padding-left: 11px;
  }
  .install code {
    font-size: 12px;
  }
  .install button {
    padding: 12px;
  }
  .move {
    font-size: 13px;
    margin-top: 20px;
  }
  .rail {
    position: relative;
    padding: 10px 0;
  }
  .rail a {
    font-size: 12px;
  }
  .release {
    font-size: 12px;
  }
}
@media (max-width: 370px) {
  .start {
    padding: 0 9px;
    gap: 4px;
  }
  .install {
    padding-left: 6px;
  }
  .install button {
    padding: 10px;
  }
  .install code {
    font-size: 11px;
  }
}
</style>
