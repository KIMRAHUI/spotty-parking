import * as THREE from 'three'

/**
 * 코드로 그리는 털공 (셸 텍스처링).
 * 구를 여러 겹(셸) 겹쳐 그리고, 겹마다 털 단면만 남기고 나머지는 버린다(discard).
 * 투명 정렬 문제가 없고, 털 길이·색·흔들림을 실시간으로 바꿀 수 있다.
 *
 * 사용:
 *   const fur = createFurBall(canvas)
 *   fur.setLevel(0.6)            // 0~1, 마이크 소리 크기나 말하기 pulse
 *   fur.setMode('listening')
 *   fur.dispose()
 */
export type FurMode = 'idle' | 'listening' | 'thinking' | 'speaking'

export interface FurBall {
  setLevel: (level: number) => void
  setMode: (mode: FurMode) => void
  resize: (px: number) => void
  dispose: () => void
}

export interface FurOptions {
  shells?: number // 겹 수 (많을수록 폭신, 무거움)
  density?: number // 털 촘촘함
  furLength?: number // 털 길이 (반지름 대비)
  rootColor?: string
  tipColor?: string
  reducedMotion?: boolean
}

const vertex = /* glsl */ `
  attribute float aShell;
  uniform float uLength;
  uniform float uTime;
  uniform float uLevel;
  varying vec3 vNormal;
  varying vec3 vDir;
  varying float vShell;
  void main() {
    vShell = aShell;
    vDir = normalize(position);
    float h = aShell;
    vec3 p = position + normal * h * uLength * (1.0 + uLevel * 0.35);
    // 아래로 처지는 무게 + 소리에 따라 살랑임 (끝으로 갈수록 크게)
    float sway = sin(uTime * 2.3 + position.y * 4.0 + position.x * 3.0) * (0.015 + uLevel * 0.05);
    p += vec3(sway, -0.04, sway * 0.6) * h * h;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`

const fragment = /* glsl */ `
  uniform float uDensity;
  uniform vec3 uRoot;
  uniform vec3 uTip;
  varying vec3 vNormal;
  varying vec3 vDir;
  varying float vShell;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  void main() {
    float h = vShell;
    // 축과 어긋나게 돌린 3D 격자 → 십자선·동심원 무늬 제거
    const mat3 R = mat3(0.80, 0.36, -0.48, -0.60, 0.48, -0.64, 0.0, 0.80, 0.60);
    vec3 q = R * vDir * uDensity;
    vec3 cell = floor(q);
    vec3 jitter = vec3(hash(cell), hash(cell + 17.0), hash(cell + 31.0)) - 0.5;
    vec3 f = fract(q) - 0.5 - jitter * 0.5;
    vec3 rd = R * vDir;
    f -= dot(f, rd) * rd;                                     // 표면 방향 성분만 남김
    float strandHeight = 0.55 + 0.45 * hash(cell + 7.0);      // 털마다 길이가 다름
    float d = length(f);
    float radius = 0.62 * (1.0 - h / strandHeight);           // 끝으로 갈수록 가늘게
    if (h > 0.0 && (h > strandHeight || d > radius)) discard;
    vec3 col = mix(uRoot, uTip, pow(h, 0.7));
    // 부드러운 조명 + 뿌리 쪽 그늘 + 가장자리 빛
    vec3 n = normalize(vNormal);
    float diff = 0.78 + 0.22 * max(dot(n, normalize(vec3(0.4, 0.8, 0.6))), 0.0);
    float rim = pow(1.0 - max(n.z, 0.0), 2.0) * 0.25;
    col *= diff * (0.78 + 0.22 * h);
    col += rim;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`

export function createFurBall(canvas: HTMLCanvasElement, opts: FurOptions = {}): FurBall {
  const shells = opts.shells ?? 40
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20)
  camera.position.set(0, 0, 6.4)

  const base = new THREE.SphereGeometry(1, 96, 64)
  const geo = new THREE.InstancedBufferGeometry().copy(base as unknown as THREE.InstancedBufferGeometry)
  geo.instanceCount = shells
  geo.setAttribute(
    'aShell',
    new THREE.InstancedBufferAttribute(Float32Array.from({ length: shells }, (_, i) => i / (shells - 1)), 1),
  )

  const uniforms = {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uLength: { value: opts.furLength ?? 0.32 },
    uDensity: { value: opts.density ?? 34 },
    uRoot: { value: new THREE.Color(opts.rootColor ?? '#8dbde9') },
    uTip: { value: new THREE.Color(opts.tipColor ?? '#f7fbff') },
  }
  const mat = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms })
  const ball = new THREE.Mesh(geo, mat)
  ball.frustumCulled = false
  scene.add(ball)

  let mode: FurMode = 'idle'
  let target = 0
  let level = 0
  let scale = 1
  let raf = 0
  const clock = new THREE.Clock()
  const still = opts.reducedMotion ?? window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  const frame = () => {
    const t = clock.getElapsedTime()
    level += (target - level) * 0.18
    const breathe = still ? 0 : Math.sin(t * 1.6) * 0.025
    const want =
      mode === 'listening' ? 1 + level * 0.18 : mode === 'speaking' ? 1 + level * 0.12 : 1 + breathe
    scale += (want - scale) * 0.15
    ball.scale.setScalar(scale)
    const spin = still ? 0 : mode === 'thinking' ? 0.9 : 0.18
    ball.rotation.y += spin * 0.016
    ball.rotation.x = Math.sin(t * 0.4) * 0.12
    uniforms.uTime.value = still ? 0 : t
    uniforms.uLevel.value = level
    renderer.render(scene, camera)
    raf = requestAnimationFrame(frame)
  }

  const onVisibility = () => {
    cancelAnimationFrame(raf)
    if (document.visibilityState === 'visible') raf = requestAnimationFrame(frame)
  }
  document.addEventListener('visibilitychange', onVisibility)

  const resize = (px: number) => {
    renderer.setSize(px, px, false)
    canvas.style.width = canvas.style.height = `${px}px`
  }
  resize(canvas.clientWidth || 220)
  raf = requestAnimationFrame(frame)

  return {
    setLevel: (v) => {
      target = Math.max(0, Math.min(1, v))
    },
    setMode: (m) => {
      mode = m
    },
    resize,
    dispose: () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
      geo.dispose()
      base.dispose()
      mat.dispose()
      renderer.dispose()
    },
  }
}
