// Colour and masks, done by one shader. Works on premultiplied pixels, so transparent pictures keep clean edges.
import type { Grade, Mask, MaskShape } from '../../shared/types.ts'

const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = vec2(p.x, 1. - p.y);
  gl_Position = vec4(p * 2. - 1., 0, 1);
}`

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 result;
uniform sampler2D picture;
uniform vec2 size;      // drawn size in pixels
uniform vec2 texel;     // one source pixel
uniform bool graded;
uniform float exposure, contrast, highlights, shadows, saturation, temperature, tint, faded, split, sharpen, vignette;
uniform int shape;      // 0 means no mask
uniform vec2 centre, extent;
uniform float angle, feather, corner;
uniform bool inverted;

const vec3 LUMA = vec3(.2126, .7152, .0722);

vec3 straight(vec2 at) {
  vec4 c = texture(picture, at);
  return c.a > 0. ? c.rgb / c.a : vec3(0);
}

vec3 grade(vec3 c) {
  if (sharpen > 0.) {
    vec2 d = max(texel, 1. / size);
    vec3 around = (straight(uv + vec2(d.x, 0)) + straight(uv - vec2(d.x, 0)) + straight(uv + vec2(0, d.y)) + straight(uv - vec2(0, d.y))) / 4.;
    c = clamp(c + (c - around) * sharpen * 2., 0., 1.);
  }
  // Light and white balance work on linear light, like in a camera.
  vec3 light = pow(c, vec3(2.2)) * exp2(exposure * 2.);
  vec3 balance = vec3(1. + .35 * temperature + .12 * tint, 1. - .2 * tint, 1. - .35 * temperature + .12 * tint);
  light *= balance / dot(balance, LUMA);
  c = pow(clamp(light, 0., 1.), vec3(1. / 2.2));

  c = contrast > 0. ? mix(c, c * c * (3. - 2. * c), contrast) : mix(c, vec3(.5), -contrast * .6);
  float l = dot(c, LUMA);
  float low = 1. - smoothstep(0., .55, l);
  float high = smoothstep(.45, 1., l);
  c = shadows > 0. ? 1. - (1. - c) * (1. - shadows * low * l * 1.6) : c * (1. + shadows * low * .8);
  c = highlights > 0. ? 1. - (1. - c) * (1. - highlights * high * .7) : c * (1. + highlights * high * .4);
  l = dot(c, LUMA);
  c = mix(vec3(l), c, 1. + saturation);
  // Cool shadows, warm lights.
  c += split * .3 * l * (1. - l) * 4. * mix(vec3(-.6, .1, .35), vec3(.55, .1, -.55), smoothstep(.2, .8, l));
  c = mix(c, c * .78 + .12, faded);
  float far = length((uv - .5) * size) / length(size * .5);
  c *= 1. - vignette * .85 * smoothstep(.4, 1.05, far);
  return clamp(c, 0., 1.);
}

float box(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}
float heart(vec2 p) {
  p = vec2(abs(p.x) * .6036, .5518 - p.y * .5518);
  if (p.y + p.x > 1.) return length(p - vec2(.25, .75)) - .35355;
  vec2 a = p - vec2(0, 1);
  vec2 b = p - .5 * max(p.x + p.y, 0.);
  return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}
float star(vec2 p) {
  const vec2 k1 = vec2(.809016994, -.587785252);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.y = -p.y;
  p.x = abs(p.x);
  p -= 2. * max(dot(k1, p), 0.) * k1;
  p -= 2. * max(dot(k2, p), 0.) * k2;
  p.x = abs(p.x);
  p.y -= 1.;
  vec2 ba = .42 * vec2(-k1.y, k1.x) - vec2(0, 1);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0., 1.);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}

float mask() {
  vec2 p = (uv - .5 - centre) * size;
  float s = sin(angle), c = cos(angle);
  p = vec2(p.x * c + p.y * s, p.y * c - p.x * s);
  vec2 b = max(extent * size * .5, vec2(1));
  float small = min(b.x, b.y);
  float d = shape == 1 ? box(p, b, corner * small)
    : shape == 2 ? (length(p / b) - 1.) * small
    : shape == 3 ? p.y
    : shape == 4 ? abs(p.y) - b.y
    : shape == 5 ? heart(p / b) * small
    : star(p / b) * small;
  float soft = max(.75, feather * .5 * min(size.x, size.y));
  float inside = 1. - smoothstep(-soft, soft, d);
  return inverted ? 1. - inside : inside;
}

void main() {
  vec4 c = texture(picture, uv);
  if (graded && c.a > 0.) c.rgb = grade(c.rgb / c.a) * c.a;
  result = shape > 0 ? c * mask() : c;
}`

