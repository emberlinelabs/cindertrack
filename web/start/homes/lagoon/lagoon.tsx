import { useEffect, useId, useRef, type CSSProperties } from 'react';
import { BrandMark } from '../../../frame/brand.tsx';
import type { GroundProps, Heat } from '../living.ts';
import { openMoving, writingIn } from '../moving.ts';
import { DAY_BIRDS, LEFT_MAIN_FROND, LEFT_SUB_FROND, NIGHT_FIREFLIES, RIGHT_MAIN_FROND } from './data.ts';
import { LAGOON_HORIZON, LAGOON_SEA_SHADER, LAGOON_SKY_SHADER, LAGOON_VERTEX_SHADER } from './shaders.ts';
import './lagoon.css';
import '../asleep.css';

const riseTime = 1200;
/** Between two pictures; and between two of the sky, whose clouds, stars and beacon move too slowly to need more. */
const gap = 30;
const skyGap = 90;
/** How lively the water is. */
const levels: Record<Heat, number> = { rests: 0.25, works: 0.9, asks: 0.55 };
/** Drawn so much less finely than the screen is. */
const detail = 0.72;
/** A large screen costs no more than a laptop. */
const mostPixels = 720_000;

/** The side of the square of noise; the shaders divide by the same number. */
const NOISE_SIZE = 256;
let noiseBytes: Uint8Array<ArrayBuffer> | undefined;

/** The noise texture's bytes, the same on every load so the tuned cloud and star layout never changes. */
function lagoonNoise(): Uint8Array<ArrayBuffer> {
  if (noiseBytes) return noiseBytes;
  noiseBytes = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4);
  let seed = 0x2f6e2b1;
  for (let index = 0; index < noiseBytes.length; index++) {
    // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    noiseBytes[index] = (mixed ^ (mixed >>> 14)) >>> 24;
  }
  return noiseBytes;
}

function FrondShape({
  stem,
  blades,
  gradientId,
  opacity = 1,
}: {
  stem: string;
  blades: readonly string[];
  gradientId: string;
  opacity?: number;
}) {
  return (
    <g opacity={opacity}>
      <g fill={`url(#${gradientId})`}>
        {blades.map((d, index) => (
          <path key={index} d={d} />
        ))}
      </g>
      <path d={stem} fill="none" stroke="var(--lagoon-palm-stem)" strokeWidth="4.2" strokeLinecap="round" />
    </g>
  );
}

/**
 * Compiles and links one of the lagoon's two programs without mid-compile stalls: checks statuses only after
 * `linkProgram`. Returns null when WebGL cannot build it so the caller keeps the CSS fallback.
 */
function createLagoonProgram(gl: WebGLRenderingContext, fragmentSource: string): WebGLProgram | null {
  const vertex = gl.createShader(gl.VERTEX_SHADER);
  const fragment = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;

  gl.shaderSource(vertex, LAGOON_VERTEX_SHADER);
  gl.compileShader(vertex);
  gl.shaderSource(fragment, fragmentSource);
  gl.compileShader(fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  // Both programs read the triangle from slot 0, so it is set up once.
  gl.bindAttribLocation(program, 0, 'a_position');
  gl.linkProgram(program);

  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  if (import.meta.env.DEV) {
    console.warn('The lagoon:', gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment), gl.getProgramInfoLog(program));
  }
  return null;
}

