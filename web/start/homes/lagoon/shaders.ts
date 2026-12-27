// GLSL for Summer Lagoon (LagoonScene). Two fragment programs share one full-screen triangle:
// - the sky program paints the slow part of the scene (sky, sun or moon glow, clouds, stars, coast) into a texture a
//   few times a second;
// - the sea program runs every frame: it copies that texture above the horizon and draws the water below it, which
//   mirrors the same texture, so clouds, stars and the shore beacon are reflected for one texture read.
// All noise is read from one small random texture (`u_noise`), never computed per pixel.
// Strict GLSL ES 1.00: no pow() of a value that can be <= 0, and smoothstep edges always ascend.

/** The sea's share of the scene's height, measured from the bottom edge; LagoonScene sizes the sky pass with it. */
export const LAGOON_HORIZON = 0.37;

/** The full-screen triangle both programs draw. */
export const LAGOON_VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const SHARED = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D u_noise;
uniform vec2 u_res;
uniform float u_time;
uniform float u_dark;
uniform float u_heat;
uniform float u_typing;
uniform float u_reveal;

const float HORIZON = ${LAGOON_HORIZON};

float sq(float x) {
  return x * x;
}

// Four independent smooth noise fields for one bilinear read: the eased fraction lands between texel centres.
vec4 noise4(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  return texture2D(u_noise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    value += amp * noise4(p).r;
    p = mat2(1.6, -1.2, 1.2, 1.6) * p + vec2(13.7, 7.3);
    amp *= 0.5;
  }
  return value;
}

// One texel of grain per pixel: hides 8-bit banding in the wide sky and sea gradients.
float grain() {
  return (texture2D(u_noise, gl_FragCoord.xy / 256.0, -8.0).a - 0.5) / 255.0;
}
`;

/** The slow layer, painted into the sky texture: everything above the horizon. */
export const LAGOON_SKY_SHADER = `${SHARED}
// Height of the coast above the horizon: by day a hazy headland on the right and a far islet on the left, by night a
// dark cape on the left that carries the shore beacon.
float coast(float x) {
  if (u_dark < 0.5) {
    float ridge = (0.024 + 0.012 * sin(x * 11.0 - 1.2) + 0.005 * sin(x * 23.0 + 0.8)) * smoothstep(0.55, 0.88, x);
    float islet = 0.013 * exp(-sq((x - 0.10) / 0.075)) * (0.8 + 0.2 * sin(x * 26.0));
    return max(ridge, islet);
  }
  float cape = (0.026 + 0.012 * sin(x * 10.5 + 0.9) + 0.005 * sin(x * 24.0 - 0.6)) * (1.0 - smoothstep(0.07, 0.42, x));
  return max(cape, 0.016 * exp(-sq((x - 0.255) / 0.072)));
}