const SHAPES: MaskShape[] = ['rect', 'ellipse', 'line', 'band', 'heart', 'star']
const LIMIT = 4096

interface Engine {
  gl: WebGL2RenderingContext
  canvas: HTMLCanvasElement
  at: (name: string) => WebGLUniformLocation | null
  moving: WebGLTexture
  /** Pictures do not change, so they are sent to the graphics card once. */
  still: Map<CanvasImageSource, WebGLTexture>
}
let engine: Engine | null = null

function start(): Engine {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false })
  if (!gl) throw new Error('Браузер не дал доступ к видеокарте, а она нужна для масок и цвета. Включите аппаратное ускорение в настройках браузера.')
  canvas.addEventListener('webglcontextlost', () => (engine = null))
  const program = gl.createProgram()
  for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader error')
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  gl.useProgram(program)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const places = new Map<string, WebGLUniformLocation | null>()
  const at = (name: string) => {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name))
    return places.get(name)!
  }
  return { gl, canvas, at, moving: gl.createTexture(), still: new Map() }
}

function send({ gl, moving, still }: Engine, image: CanvasImageSource, shrink: boolean) {
  const fixed = image instanceof HTMLImageElement
  let texture = fixed ? still.get(image) : moving
  const known = fixed && !!texture
  if (!texture) {
    if (still.size >= 4) {
      const [oldest, old] = still.entries().next().value!
      gl.deleteTexture(old)
      still.delete(oldest)
    }
    still.set(image, (texture = gl.createTexture()))
  }
  gl.bindTexture(gl.TEXTURE_2D, texture)
  if (!known) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image as TexImageSource)
  // A picture drawn much smaller needs its reduced copies, otherwise fine detail flickers.
  if (shrink) gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, shrink ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
}

export const isGraded = (g?: Grade) => !!g && Object.values(g).some(v => Math.abs(v) > 1e-4)

export interface Processed {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

/** Applies colour and mask. The result takes the top left corner of the canvas and lives until the next call. */
export function applyEffects(source: { image: CanvasImageSource; width: number; height: number }, width: number, height: number, look: { color?: Grade; mask?: Mask; flipX?: boolean }): Processed {
  if (engine?.gl.isContextLost()) engine = null
  engine ??= start()
  const { gl, canvas, at } = engine
  const k = Math.min(1, LIMIT / Math.max(width, height))
  const w = Math.max(1, Math.round(width * k))
  const h = Math.max(1, Math.round(height * k))
  if (canvas.width < w) canvas.width = w
  if (canvas.height < h) canvas.height = h
  send(engine, source.image, source.width > w * 1.5)
  gl.viewport(0, canvas.height - h, w, h)
  gl.uniform2f(at('size'), w, h)
  gl.uniform2f(at('texel'), 1 / source.width, 1 / source.height)

  const { color, mask, flipX } = look
  const graded = isGraded(color)
  gl.uniform1i(at('graded'), Number(graded))
  if (graded) for (const [name, v] of Object.entries(color!)) gl.uniform1f(at(name === 'fade' ? 'faded' : name), v)
  gl.uniform1i(at('shape'), mask ? SHAPES.indexOf(mask.shape) + 1 : 0)
  if (mask) {
    // The picture is mirrored later, the mask must stay where the user has put it.
    const side = flipX ? -1 : 1
    gl.uniform2f(at('centre'), mask.x * side, mask.y)
    gl.uniform2f(at('extent'), mask.width, mask.height)
    gl.uniform1f(at('angle'), (mask.rotation * side * Math.PI) / 180)
    gl.uniform1f(at('feather'), mask.feather)
    gl.uniform1f(at('corner'), mask.round)
    gl.uniform1i(at('inverted'), Number(mask.invert))
  }
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  return { canvas, width: w, height: h }
}
