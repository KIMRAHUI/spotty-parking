import { createFurBall, type FurMode } from '../src/lib/furBall'
const row = document.getElementById('row')!
const make = (level: number, mode: FurMode) => { const c = document.createElement('canvas'); c.width = c.height = 260; c.style.width = c.style.height = '260px'; row.appendChild(c); const f = createFurBall(c, { reducedMotion: false }); f.setMode(mode); f.setLevel(level) }
make(0, 'idle'); make(0.9, 'listening')
setTimeout(() => ((window as unknown as Record<string, boolean>).done = true), 2500)