vec3 daySky(vec2 uv, float aspect, float sy) {
  vec2 sun = vec2(0.23, 0.84 - (1.0 - u_reveal) * 0.10);
  float warm = 0.85 + 0.25 * u_heat + 0.25 * u_typing;
  vec2 toSun = vec2((uv.x - sun.x) * aspect, uv.y - sun.y);
  float dSun = length(toSun);

  vec3 sky = mix(vec3(1.00, 0.93, 0.80), vec3(0.80, 0.93, 0.98), smoothstep(0.0, 0.18, sy));
  sky = mix(sky, vec3(0.44, 0.77, 0.97), smoothstep(0.10, 0.52, sy));
  sky = mix(sky, vec3(0.17, 0.53, 0.91), smoothstep(0.42, 1.0, sy));
  sky += vec3(0.10, 0.04, -0.06) * exp(-abs(uv.x - sun.x) * 2.3) * exp(-sy * 5.0) * warm;

  // The sun: a warm-white glow blended in (adding it would bleach the blue sky to cyan), a fan of faint beams read
  // from noise around a circle of directions so it has no seam, and a crisp disc.
  vec2 ray = toSun / max(dSun, 0.0001);
  float beams = noise4(ray * 2.6 + 20.0 + u_time * 0.02).r * noise4(ray * 7.0 + 50.0 - u_time * 0.013).g;
  float glow = (0.50 * exp(-dSun * 3.6) + 0.16 * smoothstep(0.16, 0.50, beams) * exp(-dSun * 2.2)) * warm;
  sky = mix(sky, vec3(1.0, 0.965, 0.86), clamp(glow + 0.75 * exp(-dSun * 15.0), 0.0, 1.0));
  sky = mix(sky, vec3(1.0, 0.995, 0.94), 1.0 - smoothstep(0.022, 0.029, dSun));

  // Thin streaks high up, behind everything else.
  float cx = (uv.x - 0.5) * aspect;
  float drift = u_time * 0.006;
  float streak = fbm(vec2(cx * 1.2 - drift * 1.8 + 5.0, sy * 9.0 + cx * 1.6));
  sky = mix(sky, vec3(1.0, 0.99, 0.97), smoothstep(0.52, 0.82, streak) * smoothstep(0.42, 0.75, sy) * 0.30);

  // Cumulus towers standing on the horizon: a skyline of heights with a billowing edge, lit from the sun's side.
  vec2 q = vec2(cx * 3.6 - drift, sy * 8.5 + 1.7);
  float puff = fbm(q);
  float tower = noise4(vec2(cx * 1.5 - drift * 0.5 + 2.6, 4.3)).g;
  // The skyline dips in the middle, so the greeting above it keeps a calm sky.
  float top = (0.05 + 0.50 * sq(tower) + 0.07 * noise4(vec2(cx * 5.0 - drift, 9.1)).b) * (1.0 - 0.55 * exp(-sq((uv.x - 0.5) * 2.6)));
  float inside = top + (puff - 0.5) * 0.26 - sy;
  float cloud = smoothstep(0.0, 0.012, inside);
  float lit = clamp((puff - fbm(q + vec2(-0.16, 0.20))) * 6.0 + 0.10 + 0.95 * sy / top, 0.0, 1.0);
  vec3 cloudColor = mix(vec3(0.70, 0.81, 0.93), vec3(1.0, 0.985, 0.95), smoothstep(0.0, 0.8, lit));
  cloudColor = mix(cloudColor, vec3(1.0, 0.93, 0.80), 0.55 * exp(-dSun * 2.0));
  cloudColor = mix(vec3(1.0, 0.95, 0.87), cloudColor, smoothstep(0.0, 0.05, sy));
  sky = mix(sky, cloudColor, cloud * 0.97);

  float ridge = coast(uv.x);
  if (ridge > 0.001) {
    float above = uv.y - HORIZON;
    vec3 ridgeColor = mix(vec3(0.42, 0.66, 0.74), vec3(0.66, 0.82, 0.88), smoothstep(0.0, 0.034, above));
    sky = mix(sky, ridgeColor, (1.0 - smoothstep(ridge - 0.0018, ridge + 0.0022, above)) * 0.86);
  }
  // A dawn blush that clears as the sun finishes rising on the first load.
  return sky * mix(vec3(1.05, 0.92, 0.84), vec3(1.0), u_reveal);
}

// One star at most per cell: position, brightness and twinkle rate all come from that cell's noise texel.
float stars(vec2 p, float rarity, float size) {
  vec2 cell = floor(p);
  vec4 seed = texture2D(u_noise, (cell + 0.5) / 256.0, -8.0);
  float d = length(p - cell - 0.2 - 0.6 * seed.xy);
  float twinkle = 0.72 + 0.28 * sin(u_time * (0.6 + 2.4 * seed.w) + seed.w * 60.0);
  return sq(smoothstep(rarity, 1.0, seed.z)) * twinkle * exp(-sq(d / size));
}

