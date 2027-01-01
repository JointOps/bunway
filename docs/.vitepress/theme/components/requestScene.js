// This module and Three.js are fetched only when the reader asks to play.
import {
  AmbientLight, BoxGeometry, DirectionalLight, EdgesGeometry,
  ExtrudeGeometry, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, MeshPhongMaterial, OrthographicCamera, Scene, Shape,
  WebGLRenderer
} from 'three'

const teal = 0x67ffe0
const violet = 0xb8acff
const warning = 0xff9963

export function createScene(canvas, context, onStep, onFailure) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  const scene = new Scene()
  const camera = new OrthographicCamera(-360, 360, 120, -120, 1, 2000)
  camera.position.set(0, 500, 866)
  camera.lookAt(0, 0, 0)
  scene.add(new AmbientLight(0xc0eeff, 1.15))
  const key = new DirectionalLight(0xe7ffff, 2.4)
  key.position.set(-4, 8, 5)
  const rim = new DirectionalLight(0x64e9ff, 1.7)
  rim.position.set(3, 1, -3)
  scene.add(key, rim)
  const solid = color => new MeshPhongMaterial({ color, shininess: 42, specular: 0x386067 })
  const light = color => new MeshBasicMaterial({ color })
  const dark = solid(0x102930)
  const rail = solid(0x286569)
  const mint = light(teal)
  const lavender = light(violet)
  const accent = light(teal)
  const glass = solid(0x107567)
  const enamel = solid(0x11524f)
  const card = solid(0x353162)
  const stage = new Group()
  scene.add(stage)
  function block(parent, material, dimensions, position, edge) {
    const geometry = new BoxGeometry(...dimensions)
    const mesh = new Mesh(geometry, material)
    mesh.position.set(...position)
    parent.add(mesh)
    if (edge) outline(mesh, edge)
    return mesh
  }
  function outline(mesh, color) {
    mesh.add(new LineSegments(new EdgesGeometry(mesh.geometry, 24), new LineBasicMaterial({ color })))
  }
  // Twin rails, a signal line and ticks sit beneath three stacked boards.
  for (const z of [-26, 26]) block(stage, rail, [718, 3, 3], [0, -35, z])
  block(stage, mint, [720, 2, 2], [0, -35, 0])
  for (const x of [-120, 120]) {
    for (const offset of [-9, 6]) {
      for (const sign of [-1, 1]) {
        const arrow = block(stage, x > 0 ? accent : mint, [16, 3, 4], [x + offset, -34, 12 * sign])
        arrow.rotation.y = sign * .72
      }
    }
    for (let i = -2; i <= 2; i++) {
      block(stage, rail, [2, 2, 9], [x + i * 12, -35, 38])
    }
  }
  for (const x of [-240, 0, 240]) {
    const base = new Group()
    stage.add(base)
    base.position.x = x
    base.rotation.y = Math.PI / 4
    const strip = x === 240 ? lavender : x === 0 ? accent : mint
    block(base, dark, [119, 14, 119], [0, -47, 0], 0x287578)
    block(base, strip, [105, 6, 105], [0, -36, 0])
    block(base, dark, [119, 17, 119], [0, -23, 0], 0x49afa1)
    block(base, rail, [94, 3, 94], [0, -13, 0], 0x7be5d3)
    block(base, dark, [86, 3, 86], [0, -11, 0])
    for (let i = 0; i < 3; i++) {
      block(base, strip, [6, 3, 2], [24 + i * 9, -23, 60])
    }
  }
  const packet = block(stage, glass, [57, 55, 57], [-240, 33, 0], teal)
  block(packet, mint, [10, 56, 59], [0, 0, 0])
  block(packet, mint, [59, 56, 9], [0, 0, 0])
  const guard = new Group()
  stage.add(guard)
  guard.position.y = 39
  const shape = new Shape()
  shape.moveTo(0, 52)
  shape.lineTo(45, 35)
  shape.bezierCurveTo(45, -8, 48, -25, 0, -54)
  shape.bezierCurveTo(-48, -25, -45, -8, -45, 35)
  shape.closePath()
  const shield = new Mesh(new ExtrudeGeometry(shape, {
    depth: 9, bevelThickness: 3, bevelSize: 3, bevelSegments: 2, curveSegments: 12
  }), enamel)
  outline(shield, teal)
  guard.add(shield)
  const tickA = block(guard, accent, [27, 7, 5], [-13, -4, 15])
  const tickB = block(guard, accent, [48, 7, 5], [10, 4, 15])
  const response = new Group()
  stage.add(response)
  response.position.set(240, 34, 0)
  for (let i = 2; i >= 0; i--) {
    block(response, card, [98, 75, 7], [i * 7, i * 7, -i * 10], violet)
  }
  for (const sign of [-1, 1]) {
    for (const y of [-1, 1]) {
      block(response, lavender, [5, 21, 4], [sign * 25, y * 10, 6])
      block(response, lavender, [13, 5, 4], [sign * 21, y * 22, 6])
    }
    block(response, lavender, [11, 5, 4], [sign * 30, 0, 6])
  }
  block(response, lavender, [8, 8, 4], [0, 0, 6])
  const pulse = block(stage, light(teal), [13, 13, 13], [0, 0, 0])
  const glow = new MeshBasicMaterial({ color: teal, transparent: true, opacity: .18, depthWrite: false })
  block(pulse, glow, [24, 24, 24], [0, 0, 0])

  let elapsed = 0, last = 0, frame = 0, step = 0
  let visible = true, paused = true, disposed = false, denied = false
  const duration = 4200
  function draw() {
    const t = elapsed / duration
    const angle = Math.sin(Math.PI * t)
    const travel = Math.min(1, t * 1.22)
    const status = t === 1 ? 3 : travel < .46 ? 1 : 2
    if (step !== status) onStep(step = status)
    stage.rotation.y = .055 * Math.sin(2 * Math.PI * t)
    packet.rotation.y = .75 + .7 * angle
    packet.position.y = 33 + angle * 9
    guard.rotation.set(-.25, -.28 + .6 * angle, 0)
    guard.position.y = 39 + 8 * Math.sin(Math.PI * travel)
    response.rotation.set(-.21, -.4 + .23 * angle, 0)
    response.position.y = 32 + (denied ? 0 : 11 * Math.max(0, travel * 2 - 1))
    enamel.color.setHex(denied ? 0x682f21 : 0x11524f)
    accent.color.setHex(denied ? warning : teal)
    tickA.position.set(denied ? 0 : -13, denied ? 0 : -4, 15)
    tickB.position.set(denied ? 0 : 10, denied ? 0 : 4, 15)
    tickA.scale.x = denied ? 1.78 : 1
    tickA.rotation.z = -.785
    tickB.rotation.z = .785
    lavender.color.setHex(denied ? 0x696681 : violet)
    pulse.visible = t < 1
    pulse.position.set(-240 + 480 * travel, 1 + 23 * Math.abs(Math.sin(travel * 2 * Math.PI)), 57)
    pulse.rotation.set(t * 4, t * 7, .45)
    const signal = denied && travel >= .5 ? warning : teal
    pulse.material.color.setHex(signal)
    glow.color.setHex(signal)
    renderer.render(scene, camera)
  }
  function tick(now) {
    frame = 0
    if (last && now - last < 32) { frame = requestAnimationFrame(tick); return }
    if (last) elapsed = Math.min(duration, elapsed + now - last)
    last = now
    try { draw() } catch { onFailure(); return }
    if (elapsed < duration) frame = requestAnimationFrame(tick)
  }
  function sync() {
    cancelAnimationFrame(frame)
    last = 0
    if (!paused && visible && !document.hidden && elapsed < duration) frame = requestAnimationFrame(tick)
  }
  function resize() {
    if (!canvas.clientWidth) return
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    if (!disposed && visible && !document.hidden) draw()
  }
  const sizeObserver = new ResizeObserver(resize)
  const viewport = new IntersectionObserver(([entry]) => {
    if (disposed) return
    visible = entry.isIntersecting
    sync()
    if (visible && paused) draw()
  })
  sizeObserver.observe(canvas)
  viewport.observe(canvas)
  document.addEventListener('visibilitychange', sync)
  return {
    play(blocked) {
      denied = blocked
      elapsed = 0
      paused = false
      resize()
      sync()
    },
    pause(value) { paused = value; sync() },
    finish(blocked) { denied = blocked; elapsed = duration; draw() },
    dispose() {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(frame)
      sizeObserver.disconnect()
      viewport.disconnect()
      document.removeEventListener('visibilitychange', sync)
      const materials = new Set()
      scene.traverse(object => {
        object.geometry?.dispose()
        if (object.material) materials.add(object.material)
      })
      materials.forEach(material => material.dispose())
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }
}