/** A sunlit lagoon by day, and by night a cove of its own with moon, stars, fireflies and light in the water. Where there are no graphics a painted picture of either stays. */
export function Lagoon({ heat, opens }: GroundProps) {
  // Two of them may stand on one page: a new chat and its picture in the settings.
  const ids = useId();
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
    canvas.className = 'lagoon-canvas';
    hostRef.current!.replaceChildren(canvas);
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    const skyProgram = gl && createLagoonProgram(gl, LAGOON_SKY_SHADER);
    const seaProgram = gl && createLagoonProgram(gl, LAGOON_SEA_SHADER);
    if (!gl || !skyProgram || !seaProgram) {
      // It counts among the few a browser keeps alive, also when nothing is drawn in it.
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return () => canvas.remove();
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    // One triangle over all of it.
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Unit 0: the noise both programs read, in smaller and smaller copies, so that far-off water blurs and does not shimmer.
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, NOISE_SIZE, NOISE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, lagoonNoise());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    // Unit 1: the sky as it was drawn last, which the sea copies above the horizon and mirrors below it.
    const skyTexture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, skyTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const skyTarget = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, skyTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, skyTexture, 0);

    const layerOf = (program: WebGLProgram) => {
      const uniform = (name: string) => gl.getUniformLocation(program, name);
      gl.useProgram(program);
      gl.uniform1i(uniform('u_noise'), 0);
      gl.uniform1i(uniform('u_sky'), 1);
      return { program, res: uniform('u_res'), time: uniform('u_time'), dark: uniform('u_dark'), heat: uniform('u_heat'), typing: uniform('u_typing'), reveal: uniform('u_reveal'), pointer: uniform('u_pointer'), wake: uniform('u_wake') };
    };
    const sky = layerOf(skyProgram);
    const sea = layerOf(seaProgram);

    const live = { time: 0, heat: levels[heatNow.current], typing: 0, glow: 0, x: 0, y: 0, wakeX: 0, wakeY: 0 };
    const pointer = { x: 0, y: 0, glow: 0 };
    // Kept by the observer below: no picture has to measure the page.
    const box = { width: canvas.clientWidth, height: canvas.clientHeight };
    const startedAt = performance.now();
    let before = startedAt;
    let typing = 0;
    let skyAt = -Infinity;
    /** Another size, or night instead of day: the sky does not wait its turn. */
    let isSkyOld = true;

    const draw = (now: number) => {
      const isStill = moving.isLess();
      const passed = Math.min(0.05, Math.max(0, (now - before) / 1000));
      before = now;
      const ease = (rate: number) => 1 - Math.exp(-passed * rate);
      let scale = Math.min(devicePixelRatio || 1, 2) * detail;
      const pixels = box.width * box.height * scale * scale;
      if (pixels > mostPixels) scale *= Math.sqrt(mostPixels / pixels);
      const [width, height] = [Math.max(1, Math.round(box.width * scale)), Math.max(1, Math.round(box.height * scale))];
      if (canvas.width !== width || canvas.height !== height) {
        Object.assign(canvas, { width, height });
        // Unit 1 is still the active one: this gives the sky its new size.
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        isSkyOld = true;
      }
      const drawsSky = isSkyOld || isStill || (opens && now - startedAt < riseTime) || now - skyAt >= skyGap;
      if (drawsSky) typing = writingIn(home);
      const level = levels[heatNow.current] + (heatNow.current === 'asks' && !isStill ? 0.16 * Math.cos((now / 2200) * 2 * Math.PI) : 0);
      if (isStill) Object.assign(live, { heat: level, typing, glow: 0 });
      else {
        live.heat += (level - live.heat) * ease(3.5);
        live.typing += (typing - live.typing) * ease(typing > live.typing ? 6 : 1.8);
        live.glow += (pointer.glow - live.glow) * ease(3.5);
        live.x += (pointer.x - live.x) * ease(7);
        live.y += (pointer.y - live.y) * ease(7);
        // The tail of the wake follows more slowly, so that a pointer draws a streak behind it.
        live.wakeX += (pointer.x - live.wakeX) * ease(2.2);
        live.wakeY += (pointer.y - live.wakeY) * ease(2.2);
        // It begins anew every hour, before the clock of the shader gets too coarse on a phone.
        live.time = (live.time + passed) % 3600;
      }
      const reveal = isStill || !opens ? 1 : 1 - (1 - Math.min(1, (now - startedAt) / riseTime)) ** 3;
      const isNight = home.hasAttribute('data-night') ? 1 : 0;
      // Only the rows from `fromRow` up; the picture keeps its place.
      const paint = (layer: typeof sea, target: WebGLFramebuffer | null, fromRow: number) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        gl.viewport(0, fromRow, width, height - fromRow);
        gl.useProgram(layer.program);
        gl.uniform2f(layer.res, width, height);
        gl.uniform1f(layer.time, isStill ? 9.2 : live.time);
        gl.uniform1f(layer.dark, isNight);
        gl.uniform1f(layer.heat, live.heat);
        gl.uniform1f(layer.typing, live.typing);
        gl.uniform1f(layer.reveal, reveal);
        gl.uniform3f(layer.pointer, live.x * scale, (box.height - live.y) * scale, live.glow);
        gl.uniform2f(layer.wake, live.wakeX * scale, (box.height - live.wakeY) * scale);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      if (drawsSky) {
        // Two rows below the horizon too: the mirror reads there.
        paint(sky, skyTarget, Math.max(0, Math.floor(height * LAGOON_HORIZON) - 2));
        skyAt = now;
        isSkyOld = false;
      }
      paint(sea, null, 0);
    };

    const moving = openMoving({
      home, seen: canvas, draw, gapAt: (now) => (opens && now - startedAt < riseTime ? 0 : gap),
      changed: () => { isSkyOld = true; moving.drawOnce(); },
    });
    drawOnce.current = moving.drawOnce;
    const over = new AbortController();
    const { signal } = over;
    home.addEventListener('pointermove', ({ clientX, clientY }) => {
      const area = home.getBoundingClientRect();
      const [x, y] = [clientX - area.left, clientY - area.top];
      if (live.glow < 0.05) Object.assign(live, { x, y, wakeX: x, wakeY: y });
      // It leaves a wake only near the water.
      Object.assign(pointer, { x, y, glow: y > area.height * 0.56 ? 1 : 0 });
    }, { signal, passive: true });
    home.addEventListener('pointerleave', () => { pointer.glow = 0; }, { signal });
    // The focus leaves before the next one has it: a still picture is drawn when it has settled.
    for (const what of ['focusin', 'focusout', 'input']) home.addEventListener(what, () => setTimeout(moving.drawOnce), { signal });
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      moving.lose();
      root.removeAttribute('data-webgl');
    }, { signal });
    const sizes = new ResizeObserver(() => {
      Object.assign(box, { width: canvas.clientWidth, height: canvas.clientHeight });
      moving.drawOnce();
    });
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
    <div
      ref={rootRef}
      data-sunrise={opens || undefined}
      className="lagoon-scene"
    >
      {/* Static atmospheric fallback shown until WebGL initializes or where WebGL is unavailable. */}
      <div className="lagoon-fallback">
        <div className="lagoon-fallback-sun" />
        <div className="lagoon-fallback-sea" />
        <div className="lagoon-fallback-shore" />
      </div>

      <div ref={hostRef} className="lagoon-canvas-host" />

      {/* Night-only celestial layer: a shooting star and a crisp crescent moon on the right (the stars are in the shader). */}
      <div className="lagoon-night-sky">
        <span className="lagoon-shooting-star" />

        <svg className="lagoon-moon" data-once="" viewBox="0 0 64 64" fill="none">
          <defs>
            <mask id={`${ids}-crescent`}>
              <rect width="64" height="64" fill="#000" />
              <circle cx="32" cy="32" r="22" fill="#fff" />
              <circle cx="22" cy="26" r="19.5" fill="#000" />
            </mask>
            <linearGradient id={`${ids}-moon`} x1="18%" y1="10%" x2="86%" y2="88%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="55%" stopColor="#eaf3fc" />
              <stop offset="100%" stopColor="#b8d4ee" />
            </linearGradient>
          </defs>
          {/* Faint earthshine completes the lunar sphere delicately against the midnight sky. */}
          <circle cx="32" cy="32" r="22" fill="rgba(148, 197, 255, 0.06)" />
          <circle cx="32" cy="32" r="22" fill={`url(#${ids}-moon)`} mask={`url(#${ids}-crescent)`} />
        </svg>
      </div>

      {/* Night-only warm golden fireflies drifting near the sides, clear of the centered greeting. */}
      <div className="lagoon-fireflies">
        {NIGHT_FIREFLIES.map((firefly, index) => (
          <span
            key={`firefly-${index}`}
            className="lagoon-firefly"
            data-outer={firefly.outer ? '' : undefined}
            style={{
              left: firefly.left,
              top: firefly.top,
              width: `${firefly.size}px`,
              height: `${firefly.size}px`,
              '--ff-duration': firefly.duration,
              '--ff-pulse': firefly.pulse,
              '--ff-delay': firefly.delay,
              '--ff-dx': firefly.dx,
              '--ff-dy': firefly.dy,
            } as CSSProperties}
          />
        ))}
      </div>

      {/* Day-only distant seabirds gliding slowly above the hazy coastal headland. Birds and palms
          move an HTML box around their SVG: Chrome animates an <svg> itself on the main thread, at every frame. */}
      <div className="lagoon-birds">
        {DAY_BIRDS.map((bird, index) => (
          <span
            key={`bird-${index}`}
            className="lagoon-bird"
            style={{
              left: bird.left,
              top: bird.top,
              '--bird-scale': bird.scale,
              '--bird-duration': bird.duration,
              '--bird-delay': bird.delay,
            } as CSSProperties}
          >
            <svg viewBox="0 0 28 10" fill="none">
              <path
                d="M1 7.5 Q7.5 1.5 14 5.8 Q20.5 1.5 27 7.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </span>
        ))}
      </div>

      <span className="lagoon-buoy"><BrandMark asks={heat === 'asks'} /></span>

      {/* Asymmetric coastal palm silhouettes framing the upper corners cleanly in both modes. */}
      <div className="lagoon-palms" data-once="">
        <div className="lagoon-palm" data-side="left">
          <svg viewBox="0 0 240 220">
            <defs>
              <linearGradient id={`${ids}-left`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--lagoon-palm-stem)" />
                <stop offset="100%" stopColor="var(--lagoon-palm)" />
              </linearGradient>
            </defs>
            <FrondShape stem={LEFT_SUB_FROND.stem} blades={LEFT_SUB_FROND.blades} gradientId={`${ids}-left`} opacity={0.76} />
            <FrondShape stem={LEFT_MAIN_FROND.stem} blades={LEFT_MAIN_FROND.blades} gradientId={`${ids}-left`} />
          </svg>
        </div>

        <div className="lagoon-palm" data-side="right">
          <svg viewBox="0 0 210 190">
            <defs>
              <linearGradient id={`${ids}-right`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--lagoon-palm-stem)" />
                <stop offset="100%" stopColor="var(--lagoon-palm-tip)" />
              </linearGradient>
            </defs>
            {/* Mirrored in SVG user space so the stem anchors past the top-right corner and CSS sways from 100% 0. */}
            <g transform="translate(210 0) scale(-1 1)">
              <FrondShape stem={RIGHT_MAIN_FROND.stem} blades={RIGHT_MAIN_FROND.blades} gradientId={`${ids}-right`} />
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
}
