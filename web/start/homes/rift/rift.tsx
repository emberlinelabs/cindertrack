import { useEffect, useRef } from 'react';
import type { GroundProps, Heat } from '../living.ts';
import { firesOn, openMoving, writingIn } from '../moving.ts';
import './rift.css';
import '../asleep.css';

/** How long it takes to open from the mark out to the edges of the page. */
const openingTime = 1300;
/** The seams drift too slowly for 60 pictures a second to show. */
const gap = 30;
/** How hot the seams burn; while somebody waits they breathe around that, slowly enough that the page never throbs. */
const levels: Record<Heat, number> = { rests: 0.3, works: 0.85, asks: 0.55 };
/** Drawn so much less finely than the screen is: the seams are soft light. */
const detail = 0.5;
/** A large screen costs no more than a laptop. */
const mostPixels = 600_000;

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

// A slab of drifting plates whose edges (F2 - F1 of a warped Voronoi) glow; the light flows along them, gathers at
// the mark and under the pointer, rises with the heat, and opens from the mark through `u_reveal`.
const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 u_res;
uniform float u_time;
uniform float u_heat;
uniform float u_typing;
uniform vec3 u_pointer;
uniform float u_reveal;
uniform float u_reach;
uniform vec2 u_origin;
uniform vec4 u_calm;
uniform vec3 u_glow;
uniform vec3 u_hot;
uniform float u_dark;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