vec3 nightSky(vec2 uv, float aspect, float sy) {
  vec2 moon = vec2(0.76, 0.85 - (1.0 - u_reveal) * 0.06);
  float glow = 0.74 + 0.42 * u_heat + 0.30 * u_typing;
  float dMoon = length(vec2((uv.x - moon.x) * aspect, uv.y - moon.y));

  vec3 sky = mix(vec3(0.060, 0.165, 0.270), vec3(0.030, 0.085, 0.170), smoothstep(0.0, 0.24, sy));
  sky = mix(sky, vec3(0.014, 0.042, 0.100), smoothstep(0.20, 0.62, sy));
  sky = mix(sky, vec3(0.006, 0.015, 0.045), smoothstep(0.56, 1.0, sy));
  sky += vec3(0.05, 0.12, 0.19) * exp(-abs(uv.x - moon.x) * 2.3) * exp(-sy * 5.0) * glow;

  // The summer Milky Way: a diagonal band with dust lanes, thick with faint stars.
  vec2 mw = vec2((uv.x - 0.30) * aspect, uv.y - 0.78);
  float across = mw.x * 0.80 - mw.y * 0.60;
  float along = mw.x * 0.60 + mw.y * 0.80;
  float band = exp(-sq(across) * 9.0) * smoothstep(0.06, 0.45, sy);
  float dust = fbm(vec2(across * 4.5, along * 2.4) + vec2(3.1, 1.7));
  float milky = band * smoothstep(0.28, 0.72, dust);
  sky += mix(vec3(0.07, 0.12, 0.24), vec3(0.16, 0.13, 0.22), dust) * milky * 0.85;

  vec2 sp = vec2(uv.x * aspect, uv.y) * (u_res.y / 14.0);
  float starlight = stars(sp, 0.90 - 0.22 * milky, 0.07) * 0.8 + stars(sp * 0.31 + 40.0, 0.93, 0.045) * 1.7;
  sky += vec3(0.86, 0.93, 1.0) * starlight * smoothstep(0.03, 0.30, sy) * (1.0 - exp(-dMoon * 9.0));

  // Lunar halo behind the SVG crescent, and thin moonlit cloud around it.
  sky += vec3(0.11, 0.21, 0.36) * exp(-dMoon * 2.8) * 0.60 * u_reveal;
  sky += vec3(0.32, 0.46, 0.66) * exp(-dMoon * 10.0) * 0.50 * u_reveal;
  float mist = fbm(vec2(uv.x * aspect * 1.4 - u_time * 0.005, sy * 3.8 + 4.2));
  sky += vec3(0.14, 0.24, 0.36) * smoothstep(0.46, 0.80, mist) * exp(-dMoon * 2.2) * smoothstep(0.15, 0.55, sy) * 0.5 * u_reveal;

  // The dark cape, rim-lit by the moon, and its breathing amber shore beacon.
  float ridge = coast(uv.x);
  float above = uv.y - HORIZON;
  if (ridge > 0.001) {
    float rim = (1.0 - smoothstep(0.0, 0.004, abs(above - ridge))) * 0.35;
    sky = mix(sky, vec3(0.010, 0.024, 0.050) + vec3(0.04, 0.08, 0.13) * rim, 1.0 - smoothstep(ridge - 0.0018, ridge + 0.0022, above));
  }
  float dBeacon = length(vec2((uv.x - 0.245) * aspect, above - 0.017));
  float pulse = 0.68 + 0.32 * sin(u_time * 1.15);
  sky += vec3(1.0, 0.72, 0.30) * exp(-dBeacon * 55.0) * 0.6 * pulse;
  sky += vec3(1.0, 0.92, 0.72) * (1.0 - smoothstep(0.002, 0.0062, dBeacon)) * pulse;
  return sky;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  float aspect = u_res.x / max(u_res.y, 1.0);
  float sy = clamp((uv.y - HORIZON) / (1.0 - HORIZON), 0.0, 1.0);
  vec3 color = u_dark < 0.5 ? daySky(uv, aspect, sy) : nightSky(uv, aspect, sy);
  gl_FragColor = vec4(clamp(color + grain(), 0.0, 1.0), 1.0);
}
`;

/** The per-frame layer, painted to the screen: the cached sky above the horizon and the water, shore and glints below. */
export const LAGOON_SEA_SHADER = `${SHARED}
uniform sampler2D u_sky;
uniform vec3 u_pointer;
uniform vec2 u_wake;

// Glints that each pop for a moment: at most one soft dot per small screen cell, placed and lit by that cell's noise
// texel and cross-faded from one beat to the next. 'chance' is the share of cells alight, 'size' the dot's radius in cells.
float glintsAt(vec2 p, float beat, float chance, float size) {
  vec2 cell = floor(p);
  vec4 seed = texture2D(u_noise, (cell + 0.5 + beat * vec2(37.0, 17.0)) / 256.0, -8.0);
  float d = length(p - cell - 0.25 - 0.5 * seed.xy);
  return smoothstep(1.0 - chance, 1.0, seed.z) * exp(-sq(d / size));
}

