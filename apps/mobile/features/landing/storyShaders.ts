/**
 * How the homepage's squares move (`storySquares.ts`), worked out on the
 * graphics chip so thousands of them cost the page almost nothing.
 *
 * Each square has three places: where it sits in one part (`from`), its spot on
 * the icon written between two parts (`pen`), and where it lands in the next
 * (`to`). `uTurn` carries it across, `uIntro` is the page opening and `uEnding`
 * the page closing back into the logo's square. The curve is the app's: quick
 * to answer, soft to settle, with nothing that bounces (UI guide, section 6).
 */
export const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 from;
layout(location=1) in vec4 fromInk;
layout(location=2) in vec4 pen;
layout(location=3) in vec4 to;
layout(location=4) in vec4 toInk;
layout(location=5) in vec4 chance;
uniform vec4 uBoard;   // width, height, scale, pixel ratio
uniform vec4 uScreen;  // left, top, screen width, screen height
uniform vec4 uWave;
uniform float uTime, uTurn, uIntro, uEnding, uAlpha, uTall;
uniform vec2 uHome;    // the middle of the logo's square
out vec4 ink;

float seg(float x, float a, float b) { return clamp((x - a) / (b - a), 0., 1.); }
float smooth3(float t) { return t * t * (3. - 2. * t); }
float settle(float t) { return 1. - pow(1. - t, 3.); }

// An ink with no alpha marks a bar of sound, which moves by itself.
vec3 placed(vec4 at, vec4 colour) {
  if (colour.a > .5) return at.xyz;
  float along = at.x;
  float swell = .35 + .65 * sin(3.14159 * along);
  float level = abs(sin(along * 21. - uTime * 2.6) * .55 + sin(along * 53. - uTime * 4.1) * .45);
  return vec3(mix(uWave.x, uWave.y, along), uWave.z + at.y * uWave.w * swell * (.1 + .9 * level), at.z);
}

vec2 cloud(vec2 reach) {
  float angle = chance.x * 6.28318;
  return uBoard.xy * .5 + vec2(cos(angle), sin(angle)) * sqrt(chance.y) * reach;
}

void main() {
  vec3 a = placed(from, fromInk);
  vec3 b = placed(to, toInk);
  float leave = pen.w * .24 + chance.x * .03;
  float land = pen.w * .17 + chance.y * .03;
  float t1 = seg(uTurn, leave, leave + .2);
  float t2 = seg(uTurn, .54 + land, .74 + land);
  float e1 = settle(t1);
  float e2 = smooth3(t2);
  vec3 p = mix(mix(a, pen.xyz, e1), b, e2);

  // Paths bow a little, the way a hand reaches.
  vec2 q = pen.xy - a.xy;
  vec2 w = b.xy - pen.xy;
  float s1 = sin(3.14159 * e1) * (1. - e2);
  float s2 = sin(3.14159 * e2);
  float bow = .1 + .12 * (chance.z - .5);
  p.xy += vec2(-q.y, q.x) * s1 * bow + vec2(w.y, -w.x) * s2 * bow + (chance.zw - .5) * uBoard.x * .06 * (s1 + s2);
  float coloured = max(fromInk.a * (1. - seg(t1, 0., .12)), toInk.a * seg(t2, .5, .8));
  float speck = 3. + chance.w * uBoard.x * .004;

  if (uIntro < 1.) {
    float late = clamp(a.x / uBoard.x, 0., 1.) * .2 + chance.y * .12;
    float o = settle(seg(uIntro, chance.w * .1, .5 + chance.w * .12));
    float k = smooth3(seg(uIntro, .42 + late, .68 + late));
    p.xy = mix(mix(uHome, cloud(vec2(uBoard.x * .46, uTall * .4)), o), a.xy, k);
    p.z = mix(speck, a.z, k);
    coloured = fromInk.a * seg(k, .6, .92);
  }
  if (uEnding > 0.) {
    float g = settle(seg(uEnding, chance.w * .06, .4 + chance.w * .06));
    float e = smooth3(seg(uEnding, .36 + chance.z * .05, .72 + chance.z * .05));
    p.xy = mix(mix(p.xy, cloud(vec2(uBoard.x * .3, uTall * .26)), g), uHome, e);
    p.z = mix(p.z, speck, g);
  }

  vec2 s = (p.xy * uBoard.z + uScreen.xy) / uScreen.zw;
  gl_Position = vec4(s.x * 2. - 1., 1. - s.y * 2., 0., 1.);
  gl_PointSize = max(p.z * uBoard.z * uBoard.w, 1.);
  ink = vec4(mix(vec3(1., .992, .976), e2 > .5 ? toInk.rgb : fromInk.rgb, coloured), uAlpha * (1. - seg(uEnding, .72, .78)));
}`;

/** One flat square with softened corners. */
export const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 ink;
out vec4 colour;
void main() {
  vec2 q = abs(gl_PointCoord * 2. - 1.) - .6;
  float edge = length(max(q, 0.)) - .4;
  float a = ink.a * (1. - smoothstep(-.12, .06, edge));
  if (a < .01) discard;
  colour = vec4(ink.rgb * a, a);
}`;
