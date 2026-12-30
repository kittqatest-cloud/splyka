// Colour and masks, done by one shader. Works on premultiplied pixels, so transparent pictures keep clean edges.
import type { ChromaKey, Effect, EffectKind, Grade, Lut, Mask, MaskShape } from '../../shared/types.ts'
import { lutTable } from '../luts.ts'
import { tr } from '../lang.ts'

const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = vec2(p.x, 1. - p.y);
  gl_Position = vec4(p * 2. - 1., 0, 1);
}`

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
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
uniform bool keyed;
uniform vec3 keyColor;
uniform float keyRange, keySoft;
uniform sampler3D table;
uniform float tableSize, tableShare;
uniform int effect;     // 0 means none
uniform float amount, moment;

const vec3 LUMA = vec3(.2126, .7152, .0722);

vec3 straight(vec2 at) {
  vec4 c = texture(picture, at);
  return c.a > 0. ? c.rgb / c.a : vec3(0);
}

float random(vec2 p) {
  p = fract(p * vec2(.1031, .1030) + 17.3);
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.y * 91.7);
}

vec2 tone(vec3 c) {
  return vec2(dot(c, vec3(-.1146, -.3854, .5)), dot(c, vec3(.5, -.4542, -.0458)));
}
// Colours are compared without brightness, so shadows on the screen disappear as well.
vec4 cut(vec4 c) {
  if (!keyed || c.a <= 0.) return c;
  vec3 s = c.rgb / c.a;
  float far = distance(tone(s), tone(keyColor));
  float keep = smoothstep(keyRange, keyRange + keySoft + .001, far);
  // The light of the screen on hair and shoulders loses its tint.
  float near = 1. - smoothstep(keyRange + keySoft, keyRange + keySoft + .25, far);
  if (keyColor.g >= keyColor.r && keyColor.g >= keyColor.b) s.g = mix(s.g, min(s.g, max(s.r, s.b)), near);
  else if (keyColor.b >= keyColor.r) s.b = mix(s.b, min(s.b, max(s.r, s.g)), near);
  else s.r = mix(s.r, min(s.r, max(s.g, s.b)), near);
  return vec4(s, 1) * c.a * keep;
}

vec2 bend(vec2 at) {
  if (effect == 3 || effect == 4) {
    // Strips jump sideways. In the glitch they do it in bursts, in the tape a little all the time.
    float tick = floor(moment * (effect == 3 ? 12. : 24.));
    float strip = floor(at.y * (effect == 3 ? 14. : 60.));
    float on = effect == 3 ? step(1. - .45 * amount, random(vec2(strip, tick))) * step(.35, random(vec2(tick, 7.))) : .06;
    at.x += (random(vec2(strip + 3., tick)) - .5) * .22 * amount * on;
  }
  if (effect == 5) {
    float cells = mix(160., 14., amount);
    vec2 grid = size.x > size.y ? vec2(cells, cells * size.y / size.x) : vec2(cells * size.x / size.y, cells);
    at = (floor(at * grid) + .5) / grid;
  }
  if (effect == 7) {
    vec2 shift = vec2(sin(moment * 31.) + sin(moment * 47. + 1.), sin(moment * 37. + 2.) + sin(moment * 53.)) * .5;
    at = (at - .5) / (1. + .1 * amount) + .5 + shift * .035 * amount;
  }
  return at;
}

vec4 take(vec2 at) {
  if (effect == 6) {
    // Points on a spiral over the reduced picture: wide and smooth, and still fast.
    float reach = .06 * amount;
    float level = max(0., log2(reach / max(texel.x, texel.y) / 4.));
    vec4 sum = vec4(0);
    for (int i = 0; i < 24; i++) {
      float r = sqrt((float(i) + .5) / 24.) * reach;
      float a = float(i) * 2.39996;
      sum += textureLod(picture, clamp(at + vec2(cos(a), sin(a) * size.x / size.y) * r, 0., 1.), level);
    }
    return sum / 24.;
  }
  if (effect >= 2 && effect <= 4) {
    float tick = floor(moment * 12.);
    float wide = effect == 2 ? .02 * amount : effect == 3 ? .025 * amount * step(.4, random(vec2(tick, 1.))) : .006 * amount;
    vec4 middle = texture(picture, at);
    vec4 red = texture(picture, at - vec2(wide, 0));
    vec4 blue = texture(picture, at + vec2(wide, 0));
    return vec4(red.r, middle.g, blue.b, max(middle.a, max(red.a, blue.a)));
  }
  return texture(picture, at);
}

vec3 finish(vec3 c) {
  float tick = floor(moment * 24.);
  float noise = random(uv * size + vec2(tick * 37., tick * 17.)) - .5;
  if (effect == 1) c += noise * .32 * amount * (1. - .5 * dot(c, LUMA));
  if (effect == 4) {
    c = mix(vec3(dot(c, LUMA)), c, 1. - .35 * amount);
    c *= 1. - .16 * amount * (.5 + .5 * sin(uv.y * min(size.y, 480.) * 3.14159));
    c += noise * .14 * amount + vec3(.03, .0, .04) * amount;
    float band = fract(moment * .13);
    c += .12 * amount * smoothstep(.04, 0., abs(uv.y - band)) * random(vec2(floor(uv.x * 90.), tick));
  }
  return clamp(c, 0., 1.);
}

vec3 grade(vec3 c, vec2 uv) {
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
  vec2 at = effect > 0 ? bend(uv) : uv;
  vec4 c = cut(take(at));
  if (c.a > 0.) {
    vec3 s = c.rgb / c.a;
    if (graded) s = grade(s, at);
    if (tableShare > 0.) s = mix(s, texture(table, (clamp(s, 0., 1.) * (tableSize - 1.) + .5) / tableSize).rgb, tableShare);
    if (effect > 0) s = finish(s);
    c.rgb = s * c.a;
  }
  result = shape > 0 ? c * mask() : c;
}`

