// Cinematic finish: bloom + golden god rays at quarter resolution, then one composite
// pass with ACES filmic curve, teal-orange split toning, soft vignette and grain.
import * as THREE from 'three';

const VERT = 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export function createPost(renderer) {
  const opts = { type: THREE.HalfFloatType };
  const target = new THREE.WebGLRenderTarget(4, 4, { ...opts, samples: 4 });
  let a = new THREE.WebGLRenderTarget(4, 4, opts), b = new THREE.WebGLRenderTarget(4, 4, opts);
  const pass = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false });

  const bright = pass({ tex: { value: null } }, `
    uniform sampler2D tex; varying vec2 v;
    void main(){
      vec3 c = texture2D(tex, v).rgb;
      float l = max(max(c.r, c.g), c.b);
      gl_FragColor = vec4(min(c * smoothstep(0.75, 1.6, l), vec3(6.0)), 1.0);
    }`);
  const blur = pass({ tex: { value: null }, dir: { value: new THREE.Vector2() } }, `
    uniform sampler2D tex; uniform vec2 dir; varying vec2 v;
    void main(){
      vec3 c = texture2D(tex, v).rgb * 0.227;
      c += (texture2D(tex, v + dir * 1.385).rgb + texture2D(tex, v - dir * 1.385).rgb) * 0.316;
      c += (texture2D(tex, v + dir * 3.231).rgb + texture2D(tex, v - dir * 3.231).rgb) * 0.070;
      gl_FragColor = vec4(c, 1.0);
    }`);

  const uniforms = {
    tex: { value: target.texture }, bloom: { value: null }, time: { value: 0 },
    exposure: { value: 1.05 }, flash: { value: 0 }, sunPos: { value: new THREE.Vector2(0.5, 0.9) }, rays: { value: 1 },
  };
  const grade = pass(uniforms, `
    uniform sampler2D tex, bloom; uniform vec2 sunPos; uniform float time, exposure, flash, rays; varying vec2 v;
    vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
    void main(){
      vec2 d = v - 0.5;
      float edge = dot(d, d);
      vec2 shift = d * edge * 0.008;                       // slight lens fringing at the edges
      vec3 c = vec3(texture2D(tex, v + shift).r, texture2D(tex, v).g, texture2D(tex, v - shift).b);
      c += texture2D(bloom, v).rgb * vec3(0.62, 0.46, 0.32);
      vec3 shaft = vec3(0.0);
      vec2 step = (sunPos - v) / 14.0;
      for (int i = 0; i < 14; i++) shaft += texture2D(bloom, v + step * float(i)).rgb * (1.0 - float(i) / 14.0);
      c += shaft * vec3(0.075, 0.048, 0.022) * rays;
      c = aces(c * exposure);
      c = pow(c, vec3(1.0/2.2));
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);           // filmic contrast
      c = mix(vec3(l), c, 0.88 + 0.2 * smoothstep(0.55, 0.9, l));
      c += vec3(-0.04, 0.012, 0.042) * (1.0 - smoothstep(0.0, 0.55, l));
      c += vec3(0.06, 0.02, -0.04) * smoothstep(0.4, 0.95, l);
      c = c * 0.95 + vec3(0.026, 0.03, 0.036);             // lifted blacks
      vec2 q = (v - vec2(0.5, 0.54)) * vec2(1.18, 0.94);
      c *= mix(1.0, 0.44, smoothstep(0.26, 0.74, length(q)));
      c += (fract(sin(dot(v * 1000.0 + fract(time), vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.028;
      c = mix(c, vec3(0.5, 0.08, 0.05), flash);
      gl_FragColor = vec4(c, 1.0);
    }`);

  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), grade);
  quad.frustumCulled = false; scene.add(quad);
  const size = new THREE.Vector2(), small = new THREE.Vector2();
  const draw = (material, out) => { quad.material = material; renderer.setRenderTarget(out); renderer.render(scene, camera); };
  return {
    uniforms,
    resize() {
      renderer.getDrawingBufferSize(size);
      target.setSize(size.x, size.y);
      small.set(Math.max(1, Math.round(size.x / 4)), Math.max(1, Math.round(size.y / 4)));
      a.setSize(small.x, small.y); b.setSize(small.x, small.y);
    },
    render(world, cam) {
      renderer.info.reset();
      renderer.setRenderTarget(target); renderer.render(world, cam);
      bright.uniforms.tex.value = target.texture; draw(bright, a);
      for (const spread of [1, 2.5]) {
        blur.uniforms.tex.value = a.texture; blur.uniforms.dir.value.set(spread / small.x, 0); draw(blur, b);
        blur.uniforms.tex.value = b.texture; blur.uniforms.dir.value.set(0, spread / small.y); draw(blur, a);
      }
      uniforms.bloom.value = a.texture;
      draw(grade, null);
    },
  };
}