float glints(float chance, float size) {
  vec2 p = gl_FragCoord.xy / 5.0;
  float beat = u_time * 4.0;
  float share = clamp(chance, 0.002, 0.9);
  return mix(glintsAt(p, floor(beat), share, size), glintsAt(p, floor(beat) + 1.0, share, size), fract(beat));
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  if (uv.y >= HORIZON) {
    gl_FragColor = vec4(texture2D(u_sky, uv).rgb, 1.0);
    return;
  }

  float aspect = u_res.x / max(u_res.y, 1.0);
  float t = u_time;
  float lively = 0.75 + 0.55 * u_heat;
  float depth = (HORIZON - uv.y) / HORIZON;
  float persp = 1.0 / (depth + 0.075);
  vec2 w = vec2((uv.x - 0.5) * aspect * persp * 0.82, persp * 1.05);
  float far = smoothstep(0.0, 0.09, depth);

  // Two ripple layers rolling towards the shore; each read gives a slope (xy), a crest height (z) and a spare (w).
  vec4 swell = noise4(w * vec2(1.1, 3.0) + vec2(t * 0.06, t * 0.42));
  vec4 chop = noise4(w * vec2(2.9, 8.5) + vec2(-t * 0.11, t * 0.86) + 31.0);
  vec2 slope = ((swell.xy - 0.5) + (chop.xy - 0.5) * 0.55) * far * lively;
  float crest = swell.z * 0.6 + chop.z * 0.4;

  // The pointer drops rings on the water and drags a short wake behind it.
  vec2 pointer = u_pointer.xy / u_res;
  vec2 toPointer = vec2((uv.x - pointer.x) * aspect, (uv.y - pointer.y) * 2.6);
  float dPointer = length(toPointer);
  float rings = sin(dPointer * 52.0 - t * 5.5) * exp(-dPointer * 9.0) * u_pointer.z;
  slope += toPointer / max(dPointer, 0.001) * rings * 0.55;
  vec2 tail = vec2((u_wake.x / u_res.x - pointer.x) * aspect, (u_wake.y / u_res.y - pointer.y) * 2.6);
  float alongTail = clamp(dot(toPointer, tail) / max(dot(tail, tail), 0.00001), 0.0, 1.0);
  float wake = exp(-length(toPointer - tail * alongTail) * 17.0) * (1.0 - 0.7 * alongTail) * u_pointer.z;

  // The sky, mirrored in the water and smeared down the wave slopes; tilted waves mirror sky above the horizon haze.
  vec2 mirror = vec2(uv.x + slope.x * 0.035, HORIZON + (HORIZON - uv.y) * 1.5 + slope.y * 0.07 + 0.02);
  vec3 reflection = texture2D(u_sky, vec2(mirror.x, clamp(mirror.y, HORIZON + 0.004, 0.995))).rgb;

  // The tide line near the bottom edge, breathing in and out; dist > 0 is water, < 0 is sand.
  float shore = 0.150 + 0.022 * sin(uv.x * 4.3 + 0.4) + 0.008 * cos(uv.x * 9.2 - 0.8);
  float dist = uv.y - shore - 0.014 * sin(t * 0.55 + uv.x * 2.8) - 0.006 * sin(t * 0.93 - uv.x * 6.0);
  float shoal = 1.0 - smoothstep(0.0, 0.17, dist);
  // How clearly the sand shows through: all of it at the waterline, none a little way out.
  float clear = exp(-max(dist, 0.0) / 0.030);
  float fresnel = clamp(0.05 + 0.40 * sq(sq(1.0 - depth)) + slope.y * 0.40, 0.0, 0.85) * (1.0 - 0.6 * shoal);

  vec4 fine = noise4(w * vec2(11.0, 30.0) + vec2(t * 0.5, t * 1.7));
  float facet = clamp(0.45 + slope.y * 3.2 + (crest - 0.5) * 0.7, 0.0, 1.0);
  // Glints shrink with distance, and far out they merge into one bright path.
  float glintSize = 0.13 + 0.15 * depth;
  float path = (0.10 + 0.50 * sq(sq(1.0 - depth))) * (0.35 + 0.65 * facet);

  // Foam lace along the tide line: the net where two drifting noise fields meet, thick at the edge and thinning out.
  float foam = 0.0;
  if (dist < 0.062) {
    vec2 foamAt = vec2(uv.x * aspect * 26.0, dist * 70.0);
    vec4 laceA = noise4(foamAt + vec2(t * 0.10, -t * 0.22));
    vec4 laceB = noise4(foamAt * 1.3 + vec2(-t * 0.07, -t * 0.16) + 7.0);
    float lace = 1.0 - min(abs(laceA.r - laceB.g), abs(laceA.b - laceB.a));
    float reach = clamp(dist / 0.060, 0.0, 1.0);
    foam = smoothstep(mix(0.84, 0.99, reach), mix(0.93, 1.0, reach), lace) * (1.0 - reach);
    foam = max(foam, exp(-sq((dist - 0.001) / 0.0035))) * smoothstep(-0.008, 0.0, dist);
  }

  vec3 color;
  if (u_dark < 0.5) {
    vec3 water = mix(vec3(0.02, 0.34, 0.66), vec3(0.03, 0.60, 0.78), smoothstep(0.0, 0.50, depth));
    water = mix(water, vec3(0.22, 0.86, 0.85), shoal * 0.92);
    water *= 0.92 + (0.30 + 0.35 * depth) * slope.y;

    // A net of light on the sand under the shallows, drawn the same way as the foam.
    if (shoal > 0.0) {
      vec4 netA = noise4(w * vec2(7.0, 15.0) + vec2(t * 0.22, t * 0.16));
      vec4 netB = noise4(w * vec2(9.0, 19.0) + vec2(-t * 0.18, t * 0.24) + 9.0);
      float net = 1.0 - min(abs(netA.r - netB.g), abs(netA.b - netB.a));
      water += vec3(0.50, 0.58, 0.44) * sq(sq(sq(net))) * net * sq(shoal) * 0.6;
    }

    color = mix(water, reflection, fresnel);

    // Sun glitter: a path of glints under the sun, dense far out and sparse near the shore, and a few everywhere else.
    float band = exp(-sq((uv.x - 0.23 + slope.x * 0.22) / (0.030 + depth * 0.15)));
    float lit = band * (1.0 + 0.5 * u_heat + 0.4 * u_typing);
    color += vec3(1.0, 0.95, 0.80) * (lit * path + glints(sq(facet) * (0.004 + lit * 0.70), glintSize * 1.15) * 1.15) * far;
    color += vec3(0.45, 0.50, 0.40) * (wake * (0.5 + fine.b) + max(rings, 0.0) * 0.6) * far;

    vec3 sand = vec3(0.962, 0.925, 0.858) * (0.975 + 0.05 * fine.a);
    float wet = smoothstep(-0.060, 0.0, dist);
    vec3 wetSand = mix(sand * vec3(0.86, 0.82, 0.76), reflection, 0.14);
    color = mix(color, wetSand * vec3(0.80, 0.97, 0.94), clear * 0.85);
    color = mix(mix(sand, wetSand, wet), color, smoothstep(-0.003, 0.004, dist));
    color = mix(color, vec3(1.0), foam * 0.90);
  } else {
    vec3 water = mix(vec3(0.020, 0.070, 0.135), vec3(0.010, 0.040, 0.092), smoothstep(0.0, 0.40, depth));
    water = mix(water, vec3(0.012, 0.075, 0.120), shoal);
    water *= 0.9 + 0.6 * slope.y;
    color = mix(water, reflection, fresnel);

    // Bioluminescence: plankton that lights up on the crests in drifting patches, in the pointer's wake and where the
    // tide breaks. Its sparks and the moon's glitter under the crescent share one field of glints.
    float stir = 0.50 + 0.60 * u_heat + 0.35 * u_typing;
    float patches = smoothstep(0.42, 0.70, noise4(w * vec2(0.5, 0.9) + vec2(t * 0.05, t * 0.09)).b);
    float glowing = patches * smoothstep(0.50, 0.80, crest) * smoothstep(0.08, 0.35, depth) * stir;
    float surf = 0.5 * exp(-sq((dist - 0.004) / 0.020)) * (0.75 + 0.25 * sin(t * 1.1 + uv.x * 5.2)) * stir;
    float stirred = glowing + wake * 1.5 + max(rings, 0.0) + surf;
    float lit = exp(-sq((uv.x - 0.76 + slope.x * 0.20) / (0.024 + depth * 0.10))) * u_reveal;
    float spark = glints(max(sq(facet) * lit * 0.55, stirred * 0.40), glintSize);
    vec3 plankton = mix(vec3(0.05, 0.58, 1.0), vec3(0.20, 0.95, 0.88), fine.b);
    color += vec3(0.72, 0.86, 1.0) * (lit * path * 0.8 + spark * step(stirred, lit)) * far;
    color += plankton * (glowing * 0.28 + wake * 0.6 + max(rings, 0.0) * 0.5 + spark * step(lit, stirred) * 1.5);

    float wet = smoothstep(-0.060, 0.0, dist);
    vec3 sand = mix(vec3(0.016, 0.032, 0.058), mix(vec3(0.024, 0.052, 0.090), reflection, 0.22), wet);
    color = mix(sand, color, smoothstep(-0.003, 0.004, dist));
    color += plankton * (surf * 0.40 + sq(foam) * 0.9 * stir);
  }

  // The last stretch before the horizon dissolves into the mirrored haze, so no hard seam shows.
  color = mix(reflection, color, smoothstep(0.0, 0.035, depth));
  gl_FragColor = vec4(clamp(color + grain(), 0.0, 1.0), 1.0);
}
`;