const SHAPES: MaskShape[] = ['rect', 'ellipse', 'line', 'band', 'heart', 'star']
const EFFECTS: EffectKind[] = ['grain', 'split', 'glitch', 'vhs', 'pixels', 'blur', 'shake']
const LIMIT = 4096

interface Engine {
  gl: WebGL2RenderingContext
  canvas: HTMLCanvasElement
  at: (name: string) => WebGLUniformLocation | null
  moving: WebGLTexture
  /** Pictures do not change, so they are sent to the graphics card once. */
  still: Map<CanvasImageSource, WebGLTexture>
  tables: Map<string, WebGLTexture>
}
let engine: Engine | null = null

function start(): Engine {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false })
  if (!gl) throw new Error(tr('Браузер не дал доступ к видеокарте, а она нужна для масок и цвета. Включите аппаратное ускорение в настройках браузера.'))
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
  gl.uniform1i(at('table'), 1)
  return { gl, canvas, at, moving: gl.createTexture(), still: new Map(), tables: new Map() }
}

function send({ gl, moving, still }: Engine, image: CanvasImageSource, shrink: boolean) {
  const fixed = image instanceof HTMLImageElement
  let texture = fixed ? still.get(image) : moving
  const known = fixed && !!texture
  if (!texture) {
    // Quick shots come one after another, but four photos of 24 megapixels are as much as a graphics card should hold.
    const area = (i: CanvasImageSource) => (i as HTMLImageElement).naturalWidth * (i as HTMLImageElement).naturalHeight
    while (still.size >= 4 && (still.size >= 10 || [...still.keys()].reduce((n, i) => n + area(i as HTMLImageElement), 0) > 4e7)) {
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

/** Puts a colour table on the graphics card. False while its file is still on the way. */
function useTable({ gl, at, tables }: Engine, lut: Lut) {
  const table = lutTable(lut.id)
  if (!table) return false
  gl.activeTexture(gl.TEXTURE1)
  let texture = tables.get(lut.id)
  if (!texture) {
    tables.set(lut.id, (texture = gl.createTexture()))
    gl.bindTexture(gl.TEXTURE_3D, texture)
    const { size, data } = table
    const four = new Float32Array(size ** 3 * 4)
    for (let i = 0; i < size ** 3; i++) four.set([data[i * 3], data[i * 3 + 1], data[i * 3 + 2], 1], i * 4)
    // This setting is for pictures only: numbers are refused with it.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, size, size, size, 0, gl.RGBA, gl.FLOAT, four)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, name, gl.LINEAR)
    for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, name, gl.CLAMP_TO_EDGE)
  } else gl.bindTexture(gl.TEXTURE_3D, texture)
  gl.activeTexture(gl.TEXTURE0)
  gl.uniform1f(at('tableSize'), table.size)
  return true
}

/** What the shader can do to a clip. */
export interface Look {
  color?: Grade
  mask?: Mask
  key?: ChromaKey
  lut?: Lut
  effect?: Effect
  flipX?: boolean
}
export const hasLook = (l: Look) => !!l.mask || isGraded(l.color) || !!l.key || (!!l.lut && l.lut.strength > 0) || (!!l.effect && l.effect.amount > 0)

export const isGraded = (g?: Grade) => !!g && Object.values(g).some(v => Math.abs(v) > 1e-4)

export interface Processed {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

/** Applies colour, mask and effects. `moment` is the time inside the clip: moving effects depend on nothing else, so the export repeats the preview. The result takes the top left corner of the canvas and lives until the next call. */
export function applyEffects(source: { image: CanvasImageSource; width: number; height: number }, width: number, height: number, look: Look, moment = 0): Processed {
  if (engine?.gl.isContextLost()) engine = null
  engine ??= start()
  const { gl, canvas, at } = engine
  const k = Math.min(1, LIMIT / Math.max(width, height))
  const w = Math.max(1, Math.round(width * k))
  const h = Math.max(1, Math.round(height * k))
  if (canvas.width < w) canvas.width = w
  if (canvas.height < h) canvas.height = h
  const { color, mask, flipX, key, lut, effect } = look
  send(engine, source.image, source.width > w * 1.5 || effect?.kind === 'blur')
  gl.viewport(0, canvas.height - h, w, h)
  gl.uniform2f(at('size'), w, h)
  gl.uniform2f(at('texel'), 1 / source.width, 1 / source.height)

  const graded = isGraded(color)
  gl.uniform1i(at('graded'), Number(graded))
  if (graded) for (const [name, v] of Object.entries(color!)) gl.uniform1f(at(name === 'fade' ? 'faded' : name), v)
  gl.uniform1i(at('keyed'), Number(!!key))
  if (key) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(key.color.slice(i, i + 2), 16) / 255)
    gl.uniform3f(at('keyColor'), r, g, b)
    gl.uniform1f(at('keyRange'), key.range * 0.5)
    gl.uniform1f(at('keySoft'), key.soft * 0.3)
  }
  gl.uniform1f(at('tableShare'), lut && useTable(engine, lut) ? lut.strength : 0)
  gl.uniform1i(at('effect'), effect && effect.amount > 0 ? EFFECTS.indexOf(effect.kind) + 1 : 0)
  gl.uniform1f(at('amount'), effect?.amount ?? 0)
  gl.uniform1f(at('moment'), Math.max(0, moment))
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
