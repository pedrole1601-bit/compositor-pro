import { generated } from '../shared/show.js';
import type { Generated, Look } from '../shared/show.js';

const styles = Object.keys(generated);

const fragment = `
precision highp float;
uniform vec2 resolution;
uniform vec3 tint, accentTint;
uniform float useAccent;
uniform float time, style, intensity, seed, vignetteAmount, grainAmount, patternScale, patternAngle;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), u.x), u.y);
}
float clouds(vec2 p) {
  float sum = 0.0, weight = 0.53;
  for (int i = 0; i < 4; i++) {
    sum += noise(p) * weight;
    p = mat2(1.65, -1.18, 1.18, 1.65) * p + 3.17;
    weight *= 0.5;
  }
  return sum;
}
float light(float x, float width) { return exp(-abs(x) / width); }
float particles(vec2 p, float scale, float radius, float drift) {
  vec2 cell = floor(p * scale), square = fract(p * scale);
  vec2 point = vec2(hash(cell + 39.1), hash(cell + 17.7)) * 0.52 + 0.24;
  float glow = 0.74 + 0.26 * sin(drift * 0.5 + 15.0 * hash(cell));
  float d = length(square - point);
  return (0.54 * light(d, radius * 2.7) + 0.46 * light(d, radius)) * glow * smoothstep(0.42, 0.9, hash(cell + 27.0));
}
void main() {
  vec2 uv = gl_FragCoord.xy / resolution;
  vec2 p = (gl_FragCoord.xy - resolution * 0.5) / resolution.y;
  float angle = radians(patternAngle);
  mat2 patternTransform = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  p = patternTransform * p * patternScale;
  vec2 q = p + vec2(seed * 0.736, seed * 0.617);
  float t = time * 0.2;
  float detail = clouds(q * 2.2 + vec2(t * 0.24, -t * 0.12));
  float veil = 0.0, highlight = 0.0;
  vec3 accent = mix(tint.brg, vec3(0.12, 0.57, 0.62), 0.58);
  if (style < 0.5) {
    float sweep = -0.05 + 0.21 * sin(p.x * 2.1 + t) + 0.15 * (detail - 0.5);
    float curtain = light(p.y - sweep, 0.13) * (0.44 + 0.56 * noise(vec2(q.x * 20.0 + t, q.y * 2.0)));
    veil = curtain * (0.38 + 0.62 * detail) + 0.18 * light(p.y - sweep + 0.28, 0.27);
    highlight = 0.32 * light(p.y - sweep, 0.037) + 0.13 * particles(q, 29.0, 0.045, t);
  } else if (style < 1.5) {
    float mist = clouds(q * vec2(2.8, 4.4) + vec2(-t * 0.4, 0.0) + detail * 1.4);
    veil = pow(mist * 1.24, 2.35) * light(p.y + 0.13, 0.5) + detail * 0.28;
    highlight = 0.32 * pow(detail, 2.0) * light(p.x - 0.43, 0.77);
    accent = tint * 0.78 + vec3(0.13, 0.04, 0.08);
  } else if (style < 2.5) {
    float elevation = p.y + 0.19 * sin(p.x * 2.7 + t) + 0.08 * cos(p.x * 6.0 - t * 0.55);
    float ribbon = sin(26.0 * elevation + 3.0 * detail);
    veil = (0.2 + pow(0.5 + 0.5 * ribbon, 5.0) * 0.65) * light(elevation + 0.14, 0.28);
    highlight = pow(0.5 + 0.5 * ribbon, 13.0) * light(elevation + 0.14, 0.14) * 0.49;
  } else if (style < 3.5) {
    veil = 0.29 * detail + 0.55 * particles(q - vec2(t * 0.032, t * 0.078), 15.0, 0.09, t);
    highlight = 0.79 * particles(q + vec2(t * 0.025, -t * 0.092), 6.0, 0.063, t) + 0.23 * particles(q - t * 0.042, 32.0, 0.03, t);
    accent = vec3(0.28, 0.12, 0.065);
  } else if (style < 4.5) {
    float horizon = -0.16;
    float mountain = horizon + 0.045 + 0.086 * noise(vec2(q.x * 4.2 + t * 0.12, seed));
    float daylight = smoothstep(mountain - 0.006, mountain + 0.008, p.y);
    vec2 sun = vec2(p.x - 0.29, p.y - 0.09 - 0.03 * sin(t * 0.28));
    veil = daylight * (0.65 * light(length(sun), 0.24) + light(p.y - horizon, 0.25) * 0.36);
    veil += (1.0 - daylight) * detail * 0.29 * light(p.y - horizon, 0.19);
    highlight = daylight * (0.75 * (1.0 - smoothstep(0.054, 0.059, length(sun))) + 0.22 * light(p.y - mountain, 0.033));
    accent = vec3(0.45, 0.20, 0.14);
  } else if (style < 5.5) {
    float beam = 2.4 * p.x + 4.6 * p.y + 0.52 * sin(t * 0.7) + 0.07 * seed;
    float cuts = abs(fract(beam * 0.35) - 0.5);
    veil = 0.64 * light(cuts, 0.17) * (0.36 + detail) + 0.19 * light(p.x + p.y + 0.42, 0.38);
    highlight = 0.52 * light(cuts - 0.093, 0.045) * light(p.y - 0.08, 0.44);
    accent = mix(tint.gbr, vec3(0.49, 0.45, 0.81), 0.53);
  } else if (style < 6.5) {
    vec2 warp = q * 7.0 + vec2(t * 0.41, -t * 0.21);
    float water = sin(warp.x + cos(warp.y * 0.9 + t) * 1.9) + sin(warp.y + 1.7 * sin(warp.x * 0.78 - t * 0.78));
    veil = 0.5 * detail + 0.4 * pow(0.5 + 0.25 * water, 3.0);
    highlight = 0.42 * pow(0.5 + 0.25 * water, 9.0) * light(p.x - p.y, 0.72);
    accent = vec3(0.10, 0.30, 0.51);
  } else if (style < 7.5) {
    vec2 rise = q - vec2(t * 0.052, t * 0.27);
    veil = (0.28 + 0.49 * clouds(rise * 2.6)) * light(p.y + 0.49, 0.28);
    highlight = 0.94 * particles(rise, 14.0, 0.055, t) * light(p.y + 0.24, 0.64);
    accent = vec3(0.48, 0.075, 0.04);
  } else if (style < 8.5) {
    vec2 nebula = q * vec2(2.1, 2.8) + vec2(t * 0.07, -t * 0.035);
    float cloud = clouds(nebula + 1.25 * detail);
    float filament = pow(max(0.0, 1.0 - abs(cloud - 0.53) * 4.4), 3.0);
    veil = 0.18 + 0.64 * smoothstep(0.28, 0.76, cloud);
    highlight = filament * 0.52 + 0.22 * particles(q + vec2(-t * 0.015, t * 0.01), 21.0, 0.038, t);
    accent = mix(tint, accentTint, smoothstep(0.31, 0.79, cloud));
  } else if (style < 9.5) {
    float axis = p.x * 0.48 + p.y * 0.88;
    float fan = p.x * 1.15 - p.y * 0.16;
    float shafts = pow(max(0.0, cos(fan * 7.2 + 0.42 * sin(t * 0.38 + seed))), 24.0);
    float haze = clouds(q * vec2(1.4, 2.1) + vec2(-t * 0.025, t * 0.045));
    float aperture = smoothstep(-0.58, 0.42, p.y + 0.22 * sin(p.x * 2.0));
    veil = aperture * (0.11 + 0.46 * shafts + 0.24 * haze) * light(axis + 0.08, 0.75);
    highlight = aperture * shafts * light(axis + 0.08, 0.42) * 0.72;
    accent = mix(tint, accentTint, 0.32 + 0.35 * shafts);
  } else if (style < 10.5) {
    vec2 drift = vec2(sin(t * 0.19), cos(t * 0.15)) * 0.065;
    float left = 1.0 - smoothstep(0.055, 0.13, length(p + vec2(0.53, 0.15) + drift));
    float right = 1.0 - smoothstep(0.065, 0.19, length(p - vec2(0.63, 0.22) - drift * 0.54));
    float distant = 1.0 - smoothstep(0.04, 0.112, length(p - vec2(0.28, 0.42) + drift * 0.6));
    float sides = smoothstep(0.2, 0.81, abs(p.x) + 0.3 * abs(p.y));
    veil = 0.16 * detail + sides * (0.44 * left + 0.36 * right + 0.2 * distant + 0.15 * particles(q + drift, 11.0, 0.14, t));
    highlight = sides * (0.19 * left + 0.16 * right + 0.1 * distant);
    accent = accentTint;
  } else if (style < 11.5) {
    float sweep = p.y - 0.17 - 0.055 * sin(t * 0.23 + seed);
    vec2 lens = vec2(p.x + 0.52 + 0.075 * sin(t * 0.21), sweep);
    float glare = light(length(lens * vec2(0.71, 2.15)), 0.23);
    float streak = light(sweep, 0.014) * light(lens.x, 0.67);
    float reflection = light(length((p - vec2(0.57, -0.1)) * vec2(1.0, 2.65)), 0.27);
    veil = 0.19 * detail + 0.46 * glare + 0.3 * streak + 0.14 * reflection;
    highlight = 0.58 * streak + 0.14 * glare * glare;
    accent = mix(tint, accentTint, reflection);
  } else if (style < 12.5) {
    vec2 flow = p + vec2(0.15 * sin(p.y * 3.2 + t * 0.72), 0.11 * sin(p.x * 4.1 - t * 0.52));
    float fold = flow.x * 1.18 + flow.y * 1.55 + 0.12 * sin(flow.y * 5.0 + t * 0.5);
    float silk = sin(fold * 7.4 + detail * 2.6);
    float band = pow(max(0.0, 0.5 + 0.5 * silk), 7.0);
    float sheen = light(sin(fold * 7.4 + detail * 2.6) - 0.84, 0.075);
    veil = 0.19 + 0.46 * (0.5 + 0.5 * silk) + 0.28 * band;
    highlight = 0.36 * sheen + 0.15 * light(fold + 0.14 * sin(t), 0.09);
    accent = mix(vec3(0.54, 0.035, 0.29), vec3(0.035, 0.24, 0.74), smoothstep(-0.42, 0.48, p.x - 0.43 * p.y + 0.13 * sin(t * 0.32)));
  } else if (style < 13.5) {
    vec2 pane = p * vec2(4.8, 4.0);
    vec2 cell = floor(pane);
    vec2 f = fract(pane) - 0.5;
    float diagonal = abs(f.x + f.y * (mod(cell.x + cell.y, 2.0) < 1.0 ? 0.76 : -0.76));
    float seam = smoothstep(0.39, 0.46, max(abs(f.x), abs(f.y))) * (1.0 - smoothstep(0.0, 0.035, diagonal));
    float facet = 0.5 + 0.5 * sin(dot(cell, vec2(1.71, 2.43)) + seed * 0.13);
    float prism = 0.5 + 0.5 * sin(pane.x * 1.2 + pane.y * 0.8 + t * 0.16);
    veil = 0.22 + 0.26 * facet + 0.16 * prism;
    highlight = 0.23 * seam + 0.1 * light(diagonal - 0.16, 0.035);
    accent = mix(vec3(0.07, 0.36, 0.53), vec3(0.34, 0.55, 0.77), facet * 0.62 + prism * 0.24);
  } else if (style < 14.5) {
    vec2 orb = p - vec2(0.08, 0.015);
    float radius = length(orb * vec2(1.0, 1.06));
    float corona = light(radius - 0.31 - 0.014 * sin(atan(orb.y, orb.x) * 8.0 + t * 0.24), 0.035);
    float rim = light(radius - 0.31, 0.012);
    float core = 1.0 - smoothstep(0.28, 0.302, radius);
    float coronaPulse = 0.88 + 0.12 * sin(t * 0.55);
    veil = 0.08 * detail + corona * coronaPulse * 0.76 + rim * 0.33;
    highlight = 0.54 * rim + 0.16 * light(radius - 0.37, 0.065);
    accent = mix(vec3(0.31, 0.105, 0.025), vec3(0.95, 0.43, 0.10), 1.0 - smoothstep(0.275, 0.36, radius));
    accent *= 1.0 - core;
    veil *= 1.0 - core;
    highlight *= 1.0 - core;
  } else {
    vec2 drift = vec2(t * 0.018, -t * 0.013);
    float stars = particles(q + drift, 12.0, 0.055, t);
    float fineStars = particles(q * 1.18 - drift, 24.0, 0.032, t);
    float links = light(sin((p.x * 5.4 + p.y * 3.2 + seed * 0.03)) - 0.91, 0.055)
      * smoothstep(0.16, 0.78, noise(floor((p + drift) * 5.0) + 2.0));
    float haze = clouds(q * 1.6 + vec2(t * 0.012, -t * 0.009));
    veil = 0.12 + 0.2 * haze + 0.38 * stars + 0.16 * fineStars + 0.12 * links;
    highlight = 0.62 * stars + 0.29 * fineStars + 0.22 * links;
    accent = mix(vec3(0.025, 0.18, 0.22), vec3(0.12, 0.61, 0.7), smoothstep(0.22, 0.82, haze));
  }
  if (useAccent > 0.5 && (style < 7.5 || style > 11.5)) accent = mix(accent, accentTint, 0.68);
  float vignette = 1.0 - (vignetteAmount * 0.01) * smoothstep(0.31, 0.71, length((uv - 0.5) * vec2(1.04, 0.86)));
  vec3 color = vec3(0.035, 0.039, 0.061) + accent * (0.08 + detail * 0.19) + tint * veil * 0.85;
  color = color * intensity * vignette + vec3(1.0, 0.88, 0.74) * highlight * intensity * 0.64;
  color += (hash(gl_FragCoord.xy) - 0.5) * (grainAmount * 0.001);
  gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
}`;

