<script setup>
import { ref } from 'vue'
import RequestPath from './RequestPath.vue'
import HeroSection from './HeroSection.vue'

import RouteLab from './RouteLab.vue'
const recipes = [
  ['Parse JSON', 'json()', '/middleware/body-parsing', 'Make a JSON request body available as req.body.'],
  ['Verify tokens', 'jwt({ secret })', '/middleware/auth', 'Check a signed token before a protected route.'],
  [
    'Limit requests',
    'rateLimit({ windowMs: 60000, limit: 100 })',
    '/middleware/rate-limit',
    'Apply a request limit over a one-minute window.',
  ],
  [
    'Measure latency',
    'serverTiming()',
    '/middleware/server-timing',
    'Expose timing information in the Server-Timing header.',
  ],
]
const active = ref(0)
const id = ref('42')
</script>

<template>
  <main class="landing" id="VPContent" tabindex="-1">
    <HeroSection />
    <RouteLab v-model="id" />
    <RequestPath id="guard" :user-id="id" />
    <section class="stack">
      <div>
        <h2>Add middleware.</h2>
        <p>Register each handler before the routes that need it.</p>
        <div class="recipes">
          <button
            v-for="(recipe, i) in recipes"
            :key="recipe[0]"
            :aria-pressed="active === i"
            @click="active = i"
          >
            {{ recipe[0] }}<span aria-hidden="true">↗</span>
          </button>
        </div>
      </div>
      <div class="snippet" aria-live="polite">
        <code>app.<b>use</b>({{ recipes[active][1] }})</code>
        <p>{{ recipes[active][3] }}</p>
        <a :href="recipes[active][2]">Read the guide →</a>
      </div>
      <div class="browse">
        <a href="/middleware/">Browse all 31 entries →</a
        ><a href="/api/" target="_blank" rel="noopener">API reference ↗</a>
      </div>
    </section>
    <section class="migration">
      <div>
        <h2>Coming from Express?</h2>
        <p>
          Try one difference. Send a request to a known path with the wrong method. bunWay returns 405 by
          default and 404 in Express mode.
        </p>
        <a href="/guide/express-migration">See the migration diff →</a>
      </div>
      <div class="comparison">
        <p>Core checks matching Express 5 on Bun 1.5.0</p>
        <div class="meter">Default <b>35 / 40</b></div>
        <div class="meter full">Express mode <b>40 / 40</b></div>
        <a href="/guide/compatibility">Package tests and limits →</a>
      </div>
    </section>
    <section class="bench">
      <h2>How fast is a route?</h2>
      <p>
        Median requests per second on Apple silicon with Bun 1.5.0, 32 concurrent connections and eight
        rounds. Shared Linux results varied.
      </p>
      <div class="metrics">
        <div
          v-for="row in [
            ['Dynamic routes', '78,164', '+48.8%'],
            ['JSON', '81,502', '+2.0%'],
            ['10 middleware', '81,122', '+4.6%'],
          ]"
          :key="row[0]"
        >
          {{ row[0] }}<strong>{{ row[1] }}</strong
          ><code>{{ row[2] }}</code>
        </div>
      </div>
      <p>
        Change compares the 2.0.0 candidate <code>98a7963</code> with earlier PR build <code>6bee92a</code>.
        The guide lists npm 1.1.0 separately.
      </p>
      <div class="browse">
        <a href="/guide/performance">Read the methodology →</a
        ><a href="/benchmarks/bunway-2.0.0.csv" download>Download CSV ↓</a>
      </div>
    </section>
    <section class="end">
      <h2>Ready to build?</h2>
      <a href="/guide/getting-started">Open the quickstart →</a>
    </section>
  </main>
  <footer class="landing-footer">
    <div class="footer-inner">
      <div class="footer-brand">
        <a href="/" class="footer-logo">bunWay</a>
        <p class="footer-tagline">Express-style routing on Bun.</p>
      </div>

      <div class="footer-nav">
        <div class="footer-col">
          <p class="footer-col-title">Documentation</p>
          <a href="/guide/getting-started">Getting Started</a>
          <a href="/guide/upgrade">Upgrade to 2.0.0 · Bun 1.4.0+</a>
          <a href="/guide/performance">Performance benchmarks</a>
          <a href="/guide/express-migration">Coming from Express</a>
          <a href="/middleware/">Middleware</a>
          <a href="/guide/websockets">WebSockets</a>
        </div>
        <div class="footer-col">
          <p class="footer-col-title">Project</p>
          <a href="https://github.com/JointOps/bunway" target="_blank">GitHub</a>
          <a href="https://npmjs.com/package/bunway" target="_blank">npm</a>
          <a href="https://github.com/JointOps/bunway/releases" target="_blank">Changelog</a>
          <a href="/community/build-together">Contribute</a>
        </div>
      </div>
    </div>

    <div class="footer-bottom">
      <p>MIT License · Built by <a href="https://jointops.dev" target="_blank">JointOps</a></p>
      <div class="footer-socials">
        <a href="https://x.com/JointOps_" target="_blank" aria-label="Twitter" class="footer-social">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
            />
          </svg>
        </a>
        <a
          href="https://github.com/JointOps/bunway"
          target="_blank"
          aria-label="GitHub"
          class="footer-social"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"
            />
          </svg>
        </a>
        <a href="https://discord.gg/fTF4qjaMFT" target="_blank" aria-label="Discord" class="footer-social">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189z"
            />
          </svg>
        </a>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.landing {
  --mint: #69f4d5;
  max-width: 1600px;
  margin: auto;
  padding: 0 clamp(20px, 6vw, 100px);
  color: #f3f6f4;
  overflow: clip;
  font: 450 17px/1.65 var(--font-body);
}
.landing :deep(section) {
  scroll-margin-top: 82px;
}
.landing :deep(h2) {
  font: 760 clamp(36px, 4vw, 66px)/1.04 var(--font-body);
  letter-spacing: -0.04em;
  text-wrap: balance;
}
.stack,
.migration,
.bench,
.end {
  border-top: 1px solid #283534;
  padding: clamp(62px, 8vw, 124px) 0;
}
.stack,
.migration,
.end {
  display: grid;
  grid-template-columns: 1fr 1fr;
  column-gap: 9%;
  align-items: center;
}
.landing a {
  color: var(--mint);
  font-size: 16px;
  font-weight: 550;
}
.landing a:hover {
  text-decoration: underline;
  text-underline-offset: 5px;
}
.landing p {
  max-width: 46ch;
  margin: 22px 0;
  color: #bbc7c6;
}
.recipes {
  display: flex;
  flex-direction: column;
}
.recipes button,
.browse,
.meter {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: center;
}
.recipes button {
  border-top: 1px solid #283534;
  padding: 14px 0;
  color: #b7c2c2;
}
.recipes button[aria-pressed='true'],
.recipes button:hover,
.snippet b,
.metrics code {
  color: var(--mint);
}
.recipes button span {
  opacity: 0;
}
.recipes button[aria-pressed='true'] span {
  opacity: 1;
}
.browse {
  grid-column: 1/-1;
  flex-wrap: wrap;
  margin-top: 35px;
}
.snippet {
  background: radial-gradient(ellipse at top right, #11312f, transparent 67%), #0e1415;
  padding: clamp(25px, 4vw, 70px);
  border-radius: 14px;
}
.snippet code {
  font: 500 clamp(17px, 1.75vw, 28px)/1.6 var(--font-mono);
  overflow-wrap: anywhere;
}
.snippet p {
  min-height: 3.5em;
}
.meter {
  padding: 18px 0;
  font-family: var(--font-mono);
}
.meter b {
  font-weight: 500;
}
.meter:before {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 7px;
  background: linear-gradient(90deg, var(--mint) 87.5%, #293637 87.5%);
}
.meter {
  position: relative;
  margin-bottom: 22px;
}
.full:before {
  background: var(--mint);
}
.bench p {
  max-width: 74ch;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3vw;
  margin: 50px 0;
}
.metrics div {
  border-top: 1px solid #3a504d;
  padding-top: 24px;
}
.metrics strong {
  display: block;
  font: 650 clamp(54px, 6vw, 100px)/1.35 var(--font-body);
  letter-spacing: -0.05em;
}
.end a {
  justify-self: end;
  font-size: clamp(20px, 2.3vw, 36px);
}
@media (max-width: 930px) {
  .stack,
  .migration,
  .end {
    grid-template-columns: 1fr;
    row-gap: 28px;
  }
  .end a {
    justify-self: start;
  }
  .landing {
    font-size: 16px;
  }
  .browse {
    margin-top: 14px;
  }
}
@media (max-width: 670px) {
  .metrics {
    grid-template-columns: 1fr;
    margin: 28px 0;
  }
  .metrics div {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: end;
    padding-top: 14px;
  }
  .metrics strong {
    grid-row: 2;
    font-size: 43px;
  }
  .metrics code {
    grid-row: 2;
    align-self: center;
  }
  .landing a {
    font-size: 14px;
  }
}
.landing-footer {
  position: relative;
  z-index: 3;
  background: var(--bg-inset);
  border-top: 1px solid var(--border);
  padding: var(--space-12) var(--space-6) var(--space-6);
}

.footer-inner {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: var(--space-12);
  max-width: 1080px;
  margin: 0 auto var(--space-8);
  align-items: start;
}

.footer-brand {
  max-width: 260px;
}

.footer-logo {
  font-family: var(--font-body);
  font-size: var(--text-lg);
  font-weight: 700;
  letter-spacing: var(--ls-snug);
  color: var(--text-1);
  text-decoration: none;
  display: block;
  margin-bottom: var(--space-2);
  transition: color var(--dur-fast) ease;
}

.footer-logo:hover {
  color: var(--brand);
}

.footer-tagline {
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-3);
  line-height: var(--lh-relaxed);
  margin: 0;
}

.footer-nav {
  display: flex;
  gap: var(--space-12);
}

.footer-col {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.footer-col-title {
  font-family: var(--font-body);
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: var(--ls-wider);
  color: var(--text-3);
  margin: 0 0 var(--space-2);
}

.footer-col a {
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-3);
  text-decoration: none;
  transition: color var(--dur-fast) ease;
}

.footer-col a:hover {
  color: var(--text-1);
}

.footer-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  max-width: 1080px;
  margin: 0 auto;
  padding-top: var(--space-5);
  border-top: 1px solid var(--border);
}

.footer-bottom p {
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-4);
  margin: 0;
}

.footer-bottom p a {
  color: var(--text-3);
  text-decoration: none;
  transition: color var(--dur-fast) ease;
}

.footer-bottom p a {
  text-decoration: underline;
}
.footer-bottom p a:hover {
  color: var(--brand);
}

.footer-socials {
  display: flex;
  gap: var(--space-1);
}

.footer-social {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--r-xs);
  color: var(--text-4);
  transition:
    color var(--dur-fast) ease,
    background var(--dur-fast) ease;
}

.footer-social:hover {
  color: var(--text-2);
  background: rgba(255, 255, 255, 0.06);
}
@media (max-width: 760px) {
  .footer-inner {
    grid-template-columns: 1fr;
    gap: 24px;
  }
  .footer-nav,
  .footer-bottom {
    flex-wrap: wrap;
    gap: 24px;
  }
}
</style>
