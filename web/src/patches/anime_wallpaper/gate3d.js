/** Ever-After: texture-free, bounded analytic 3D renderer (WebGL 1 / GLSL ES 1.00).
 * No ray marching, image downloads, dependencies, or screen-space door transforms.
 * Primary + reflected rays intersect the SAME solid, hinged door and metalwork.
 */
var GATE_CAMERA_GLSL = `
uniform vec2 uResolution;
uniform float uTime, uEnter, uOpen, uTravel;
void camera(out vec3 ro, out vec3 fw, out vec3 rt, out vec3 up, out float lens) {
  float z = max(5.6, 2.55 / (uResolution.x / uResolution.y));
  ro = vec3((0.28 + sin(uTime * 0.18) * 0.16) * (1.0 - uTravel),
    mix(1.60 + sin(uTime * 0.36) * 0.022, 1.28, uTravel),
    mix(z + cos(uTime * 0.18) * 0.035, -0.75, uTravel));
  vec3 target = mix(vec3(0.0, 1.05, 0.0), vec3(0.0, 1.28, -5.0), uTravel);
  fw = normalize(target - ro); rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  up = cross(rt, fw); lens = mix(0.445, 0.62, uTravel);
}
`;
var GATE_FRAGMENT_GLSL = `
precision highp float;
` + GATE_CAMERA_GLSL + `
const float FAR = 10000.0;
float hash(vec3 p) {
  p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
    mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
    mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  float f = 0.0, a = 0.53;
  for (int i = 0; i < 4; i++) { f += a * noise3(p); p = p.yzx * 2.03 + vec3(4.7,1.9,7.3); a *= 0.48; }
  return f;
}
float stars(vec3 d, float grid) {
  vec2 uv = vec2(atan(d.z, d.x) * 0.159155, asin(clamp(d.y,-1.0,1.0)) * 0.31831);
  vec2 cell = floor(uv * grid), f = fract(uv * grid);
  float seed = hash(vec3(cell, grid));
  vec2 center = vec2(0.18) + vec2(seed, hash(vec3(cell, grid + 9.0))) * 0.64;
  float radius = max(0.016, grid / uResolution.y * 0.32);
  float point = 1.0 - smoothstep(0.0, radius, length(f - center));
  return point * step(0.79, seed) * (0.65 + 0.35 * sin(uTime * (0.6 + seed) + seed * 71.0));
}
vec3 sky(vec3 ro, vec3 d) {
  float h = max(d.y, 0.0), horizon = exp(-h * 13.0);
  vec3 color = mix(vec3(0.012,0.023,0.061), vec3(0.135,0.09,0.23), exp(-h * 4.6));
  color += vec3(0.34,0.17,0.085) * horizon * (0.5 + 0.5 * exp(-pow(d.x + 0.45, 2.0) * 3.0));
  float galaxy = exp(-pow((d.x * 0.60 + d.y * 0.65 - d.z * 0.28 - 0.27) * 5.0, 2.0));
  float dust = fbm(d * 5.0 + vec3(0.0,0.0,uTime * 0.006));
  color += vec3(0.09,0.07,0.18) * galaxy * dust * smoothstep(0.0,0.35,h);
  float star = stars(d, 90.0) + stars(d, 180.0) * 0.6 + stars(d, 310.0) * 0.32;
  color += vec3(0.71,0.8,1.0) * star * smoothstep(0.025,0.32,h);
  // Intersect an elevated cloud stratum: world coordinates preserve parallax.
  vec3 cloudPos = ro * 0.07 + d * (2.4 / (h + 0.17));
  cloudPos += vec3(uTime * 0.014,0.0,uTime * 0.009);
  float cloud = smoothstep(0.42,0.78,fbm(cloudPos));
  color = mix(color, mix(vec3(0.025,0.038,0.08), vec3(0.42,0.25,0.27), horizon), cloud * 0.63);
  return color;
}
struct Hit { float t; vec3 n; vec3 p; float mat; };
float box(vec3 ro, vec3 rd, vec3 center, vec3 halfSize, out vec3 n) {
  vec3 inv = 1.0 / (rd + vec3(0.000001));
  vec3 a = (center - halfSize - ro) * inv, b = (center + halfSize - ro) * inv;
  vec3 lo = min(a,b), hi = max(a,b);
  float nearT = max(max(lo.x,lo.y),lo.z), farT = min(min(hi.x,hi.y),hi.z);
  if (farT < max(nearT,0.001)) return FAR;
  float t = nearT > 0.001 ? nearT : farT;
  vec3 q = ro + rd * t - center, edge = abs(q) / halfSize;
  n = edge.x > edge.y && edge.x > edge.z ? vec3(sign(q.x),0,0) :
    (edge.y > edge.z ? vec3(0,sign(q.y),0) : vec3(0,0,sign(q.z)));
  return t;
}
void solid(vec3 ro, vec3 rd, vec3 c, vec3 b, float mat, inout Hit hit) {
  vec3 n; float t = box(ro,rd,c,b,n);
  if (t < hit.t) { hit.t = t; hit.n = n; hit.mat = mat; hit.p = ro + rd * t; }
}
vec3 toDoor(vec3 p, float a) { return vec3(cos(a)*p.x + sin(a)*p.z, p.y, -sin(a)*p.x + cos(a)*p.z); }
vec3 fromDoor(vec3 p, float a) { return vec3(cos(a)*p.x - sin(a)*p.z, p.y, sin(a)*p.x + cos(a)*p.z); }
Hit door(vec3 ro, vec3 rd) {
  Hit hit; hit.t = FAR; hit.mat = 0.0; hit.n = vec3(0,0,1); hit.p = vec3(0);
  solid(ro,rd,vec3(-0.63,1.34,0),vec3(0.075,1.34,0.105),1.0,hit);
  solid(ro,rd,vec3(0.63,1.34,0),vec3(0.075,1.34,0.105),1.0,hit);
  solid(ro,rd,vec3(0,2.61,0),vec3(0.63,0.07,0.105),1.0,hit);
  solid(ro,rd,vec3(0,0.045,0),vec3(0.70,0.045,0.15),1.0,hit);
  float a = -mix(0.2094395,1.710423,uOpen);
  vec3 localRo = toDoor(ro - vec3(-0.55,0.0,0.025),a), localRd = toDoor(rd,a);
  Hit leaf; leaf.t = hit.t; leaf.mat = 0.0; leaf.n = vec3(0); leaf.p = vec3(0);
  solid(localRo,localRd,vec3(0.55,1.32,0),vec3(0.55,1.23,0.052),2.0,leaf);
  solid(localRo,localRd,vec3(0.98,1.27,0.085),vec3(0.025,0.085,0.027),3.0,leaf);
  solid(localRo,localRd,vec3(0.935,1.27,0.12),vec3(0.075,0.014,0.018),3.0,leaf);
  if (leaf.mat > 0.0) { hit = leaf; hit.n = fromDoor(leaf.n,a); }
  // The aperture looks into a remote world, not an opaque luminous card. Test
  // solids first even when the inward-swinging leaf crosses the aperture plane;
  // otherwise the portal slices the leaf in half and leaves a floating handle.
  if (abs(rd.z) > 0.0001) {
    float t = (-0.09 - ro.z) / rd.z; vec3 p = ro + rd * t;
    if (hit.mat < 0.5 && t > 0.001 && abs(p.x) < 0.556 && p.y > 0.085 && p.y < 2.55) {
      hit.t = t; hit.p = p; hit.n = vec3(0,0,1); hit.mat = 4.0;
    }
  }
  return hit;
}
vec3 surface(Hit hit, vec3 rd) {
  vec3 p = hit.p, n = hit.n;
  if (hit.mat > 3.5) {
    vec3 d = normalize(vec3(p.x * 1.3, p.y - 1.3, -1.0));
    float nebula = fbm(vec3(p.xy * 2.8, uTime * 0.07));
    float ribbon = exp(-pow((p.y - 0.72 - sin(p.x * 3.0 + uTime * 0.09) * 0.27) * 3.0,2.0));
    vec3 c = mix(vec3(0.17,0.08,0.48),vec3(0.64,0.29,0.74),nebula);
    c += vec3(1.7,0.91,0.35) * ribbon * (0.35 + nebula);
    c += vec3(1.4,1.25,0.9) * (stars(d,75.0) + stars(d,165.0) * 0.65);
    return c * (1.1 + uOpen * 1.0);
  }
  float grain = noise3(p * vec3(75.0,11.0,71.0));
  vec3 base = vec3(0.69,0.73,0.71);
  if (hit.mat > 1.5 && hit.mat < 2.5) {
    base = vec3(0.19,0.33,0.38);
    // Recessed wood panels and raised mouldings, evaluated in the leaf's local space.
    vec2 q = vec2(abs(p.x - 0.55), min(abs(p.y - 0.70),abs(p.y - 1.93)));
    float panel = max(q.x - 0.405, q.y - 0.44);
    base *= mix(0.69,1.0,smoothstep(-0.012,0.012,panel));
    base += vec3(0.10,0.16,0.17) * (1.0 - smoothstep(0.006,0.026,abs(panel)));
  }
  base *= 0.96 + grain * 0.08;
  vec3 light = normalize(vec3(-0.6,0.85,0.7));
  float diffuse = max(dot(n,light),0.0), rim = pow(1.0 - abs(dot(n,-rd)),3.0);
  vec3 color = base * (vec3(0.15,0.21,0.38) + vec3(0.56,0.61,0.76) * diffuse);
  color += vec3(0.55,0.29,0.11) * (0.07 + uOpen * 0.35) * (0.25 + rim);
  if (hit.mat > 2.5) {
    color = vec3(0.44,0.28,0.10) * (0.5 + diffuse);
    color += vec3(1.2,0.96,0.53) * pow(max(dot(reflect(-light,n),-rd),0.0),26.0);
  }
  return color;
}
vec3 water(vec3 ro, vec3 rd, float t) {
  vec3 p = ro + rd * t;
  // World-space wavelengths: perspective compresses them naturally at the horizon.
  float wave = fbm(vec3(p.xz * 1.8, uTime * 0.19));
  float fade = 1.0 / (1.0 + t * 0.12);
  vec3 n = normalize(vec3((sin(p.x*5.1 + p.z*3.2 + uTime)*0.036 + (wave-0.5)*0.08)*fade,
    1.0,(cos(p.z*6.0-p.x*2.0+uTime*0.8)*0.044 + sin(p.x*11.0+p.z*8.0-uTime)*0.014)*fade));
  vec3 refl = reflect(rd,n);
  vec3 color = sky(p,refl);
  Hit reflected = door(p + n * 0.008,refl);
  if (reflected.t < FAR) color = surface(reflected,refl) * 0.86;
  float fresnel = 0.34 + 0.66 * pow(1.0-max(dot(n,-rd),0.0),4.0);
  color = mix(vec3(0.016,0.037,0.073),color,fresnel);
  float path = exp(-pow((p.x - 0.45*(1.0-uOpen)) / (0.12 + max(p.z,0.0)*0.10 + uOpen*0.32),2.0));
  float ripples = pow(max(0.0,sin(p.z*23.0+wave*8.0+uTime*1.7)),14.0);
  color += vec3(1.0,0.59,0.23) * path * (0.06+uOpen*0.56) * (0.22+ripples*0.78) * exp(-abs(p.z)*0.15);
  float spec = pow(max(dot(reflect(-normalize(vec3(-0.6,0.42,-1.0)),n),-rd),0.0),96.0);
  color += vec3(0.77,0.65,0.87) * spec * 0.7;
  float contact = exp(-dot(p.xz * vec2(1.3,2.6),p.xz * vec2(1.3,2.6))) * 0.62;
  color *= 1.0-contact;
  if (abs(p.x)<2.0 && abs(p.z)<2.8) {
    Hit shadow = door(p + vec3(0,0.015,0),normalize(vec3(-0.6,1.0,0.5)));
    if (shadow.t < FAR && shadow.mat < 3.5) color *= 0.58;
  }
  return mix(color,vec3(0.19,0.16,0.27),1.0-exp(-t*0.0035));
}
float shafts(vec3 ro, vec3 rd, float limit) {
  // Six samples of an actual world-space light volume, clipped by the opaque hit.
  float light = 0.0, stepSize = min(limit,7.0) / 6.0;
  for (int i=0; i<6; i++) {
    vec3 p = ro + rd * ((float(i)+0.5)*stepSize);
    float z = max(p.z,0.0), cx = 0.50*(1.0-uOpen);
    float width = 0.025 + uOpen*0.44 + z*(0.045+uOpen*0.16);
    float cone = exp(-pow((p.x-cx)/width,2.0)) * exp(-pow((p.y-1.2)/(0.95+z*0.12),4.0));
    float stripes = 0.55 + 0.45 * pow(sin((p.x-cx)/(z+0.3)*29.0+uTime*0.13),2.0);
    light += cone * stripes * exp(-z*0.5) * step(0.12,p.z) * stepSize;
  }
  return light * (0.095 + uOpen*0.40);
}
void main() {
  vec3 ro,fw,rt,up; float lens; camera(ro,fw,rt,up,lens);
  vec2 uv = (2.0*gl_FragCoord.xy-uResolution) / uResolution.y;
  vec3 rd = normalize(fw + lens*(uv.x*rt+uv.y*up));
  float waterT = rd.y < -0.0001 ? -ro.y/rd.y : FAR;
  Hit hit = door(ro,rd);
  vec3 color; float limit = min(waterT,18.0);
  // Do not evaluate a cloud/reflection pass underneath an opaque door pixel.
  if (hit.t < min(waterT,FAR)) { color = surface(hit,rd); limit = hit.t; }
  else if (waterT < 150.0) color = water(ro,rd,waterT);
  else color = sky(ro,rd);
  color += vec3(1.0,0.66,0.30) * shafts(ro,rd,limit);
  float bloom = smoothstep(0.68,0.96,uEnter);
  color += vec3(1.8,1.35,0.75)*bloom;
  color = 1.0-exp(-color*1.4);
  color = pow(max(color,vec3(0)),vec3(0.86));
  color *= 1.0 - min(dot(uv*0.23,uv*0.23),0.24)*(1.0-bloom);
  color += (hash(vec3(gl_FragCoord.xy,0))-0.5)/255.0;
  color = mix(color,vec3(1.0,0.98,0.91),bloom*bloom);
  gl_FragColor = vec4(color,1.0);
}
`;