export function generatedBackground() {
  const field = document.createElement('div');
  const canvas = document.createElement('canvas');
  const finish = document.createElement('div');
  finish.className = 'field-finish';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const frameInterval = document.body.classList.contains('projection') ? 15 : 32;
  let request = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let active = false;
  let look: Look;
  let rgb = [0.5, 0.5, 1];
  let accentRgb = [0.5, 0.5, 1];
  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  let gl: WebGLRenderingContext | null = null;
  let observer: ResizeObserver | undefined;

  function draw(now: number) {
    request = 0;
    if (!active || document.hidden || !gl) { lastFrame = 0; return; }
    if (!lastFrame || now - lastFrame >= frameInterval) {
      const w = field.clientWidth;
      const h = field.clientHeight;
      if (!w || !h) { lastFrame = 0; return; }
      const scale = Math.min(devicePixelRatio, 1152 / w, 720 / h);
      const width = Math.max(1, Math.round(w * scale));
      const height = Math.max(1, Math.round(h * scale));
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      if (!motion.matches && lastFrame) elapsed += Math.min(now - lastFrame, 64) * look.speed / 1000;
      lastFrame = now;
      gl.viewport(0, 0, width, height);
      gl.uniform2f(uniforms.resolution, width, height);
      gl.uniform3fv(uniforms.tint, rgb);
      gl.uniform3fv(uniforms.accentTint, accentRgb);
      gl.uniform1f(uniforms.useAccent, look.accentColor === undefined ? 0 : 1);
      gl.uniform1f(uniforms.time, elapsed);
      gl.uniform1f(uniforms.style, styles.indexOf(look.background));
      gl.uniform1f(uniforms.intensity, (look.intensity ?? 68) / 70);
      gl.uniform1f(uniforms.seed, look.seed ?? generated[look.background as Generated].seed);
      gl.uniform1f(uniforms.vignetteAmount, look.vignette ?? 62);
      gl.uniform1f(uniforms.grainAmount, look.grain ?? 25);
      gl.uniform1f(uniforms.patternScale, (look.patternScale ?? 100) / 100);
      gl.uniform1f(uniforms.patternAngle, look.patternAngle ?? 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (!motion.matches && look.speed > 0) schedule();
  }

  function schedule() {
    if (!request && active && gl && !document.hidden) request = requestAnimationFrame(draw);
  }

  function wake() { lastFrame = 0; schedule(); }

  try {
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
    if (!gl) throw new Error('WebGL indisponível');
    const gpu = gl;
    const program = gpu.createProgram()!;
    const compile = (type: number, source: string) => {
      const shader = gpu.createShader(type)!;
      gpu.shaderSource(shader, source);
      gpu.compileShader(shader);
      if (!gpu.getShaderParameter(shader, gpu.COMPILE_STATUS)) throw new Error(gpu.getShaderInfoLog(shader) ?? 'Shader inválido');
      gpu.attachShader(program, shader);
      gpu.deleteShader(shader);
    };
    compile(gpu.VERTEX_SHADER, 'attribute vec2 point; void main() { gl_Position = vec4(point, 0.0, 1.0); }');
    compile(gpu.FRAGMENT_SHADER, fragment);
    gpu.linkProgram(program);
    if (!gpu.getProgramParameter(program, gpu.LINK_STATUS)) throw new Error(gpu.getProgramInfoLog(program) ?? 'Programa inválido');
    gpu.useProgram(program);
    gpu.bindBuffer(gpu.ARRAY_BUFFER, gpu.createBuffer());
    gpu.bufferData(gpu.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gpu.STATIC_DRAW);
    const point = gpu.getAttribLocation(program, 'point');
    gpu.enableVertexAttribArray(point);
    gpu.vertexAttribPointer(point, 2, gpu.FLOAT, false, 0, 0);
    uniforms = Object.fromEntries(['resolution', 'tint', 'accentTint', 'useAccent', 'time', 'style', 'intensity', 'seed', 'vignetteAmount', 'grainAmount', 'patternScale', 'patternAngle'].map(name => [name, gpu.getUniformLocation(program, name)]));
    canvas.addEventListener('webglcontextlost', () => { gl = null; field.removeAttribute('data-gpu'); });
    field.append(canvas, finish);
    field.setAttribute('data-gpu', '');
    observer = new ResizeObserver(wake);
    observer.observe(field);
    motion.addEventListener('change', wake);
    document.addEventListener('visibilitychange', wake);
  } catch (error) {
    console.warn('[Fundos]', error);
    gl = null;
  }

  return {
    field,
    update(next: Look, visible: boolean) {
      if (!look || next.color !== look.color) rgb = [1, 3, 5].map(index => parseInt(next.color.slice(index, index + 2), 16) / 255);
      const accent = next.accentColor ?? next.color;
      if (!look || accent !== (look.accentColor ?? look.color)) accentRgb = [1, 3, 5].map(index => parseInt(accent.slice(index, index + 2), 16) / 255);
      const change = !look || visible !== active || next.speed !== look.speed || next.background !== look.background || next.seed !== look.seed || next.color !== look.color || next.accentColor !== look.accentColor || next.intensity !== look.intensity || next.vignette !== look.vignette || next.grain !== look.grain || next.patternScale !== look.patternScale || next.patternAngle !== look.patternAngle;
      look = next;
      field.style.setProperty('--tint', next.color);
      field.style.setProperty('--period', `${22 / (next.speed || 1)}s`);
      field.style.setProperty('--accent-tint', next.accentColor ?? next.color);
      field.style.setProperty('--vignette-opacity', String((next.vignette ?? 62) / 100));
      field.style.setProperty('--grain-opacity', String((next.grain ?? 25) / 100));
      field.toggleAttribute('data-finish', next.vignette !== undefined || next.grain !== undefined);
      field.className = `field ${look.background}`;
      active = visible;
      field.toggleAttribute('data-paused', !visible || next.speed === 0);
      if (change) wake();
      else if (!motion.matches && next.speed > 0) schedule();
    },
    pause() { active = false; cancelAnimationFrame(request); request = lastFrame = 0; field.setAttribute('data-paused', ''); },
    dispose() {
      active = false;
      cancelAnimationFrame(request);
      observer?.disconnect();
      motion.removeEventListener('change', wake);
      document.removeEventListener('visibilitychange', wake);
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      gl = null;
    },
  };
}