vec2 hash2(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// The cell of the plate the last seam() call landed on.
vec2 plateCell;

float seam(vec2 p, float t) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = 0.5 + 0.42 * sin(t + 6.2831 * hash2(cell + g));
      float d = length(g + o - f);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        plateCell = cell + g;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return d2 - d1;
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  float unit = min(u_res.x, u_res.y);
  vec2 p = (frag - 0.5 * u_res) / unit;
  float t = u_time;

  vec2 warp = vec2(noise(p * 2.3 + t * 0.04), noise(p * 2.3 + 17.0 - t * 0.04)) - 0.5;
  vec2 q = p * 3.4 + warp * 0.85;
  float e = seam(q, t * 0.15);
  float tone = hash(plateCell + 3.7);
  // A light slab gets finer seams: on cream a wide soft line reads as blur, not as a crack.
  float crack = 1.0 - smoothstep(0.0, mix(0.022, 0.04, u_dark), e);
  float halo = exp(-e * 12.0);

  float flow = noise(q * 1.6 + vec2(t * 0.45, -t * 0.25));
  flow = 0.35 + 1.1 * flow * flow;

  // The rift is brightest where it opened and fades out across the slab; fine fractures split the plates near the mark.
  float toMark = length(frag - u_origin) / unit;
  float focus = exp(-toMark * 1.15);
  float fine = (1.0 - smoothstep(0.0, 0.035, seam(q * 2.3 + 5.0, t * 0.11))) * focus;
  float lamp = u_pointer.z * exp(-length(frag - u_pointer.xy) / unit * 4.0);
  float heat = 0.35 + 0.75 * u_heat + 0.45 * u_typing;

  // u_reach is the farthest corner from the mark, so the front slows down inside the column, not past its edges.
  float reach = u_reveal * (u_reach + 0.1);
  float open = 1.0 - smoothstep(reach - 0.15, reach, toMark);
  float front = exp(-abs(toMark - reach) * 12.0) * (1.0 - u_reveal);

  vec2 calmUv = (frag - u_calm.xy) / max(u_calm.zw, vec2(1.0));
  float calm = smoothstep(-0.12, 0.08, calmUv.x) * (1.0 - smoothstep(0.92, 1.12, calmUv.x))
    * smoothstep(-0.35, 0.1, calmUv.y) * (1.0 - smoothstep(0.9, 1.35, calmUv.y));
  float edge = smoothstep(0.0, 0.16, frag.y / u_res.y) * (1.0 - smoothstep(0.9, 1.0, frag.y / u_res.y));

  // On a light slab the halo reads as a wash, so it stays faint there and the seams stay crisp.
  float light = (crack * flow + fine * flow * 0.5 + halo * mix(0.07, 0.22, u_dark)) * heat * (0.18 + focus * 0.95 + lamp * 1.4);
  light = light * open * (1.0 - 0.8 * calm) * edge + front * (crack + halo * 0.6) * 1.8 * edge * (1.0 - 0.5 * calm);

  vec3 color = mix(u_hot, u_glow, smoothstep(0.3, 1.0, light));
  color = mix(color, vec3(1.0, 0.95, 0.85), smoothstep(1.3, 2.2, light) * u_dark);
  float alpha = clamp(light * mix(0.55, 0.95, u_dark), 0.0, 1.0);
  // The slab under the light: every plate a shade lighter or darker than the page, sunk towards its seams, and gone behind
  // the name of the project.
  float slab = ((tone - 0.45) * mix(0.035, 0.075, u_dark) - 0.05 * u_dark * (1.0 - smoothstep(0.0, 0.16, e))) * open * edge * (1.0 - calm);
  vec4 plate = vec4(vec3(max(slab, 0.0)), abs(slab));
  gl_FragColor = vec4(color * alpha, alpha) + plate * (1.0 - alpha);
}
`;

/** Compiles and links the rift's two shaders; null when the GPU refuses either, so the caller keeps the CSS glow. */
function createRiftProgram(gl: WebGLRenderingContext): WebGLProgram | null {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    if (import.meta.env.DEV) console.warn('The rift:', gl.getShaderInfoLog(shader));
    return null;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/**
 * A slab whose seams carry molten light: it follows the pointer, the box and the chats at work, and cracks open from the
 * name of the project on the first one of a page load. Where there are no graphics a still glow stays.
 */
export function Rift({ heat, opens }: GroundProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const heatNow = useRef(heat);
  const drawOnce = useRef<(() => void) | null>(null);

  useEffect(() => {
    heatNow.current = heat;
    drawOnce.current?.();
  }, [heat]);

  useEffect(() => {
    const root = rootRef.current!;
    const home = root.closest<HTMLElement>('.home')!;
    // One that gave its graphics back cannot be used again: each opening has its own.
    const canvas = document.createElement('canvas');
    canvas.className = 'rift-canvas';
    canvas.dataset.once = '';
    hostRef.current!.replaceChildren(canvas);
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    const program = gl && createRiftProgram(gl);
    if (!gl || !program) {
      // It counts among the few a browser keeps alive, also when nothing is drawn in it.
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return () => canvas.remove();
    }

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    // One triangle over all of it.
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.clearColor(0, 0, 0, 0);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const at = {
      res: uniform('u_res'), time: uniform('u_time'), heat: uniform('u_heat'), typing: uniform('u_typing'), pointer: uniform('u_pointer'), reveal: uniform('u_reveal'),
      reach: uniform('u_reach'), origin: uniform('u_origin'), calm: uniform('u_calm'), glow: uniform('u_glow'), hot: uniform('u_hot'), dark: uniform('u_dark'),
    };

    let fires = firesOn(home);
    // What the picture is at now, on its way to what it should be; the pointer in CSS pixels from the corner of the page.
    const live = { time: 0, heat: levels[heatNow.current], typing: 0, lamp: 0, x: 0, y: 0 };
    const pointer = { x: 0, y: 0, lamp: 0 };
    const openedAt = performance.now();
    let before = openedAt;

    const draw = (now: number) => {
      const isStill = moving.isLess();
      const passed = Math.min(0.05, Math.max(0, (now - before) / 1000));
      before = now;
      const ease = (rate: number) => 1 - Math.exp(-passed * rate);
      const typing = writingIn(home);
      const level = levels[heatNow.current] + (heatNow.current === 'asks' && !isStill ? 0.15 * Math.cos((now / 2000) * 2 * Math.PI) : 0);
      if (isStill) Object.assign(live, { heat: level, typing, lamp: 0 });
      else {
        live.heat += (level - live.heat) * ease(4);
        // Heats fast and cools slowly.
        live.typing += (typing - live.typing) * ease(typing > live.typing ? 7 : 1.8);
        live.lamp += (pointer.lamp - live.lamp) * ease(3);
        live.x += (pointer.x - live.x) * ease(6);
        live.y += (pointer.y - live.y) * ease(6);
        // The hotter the seams, the faster they flow; it begins anew before the clock of the shader gets too coarse.
        live.time = (live.time + passed * (0.5 + live.heat * 0.8 + live.typing * 0.7)) % 1000;
      }
      // The cracks shoot from the name of the project and slow down towards the edges.
      const reveal = isStill || !opens ? 1 : 1 - (1 - Math.min(1, (now - openedAt) / openingTime)) ** 3;

      const box = canvas.getBoundingClientRect();
      let scale = Math.min(devicePixelRatio || 1, 2) * detail;
      const pixels = box.width * box.height * scale * scale;
      if (pixels > mostPixels) scale *= Math.sqrt(mostPixels / pixels);
      const [width, height] = [Math.max(1, Math.round(box.width * scale)), Math.max(1, Math.round(box.height * scale))];
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      const calm = (home.querySelector('.home-hello h1 > *') ?? home.querySelector('.home-hello h1'))?.getBoundingClientRect();

      gl.viewport(0, 0, width, height);
      gl.uniform2f(at.res, width, height);
      gl.uniform1f(at.time, isStill ? 7.5 : live.time);
      gl.uniform1f(at.heat, live.heat);
      gl.uniform1f(at.typing, live.typing);
      gl.uniform3f(at.pointer, live.x * scale, (box.height - live.y) * scale, live.lamp);
      gl.uniform1f(at.reveal, reveal);
      const x = calm ? (calm.left + calm.width / 2 - box.left) * scale : width / 2;
      const y = calm ? (box.bottom - calm.top - calm.height / 2) * scale : height * 0.62;
      gl.uniform2f(at.origin, x, y);
      gl.uniform1f(at.reach, Math.max(Math.hypot(x, y), Math.hypot(width - x, y), Math.hypot(x, height - y), Math.hypot(width - x, height - y)) / Math.min(width, height));
      if (calm) gl.uniform4f(at.calm, (calm.left - box.left) * scale, (box.bottom - calm.bottom) * scale, calm.width * scale, calm.height * scale);
      else gl.uniform4f(at.calm, -1e4, -1e4, 1, 1);
      gl.uniform3f(at.glow, ...fires.glow);
      gl.uniform3f(at.hot, ...fires.hot);
      gl.uniform1f(at.dark, home.hasAttribute('data-night') ? 1 : 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const moving = openMoving({
      home, seen: canvas, draw, gapAt: (now) => (opens && now - openedAt < openingTime ? 0 : gap),
      changed: () => { fires = firesOn(home); moving.drawOnce(); },
    });
    drawOnce.current = moving.drawOnce;
    const over = new AbortController();
    const { signal } = over;
    home.addEventListener('pointermove', ({ clientX, clientY }) => {
      const area = home.getBoundingClientRect();
      Object.assign(pointer, { x: clientX - area.left, y: clientY - area.top, lamp: 1 });
      // The lamp lights where the pointer comes in; it does not slide over from where it went out.
      if (live.lamp < 0.05) Object.assign(live, { x: pointer.x, y: pointer.y });
    }, { signal, passive: true });
    home.addEventListener('pointerleave', () => { pointer.lamp = 0; }, { signal });
    // The focus leaves before the next one has it: a still picture is drawn when it has settled.
    for (const what of ['focusin', 'focusout', 'input']) home.addEventListener(what, () => setTimeout(moving.drawOnce), { signal });
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      moving.lose();
      root.removeAttribute('data-webgl');
    }, { signal });
    const sizes = new ResizeObserver(moving.drawOnce);
    sizes.observe(canvas);
    root.setAttribute('data-webgl', '');
    draw(performance.now());
    moving.resume();
    return () => {
      over.abort();
      drawOnce.current = null;
      moving.end();
      sizes.disconnect();
      root.removeAttribute('data-webgl');
      // At once: each new chat opens this page again, and a browser keeps few of them alive.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    };
  }, [opens]);

  return (
    <div className="rift" ref={rootRef} data-opening={opens || undefined}>
      <div className="rift-glow" />
      <div ref={hostRef} />
    </div>
  );
}