function createBuiltinGate3D(overlay, unmounted) {
  var canvas, gl, context, program, particleProgram, quad, particles, uniforms, particleUniforms, quadAttribute, particleAttribute;
  var width=1, height=1, ratio=1, raf=0, nextFrame=0, closed=false, lostHandler;
  var start=window.performance.now(), enterAt=null, average=16.7, last=0, samples=0, budget=900000;
  var seeds=[], sprite=doc.createElement('canvas'); sprite.width=sprite.height=48;
  for (var i=0; i<48; i++) seeds.push(((i*37+11)%101)/101,((i*61+7)%103)/103,((i*43+17)%107)/107);
  function makeCanvas() {
    var next=doc.createElement('canvas'); next.className='agy-anime-gate3d'; next.setAttribute('aria-hidden','true');
    if (canvas) canvas.replaceWith(next); else overlay.appendChild(next);
    canvas=next;
  }
  function shader(type, source) {
    var s=gl.createShader(type); gl.shaderSource(s,source); gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) { var error=gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error(error); }
    return s;
  }
  function link(vertex,fragment) {
    var v, f, p;
    try {
      v=shader(gl.VERTEX_SHADER,vertex); f=shader(gl.FRAGMENT_SHADER,fragment); p=gl.createProgram();
      gl.attachShader(p,v); gl.attachShader(p,f); gl.linkProgram(p);
      if (!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    } catch (error) { if (p) gl.deleteProgram(p); throw error; }
    finally { if (v) gl.deleteShader(v); if (f) gl.deleteShader(f); }
  }
  function locations(p) {
    var values={}; ['uResolution','uTime','uEnter','uOpen','uTravel'].forEach(function (name) { values[name]=gl.getUniformLocation(p,name); }); return values;
  }
  function releaseGL() {
    if (!gl) return;
    if (lostHandler) canvas.removeEventListener('webglcontextlost',lostHandler);
    if (quad) gl.deleteBuffer(quad); if (particles) gl.deleteBuffer(particles);
    if (program) gl.deleteProgram(program); if (particleProgram) gl.deleteProgram(particleProgram);
    var lose=gl.getExtension('WEBGL_lose_context'); if (lose && !gl.isContextLost()) lose.loseContext();
    gl=null; quad=particles=program=particleProgram=null; lostHandler=null;
  }
  function fallback() {
    releaseGL(); makeCanvas(); context=canvas.getContext('2d',{alpha:false}); canvas.dataset.renderer='canvas2d';
    var c=sprite.getContext('2d');
    if (c) {
      var glow=c.createRadialGradient(24,24,0,24,24,24); glow.addColorStop(0,'#fff9e5');
      glow.addColorStop(0.12,'#fff3cfdf'); glow.addColorStop(0.35,'#ffe2ad50'); glow.addColorStop(1,'#ffe2ad00');
      c.fillStyle=glow; c.fillRect(0,0,48,48);
    }
  }
  makeCanvas();
  try {
    gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:'high-performance'});
    if (!gl) throw new Error('WebGL unavailable');
    program=link('attribute vec2 aPosition; void main(){gl_Position=vec4(aPosition,0,1);}',GATE_FRAGMENT_GLSL);
    particleProgram=link('precision highp float;\n'+GATE_CAMERA_GLSL+`
      attribute vec3 aSeed; varying float vAlpha;
      void main(){
        vec3 ro,fw,rt,up; float lens; camera(ro,fw,rt,up,lens);
        vec3 p=vec3((aSeed.x-0.5)*7.0+sin(uTime*0.15+aSeed.z*16.0)*0.1,
          mod(aSeed.y*3.4+uTime*(0.035+aSeed.z*0.055),3.4)-0.1,1.25+aSeed.z*4.3);
        vec3 q=p-ro; float z=dot(q,fw);
        gl_Position=vec4(dot(q,rt)/(lens*uResolution.x/uResolution.y),dot(q,up)/lens,z-0.02,z);
        gl_PointSize=clamp((0.009+aSeed.y*0.018)*uResolution.y/max(z,0.1),1.5,48.0);
        vAlpha=step(0.05,z)*(0.28+0.2*sin(uTime+aSeed.x*36.0))*(1.0-smoothstep(0.65,1.0,uEnter));
      }`, `precision mediump float; varying float vAlpha;
      void main(){vec2 p=gl_PointCoord*2.0-1.0; float r=dot(p,p);
        float glow=exp(-r*5.0)*0.36+exp(-r*60.0)*0.64;
        gl_FragColor=vec4(vec3(1.0,0.84,0.57)*glow*vAlpha,1.0);}`);
    uniforms=locations(program); particleUniforms=locations(particleProgram);
    quadAttribute=gl.getAttribLocation(program,'aPosition'); particleAttribute=gl.getAttribLocation(particleProgram,'aSeed');
    quad=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,quad); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    particles=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,particles); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(seeds),gl.STATIC_DRAW);
    canvas.dataset.renderer='webgl';
    lostHandler=function (event) { event.preventDefault(); if (!closed) { fallback(); resize(); } };
    canvas.addEventListener('webglcontextlost',lostHandler);
  } catch (error) { window.console.warn('Ever-After WebGL fallback:',error.message); fallback(); }
  // Cubic-bezier(.2,.65,.3,1), inverted in x (not a CSS transform on a flat card).
  function ease(p) {
    p=Math.min(1,Math.max(0,p)); var t=p;
    for(var i=0;i<5;i++) { var x=0.6*t-0.3*t*t+0.7*t*t*t, d=0.6-0.6*t+2.1*t*t; t=Math.min(1,Math.max(0,t-(x-p)/d)); }
    return 1.95*t-0.9*t*t-0.05*t*t*t;
  }
  function values(now) {
    var p=enterAt===null || state.reducedMotion ? 0 : Math.min(1,Math.max(0,now-enterAt)/950);
    return {time:state.reducedMotion?0:(now-start)/1000, p:p, open:ease(p/0.63), travel:Math.pow(Math.max(0,(p-0.18)/0.82),1.5)};
  }
  function upload(p,loc,v) {
    gl.useProgram(p); gl.uniform2f(loc.uResolution,canvas.width,canvas.height);
    gl.uniform1f(loc.uTime,v.time); gl.uniform1f(loc.uEnter,v.p); gl.uniform1f(loc.uOpen,v.open); gl.uniform1f(loc.uTravel,v.travel);
  }
  function draw(now) {
    var v=values(now);
    if (gl) {
      gl.viewport(0,0,canvas.width,canvas.height); gl.disable(gl.BLEND);
      upload(program,uniforms,v); gl.bindBuffer(gl.ARRAY_BUFFER,quad);
      var a=quadAttribute; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
      gl.drawArrays(gl.TRIANGLES,0,3); gl.disableVertexAttribArray(a);
      upload(particleProgram,particleUniforms,v); gl.bindBuffer(gl.ARRAY_BUFFER,particles);
      a=particleAttribute; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a,3,gl.FLOAT,false,0,0);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE); gl.drawArrays(gl.POINTS,0,48); gl.disable(gl.BLEND); gl.disableVertexAttribArray(a);
    } else if (context) drawFallback(v);
  }
  /** Software fallback still projects 3D box faces and a hinged, mirrored leaf. */
  function drawFallback(v) {
    var c=context, w=width, h=height, z=Math.max(5.6,2.55/(w/h)), travel=v.travel;
    var ro=[(0.28+Math.sin(v.time*0.18)*0.16)*(1-travel),(1.60+Math.sin(v.time*0.36)*0.022)*(1-travel)+1.28*travel,(z+Math.cos(v.time*0.18)*0.035)*(1-travel)-0.75*travel];
    function norm(p) { var l=Math.hypot(p[0],p[1],p[2]); return p.map(function(x){return x/l;}); }
    function dot(a,b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
    var fw=norm([-ro[0],1.05*(1-travel)+1.28*travel-ro[1],-5*travel-ro[2]]), rt=norm([-fw[2],0,fw[0]]);
    var up=[-rt[2]*fw[1],rt[2]*fw[0]-rt[0]*fw[2],rt[0]*fw[1]], lens=0.445+0.175*travel;
    function project(p) { var q=[p[0]-ro[0],p[1]-ro[1],p[2]-ro[2]], depth=dot(q,fw); return depth<0.03?null:[w/2+dot(q,rt)/depth*h/(2*lens),h/2-dot(q,up)/depth*h/(2*lens),depth]; }
    function polygon(points,fill) { var pts=points.map(project); if(pts.some(function(p){return !p;}))return;
      c.fillStyle=fill; c.beginPath(); pts.forEach(function(p,i){if(i)c.lineTo(p[0],p[1]);else c.moveTo(p[0],p[1]);}); c.closePath(); c.fill(); }
    var horizon=h*(0.5+fw[1]/(2*lens));
    var sky=c.createLinearGradient(0,0,0,horizon); sky.addColorStop(0,'#070b18'); sky.addColorStop(0.58,'#182345'); sky.addColorStop(0.85,'#55415b'); sky.addColorStop(1,'#af7d66');
    c.fillStyle=sky; c.fillRect(0,0,w,h);
    for(var i=0;i<90;i++) { var sx=((i*73)%97)/97*w, sy=((i*41)%101)/101*horizon;
      c.globalAlpha=(0.2+0.45*(0.5+Math.sin(v.time*(0.6+i%3)+i)*0.5))*(1-sy/h);
      c.fillStyle='#d7e3ff'; c.fillRect(sx,sy,i%9===0?1.5:0.8,i%9===0?1.5:0.8); }
    c.globalAlpha=1;
    var water=c.createLinearGradient(0,horizon,0,h); water.addColorStop(0,'#756079'); water.addColorStop(0.17,'#2c344f'); water.addColorStop(1,'#09182c');
    c.fillStyle=water; c.fillRect(0,horizon,w,h-horizon);
    // Mirrored geometry is clipped to the water. Its perspective is not a CSS flip.
    var a=-(12+86*v.open)*Math.PI/180, faces=[];
    function leaf(p) { return [-0.55+Math.cos(a)*p[0]-Math.sin(a)*p[2],p[1],0.025+Math.sin(a)*p[0]+Math.cos(a)*p[2]]; }
    function boxFaces(center,size,color,transform) {
      var vertices=[]; for(var n=0;n<8;n++){var p=center.map(function(x,j){return x+size[j]*((n>>j)&1?1:-1);});vertices.push(transform?transform(p):p);}
      [[0,2,3,1],[4,5,7,6],[0,4,6,2],[1,3,7,5],[0,1,5,4],[2,6,7,3]].forEach(function(indices,index){
        faces.push({points:indices.map(function(k){return vertices[k];}),color:color[index%color.length]}); });
    }
    boxFaces([-0.63,1.34,0],[0.075,1.34,0.105],['#82949e','#bac1bd','#405775']);
    boxFaces([0.63,1.34,0],[0.075,1.34,0.105],['#82949e','#c7c7bd','#405775']);
    boxFaces([0,2.61,0],[0.63,0.07,0.105],['#82949e','#c7c7bd','#405775']);
    boxFaces([0,0.045,0],[0.70,0.045,0.15],['#82949e','#b8bdbb','#405775']);
    boxFaces([0.55,1.32,0],[0.55,1.23,0.052],['#254557','#52747c','#213746'],leaf);
    [0.70,1.93].forEach(function(y){boxFaces([0.55,y,0.06],[0.405,0.44,0.012],['#2d4b60','#41616d','#69838b'],leaf);});
    boxFaces([0.98,1.27,0.10],[0.025,0.085,0.03],['#b89c65','#f7daa0','#8d744d'],leaf);
    boxFaces([0.935,1.27,0.14],[0.075,0.014,0.018],['#b89c65','#f7daa0','#8d744d'],leaf);
    var portal=c.createLinearGradient(0,h*0.2,0,h*0.74); portal.addColorStop(0,'#443084'); portal.addColorStop(0.52,'#aa6998'); portal.addColorStop(0.80,'#ffdc91'); portal.addColorStop(1,'#80618b');
    var aperture=[[-0.556,0.085,-0.09],[0.556,0.085,-0.09],[0.556,2.55,-0.09],[-0.556,2.55,-0.09]];
    function paint(reflect) {
      polygon(aperture.map(function(p){return [p[0],reflect?-p[1]:p[1],p[2]];}),portal);
      var sorted=faces.map(function(face){var pts=face.points.map(function(p){return [p[0],reflect?-p[1]:p[1],p[2]];});
        return {points:pts,color:face.color,depth:pts.reduce(function(sum,p){var q=project(p);return sum+(q?q[2]:0);},0)/pts.length};});
      sorted.sort(function(a,b){return b.depth-a.depth;}); sorted.forEach(function(face){polygon(face.points,face.color);});
    }
    c.save(); c.beginPath(); c.rect(0,horizon,w,h-horizon); c.clip(); c.globalAlpha=0.32; paint(true); c.restore();
    for(var j=0;j<56;j++) { var depth=ro[2]-0.25-Math.pow(j/55,2)*25;
      var p=project([0,0,depth]); if(!p||p[1]<horizon)continue;
      var span=h/p[2]*0.085, px=w*0.5+Math.sin(j*7.9+v.time*0.7)*w*0.45;
      c.strokeStyle='rgba(193,194,220,'+(0.04+(1-j/56)*0.12)+')'; c.lineWidth=0.7;
      c.beginPath();c.moveTo(px-span,p[1]);c.lineTo(px+span,p[1]);c.stroke();
      c.strokeStyle='rgba(255,216,145,'+(0.08+v.open*0.35)+')'; c.beginPath();c.moveTo(w/2-span*(0.4+v.open),p[1]);c.lineTo(w/2+span*(0.4+v.open),p[1]);c.stroke(); }
    polygon([[-0.7,0.005,-0.1],[0.7,0.005,-0.1],[1.15,0.005,1.4],[-0.4,0.005,1.4]],'#050c1955'); paint(false);
    for(var k=0;k<48;k++) {var idx=k*3, pt=project([(seeds[idx]-0.5)*7,((seeds[idx+1]*3.4+v.time*(0.035+seeds[idx+2]*0.055))%3.4)-0.1,1.25+seeds[idx+2]*4.3]);
      if(!pt)continue;var size=Math.min(32,Math.max(1.5,h*0.018/pt[2]));c.globalAlpha=0.25+Math.sin(v.time+k)*0.12;c.drawImage(sprite,pt[0]-size,pt[1]-size,size*2,size*2); }
    c.globalAlpha=1;
    if(v.p>0.68){c.fillStyle='rgba(255,248,226,'+Math.min(1,(v.p-0.68)/0.28)+')';c.fillRect(0,0,w,h);}
  }
  function stop() { if(raf)window.cancelAnimationFrame(raf); raf=0;nextFrame=0;last=0; }
  function frame(now) {
    raf=0;if(closed)return;
    if(!overlay.isConnected||doc.hidden||state.suspended||state.destroyed){unmounted();return;}
    // The render clock owns completion too: a throttled timer task must not
    // leave a transparent gate/context rendering forever after the camera cut.
    if(enterAt!==null && now-enterAt>=950){unmounted();return;}
    if(!nextFrame||now+0.4>=nextFrame){
      if(last && enterAt===null){average=average*0.94+Math.min(100,now-last)*0.06;samples++;}
      last=now;draw(now);
      nextFrame=nextFrame?nextFrame+1000/60:now+1000/60;if(nextFrame<now-20)nextFrame=now+1000/60;
      // Observed presentation cadence, not JS submission time, includes GPU pressure.
      if(gl && samples>50 && average>23 && budget>420000){budget=Math.max(420000,budget*0.72);samples=0;average=16.7;resize();return;}
    }
    if(!state.reducedMotion)raf=window.requestAnimationFrame(frame);
  }
  function syncMotion() {
    stop();if(closed||!overlay.isConnected||doc.hidden||state.suspended||state.destroyed)return;
    draw(window.performance.now());if(!state.reducedMotion)raf=window.requestAnimationFrame(frame);
  }
  function resize() {
    if(closed)return;width=Math.max(1,overlay.clientWidth||window.innerWidth);height=Math.max(1,overlay.clientHeight||window.innerHeight);
    ratio=Math.min(Math.max(window.devicePixelRatio||1,0.25),1.75,Math.sqrt((gl?budget:650000)/(width*height)));
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    if(context)context.setTransform(ratio,0,0,ratio,0,0);syncMotion();
  }
  return {resize:resize,syncMotion:syncMotion,enter:function(){if(enterAt===null){enterAt=window.performance.now();syncMotion();}},
    dispose:function(){if(closed)return;closed=true;stop();releaseGL();canvas.width=canvas.height=sprite.width=sprite.height=1;}};
}
