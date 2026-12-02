/* Ray shaping and noise adapted from Bhor ’26's SideRays shader. */
window.createAudienceRays = (canvas) => {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'low-power' });
  if (!gl) return () => {};

  const vertex = `#version 300 es
  const vec2 corners[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  void main() {
    gl_Position = vec4(corners[gl_VertexID], 0.0, 1.0);
  }`;

  const fragment = `#version 300 es
  precision highp float;
  uniform vec2 resolution;
  uniform float time;
  out vec4 fragColor;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), w.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), w.x), w.y);
  }

  float shafts(float u, float t, float seed, float aa) {
    float sway = 0.4 * sin(t * 0.31 + seed) + 0.24 * sin(t * 0.17 + seed * 2.3);
    float n = 0.7 * noise(vec2(u + sway + seed, t * 0.3))
      + 0.3 * noise(vec2(u * 2.4 + sway * 1.5 + seed * 1.7, t * 0.45 + 3.0));
    return mix(0.05, 1.0, mix(smoothstep(0.19, 0.81, n), 0.5, aa));
  }

  float rayFan(vec2 p, float aspect, float t) {
    vec2 v = p - vec2(aspect * 0.5 + 0.1, 0.62);
    float angle = mod(atan(v.y, v.x) + 2.48 + 3.14159265, 6.28318531) - 3.14159265;
    float u = angle * 8.0;
    float aa = smoothstep(0.12, 0.45, fwidth(u));
    float a = (angle + 0.14) / 0.78;
    float b = (angle - 0.14) / 0.9;
    float rays = exp(-1.4 * a * a) * shafts(u, t, 0.0, aa)
      + exp(-1.4 * b * b) * shafts(u * 0.83, t * 0.6, 17.0, aa);
    float distanceToSource = length(v);
    return rays / (1.0 + pow(distanceToSource / 0.36, 1.8));
  }

  void main() {
    float aspect = resolution.x / resolution.y;
    vec2 p = (gl_FragCoord.xy - 0.5 * resolution) / resolution.y;
    float primary = rayFan(p, aspect, 0.4 + time * 0.58);
    float secondary = rayFan(-p, aspect, 3.2 + time * 0.3);
    vec3 light = vec3(0.43, 0.58, 0.9) * primary * 0.105
      + vec3(0.39, 0.54, 0.87) * secondary * 0.048;
    fragColor = vec4(light, max(light.r, max(light.g, light.b)));
  }`;

  function buildProgram() {
    const program = gl.createProgram();
    if (!program) return null;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      if (!shader) {
        gl.deleteProgram(program);
        return null;
      }
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        gl.deleteProgram(program);
        return null;
      }
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    return {
      program,
      resolution: gl.getUniformLocation(program, 'resolution'),
      time: gl.getUniformLocation(program, 'time'),
    };
  }

  const durationMs = 4800;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let shader;
  let active = false;
  let startedAt = 0;
  let lastDraw = -Infinity;
  let frame = 0;

  function draw(now) {
    frame = 0;
    if (!active || document.hidden || gl.isContextLost()) return;
    shader ??= buildProgram();
    if (!shader) return;
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    const scale = Math.min(1, Math.sqrt(720000 / (clientWidth * clientHeight)));
    const width = Math.max(1, Math.round(clientWidth * scale));
    const height = Math.max(1, Math.round(clientHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const elapsed = Math.min(now - startedAt, durationMs);
    const still = motion.matches || elapsed >= durationMs;
    if (still || now - lastDraw >= 1000 / 30) {
      gl.viewport(0, 0, width, height);
      gl.useProgram(shader.program);
      gl.uniform2f(shader.resolution, width, height);
      gl.uniform1f(shader.time, motion.matches ? 0 : elapsed / 1000);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      lastDraw = now;
    }
    if (!still) schedule();
  }

  function schedule() {
    if (active && !document.hidden && !frame) frame = requestAnimationFrame(draw);
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  new ResizeObserver(schedule).observe(canvas);
  motion.addEventListener('change', schedule);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else schedule();
  });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    stop();
    shader = null;
  });
  canvas.addEventListener('webglcontextrestored', schedule);

  return (show) => {
    active = show;
    canvas.classList.toggle('hidden', !show);
    if (show) {
      startedAt = performance.now();
      lastDraw = -Infinity;
      schedule();
    } else {
      stop();
    }
  };
};
