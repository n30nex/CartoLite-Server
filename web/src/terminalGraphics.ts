import { revealScene } from './sceneMotion';
import type { CustomLayerInterface, Map as LibreMap } from 'maplibre-gl';

const VERTEX = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
// Classify geography once per character. The screen pass decodes each dot mask.
const INK = `int ink(vec3 c){
 if(max(c.r,max(c.g,c.b))<26./255.)return 0;
 if(c.b>c.r*1.8&&c.b>c.g*1.6)return 1;
 if(max(c.r,max(c.g,c.b))<100./255.&&c.g>c.r*1.5&&c.g>c.b*1.2)return 9;
 if(max(c.r,max(c.g,c.b))<65./255.&&max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b))<5./255.)return 10;
 if(max(c.r,max(c.g,c.b))<100./255.)return 3;
 if(min(c.r,min(c.g,c.b))>max(c.r,max(c.g,c.b))*.7)return 2;
 if(c.r>c.g*1.25&&c.b>c.g*1.12)return 6;
 if(c.r>c.b*1.3&&c.g>c.b*1.15)return 5;
 if(c.g>c.r*1.2&&c.g>c.b*.9)return 4;
 if(c.b>c.r*1.1&&c.r>c.g*.9)return 8;
 if(c.b>c.r*1.1)return 7;return 2;
}`;
const CELLS = `#version 300 es
precision highp float;precision highp int;
uniform sampler2D terminal_scene;uniform vec2 grid;uniform int ascii;uniform int dotRows;
out vec4 result;
${INK}
int at(vec2 p){return ink(texture(terminal_scene,clamp(p,vec2(0),vec2(1))).rgb);}
int rank(int k){return k==0?-1:k==1||k==9||k==10?0:k==3?1:k==11?2:3;}
void main(){
 vec2 cell=floor(gl_FragCoord.xy),stepSize=1./(grid*vec2(2,4));
 int mask=0,color=0,priority=-1,count=0;
 int bits[8]=int[8](1,8,2,16,4,32,64,128);
 // Keep the row count dynamic so cold WebKit drivers can avoid unrolling the full classifier.
 for(int y=0;y<dotRows;y++)for(int x=0;x<2;x++){
  vec2 p=(cell+vec2((float(x)+.5)/2.,(3.5-float(y))/4.))/grid;
  // Conservative coverage: thin roads/routes must not fall between dot centres.
  int k=at(p);
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
   if(i==0&&j==0)continue; // Already classified at p.
   int sampleInk=at(p+vec2(i,j)*stepSize/3.);
   if(rank(sampleInk)>rank(k))k=sampleInk;
  }
  if((k==0||k==9||k==10)&&(at(p+vec2(stepSize.x,0))==1||at(p-vec2(stepSize.x,0))==1||at(p+vec2(0,stepSize.y))==1||at(p-vec2(0,stepSize.y))==1))k=11;
  int priorityNow=rank(k);
  if(k==0||priorityNow<priority)continue;
  // Do not recolour every water/land dot when a bright route crosses one dot.
  if(priorityNow>priority){mask=0;count=0;color=k;priority=priorityNow;}
  if((k==9||k==10)&&(x+y)%2==0)continue;
  mask|=bits[y*2+x];count++;
 }
 int glyph=ascii==1&&mask!=0?(color==1?260:count<3?257:count<6?258:259):mask;
 result=vec4(float(glyph%16)/255.,float(glyph/16)/255.,float(color)/255.,1);
}`;
const GLYPHS = `#version 300 es
precision highp float;precision highp int;
uniform highp sampler2D cells;uniform sampler2D glyphs;uniform sampler2D terminal_scene;uniform vec2 grid;uniform vec2 viewport;uniform vec3 colors[12];uniform int mode;uniform float brightness;
out vec4 result;
${INK}
void main(){
 if(mode==3){
  vec2 uv=gl_FragCoord.xy/viewport;int k=ink(texture(terminal_scene,uv).rgb);
  float edge=0.,shore=0.;vec2 stepSize=vec2(1.5)/viewport;
  for(int i=0;i<4;i++) {vec2 p=uv+vec2(i<2?(i==0?stepSize.x:-stepSize.x):0.,i>1?(i==2?stepSize.y:-stepSize.y):0.);int next=ink(texture(terminal_scene,clamp(p,vec2(0),vec2(1))).rgb);if(next!=k)edge=1.;if(k!=1&&next==1)shore=1.;}
  result=vec4(mix(mix(colors[0],colors[k]*brightness,1.-edge*.4),colors[11]*brightness,shore),1);return;
 }
 vec2 p=gl_FragCoord.xy/viewport*grid;
 vec3 cell=floor(texture(cells,(floor(p)+.5)/grid).rgb*255.+.5);
 vec2 local=clamp(vec2(fract(p.x),1.-fract(p.y)),vec2(.5/24.,.5/40.),vec2(1.-.5/24.,1.-.5/40.));
 float coverage;
 if(mode==1){
  int glyph=int(cell.x+cell.y*16.);
  coverage=glyph==0?0.:texture(glyphs,vec2((float(glyph-257)+local.x)*.25,local.y)).a;
 }else{
  // Decode the 2x4 Braille cell directly. Default dots and blocks do not
  // depend on a canvas texture upload during the first map frame.
  int bits[8]=int[8](1,8,2,16,4,32,64,128);
  vec2 dotPos=local*vec2(2.,4.);
  int bit=bits[int(dotPos.y)*2+int(dotPos.x)];
  bool lit=(int(cell.x+cell.y*16.)&bit)!=0;
  vec2 pixel=fract(dotPos)*vec2(12.,10.);
  bool dotInk=pixel.x>=3.&&pixel.x<9.&&pixel.y>=2.&&pixel.y<8.;
  coverage=lit&&(mode==2||dotInk)?1.:0.;
 }
 result=vec4(mix(colors[0],colors[int(cell.z)]*brightness,coverage),1);
}`;

export function terminalGraphics(map: LibreMap, config: () => { columns: number; rows: number; mode: number; colors: Float32Array<ArrayBuffer>; brightness: number; font: string }, frame: () => void, failure: () => void, enabled: () => boolean) {
  let gl: WebGL2RenderingContext | undefined, programs: WebGLProgram[] = [], textures: WebGLTexture[] = [], shaders: WebGLShader[] = [];
  let framebuffer: WebGLFramebuffer | null = null, vao: WebGLVertexArrayObject | null = null;
  let locations: Record<string, WebGLUniformLocation | null>[] = [], width = 0, height = 0, columns = 0, rows = 0, disposed = false, lastLabels = 0;
  let uploadedPalette: Float32Array | undefined;
  let settleFrame = 0;
  // WebKit may finish the final tile and first shader link in the same frame.
  // Render once after the map settles, outside the current compositor pass.
  function recapture() {
    settleFrame = requestAnimationFrame(() => {
      settleFrame = 0;
      if (!disposed && enabled() && map.getLayer(layer.id)) map.triggerRepaint();
    });
  }
  const metrics = map.getContainer().dataset;
  let firstFrame = true;
  let atlasFont = '';
  let parallel: KHR_parallel_shader_compile | null = null, compileStarted = 0;
  function release() {
    if (gl) {
      for (const p of programs) gl.deleteProgram(p);
      for (const t of textures) gl.deleteTexture(t);
      for (const s of shaders) gl.deleteShader(s);
      gl.deleteFramebuffer(framebuffer); gl.deleteVertexArray(vao);
    }
    map.off('idle', recapture);
    cancelAnimationFrame(settleFrame);
    settleFrame = 0;
    uploadedPalette = undefined;
    programs = []; textures = []; shaders = []; locations = []; framebuffer = vao = null;
    width = height = columns = rows = 0; atlasFont='';
    parallel=null;compileStarted=0;metrics.terminalRenderer='preparing';
  }
  function initialize(g: WebGL2RenderingContext) {
    parallel=g.getExtension('KHR_parallel_shader_compile');compileStarted=performance.now();
    metrics.terminalRenderer='preparing';
    for (const fragment of [CELLS, GLYPHS]) {
      const p = g.createProgram(); if (!p) throw new Error('Terminal program unavailable'); programs.push(p);
      for (const [type, source] of [[g.VERTEX_SHADER, VERTEX], [g.FRAGMENT_SHADER, fragment]] as const) {
        const s = g.createShader(type); if (!s) throw new Error('Terminal shader unavailable'); shaders.push(s);
        g.shaderSource(s, source); g.compileShader(s);
        g.attachShader(p, s);
      }
      g.linkProgram(p);
    }
  }
  function ready(g: WebGL2RenderingContext): boolean {
    if(locations.length)return true;
    if(parallel&&programs.some(p=>!g.getProgramParameter(p,parallel!.COMPLETION_STATUS_KHR))){
      if(performance.now()-compileStarted>15_000)throw new Error('Terminal preparation timed out');
      map.triggerRepaint();return false;
    }
    // Validate only once compilation is complete; querying these statuses
    // immediately after compile/link can stall the page for several seconds.
    for(const s of shaders)if(!g.getShaderParameter(s,g.COMPILE_STATUS))throw new Error('Terminal shader unavailable');
    for(const p of programs){
      if(!g.getProgramParameter(p,g.LINK_STATUS))throw new Error('Terminal program unavailable');
      locations.push(Object.fromEntries(['terminal_scene','grid','ascii','dotRows','cells','glyphs','viewport','colors[0]','mode','brightness'].map(name => [name,g.getUniformLocation(p,name)])));
    }
    for (const s of shaders) g.deleteShader(s); shaders = [];
    framebuffer = g.createFramebuffer(); vao = g.createVertexArray();
    if (!framebuffer || !vao) throw new Error('Terminal surface unavailable');
    for (let i = 0; i < 3; i++) {
      const t = g.createTexture(); if (!t) throw new Error('Terminal texture unavailable'); textures.push(t);
      g.bindTexture(g.TEXTURE_2D, t);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    }
    return true;
  }
  function updateFont(g: WebGL2RenderingContext, font: string) {
    if(atlasFont===font)return;
    const atlas = document.createElement('canvas'); atlas.width = 96; atlas.height = 40;
    const ctx = atlas.getContext('2d'); if (!ctx) throw new Error('Terminal font unavailable');
    ctx.font = font; ctx.textBaseline = 'top'; ctx.fillStyle = '#fff'; ctx.textAlign='center';
    ['.','+','#',':'].forEach((glyph, index) => ctx.fillText(glyph, index * 24 + 12, 0, 24));
    g.activeTexture(g.TEXTURE2);g.bindTexture(g.TEXTURE_2D,textures[2]!);
    g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,atlas);
    atlasFont=font;
  }
  const layer: CustomLayerInterface = {
    id: 'terminal-graphics', type: 'custom', renderingMode: '2d',
    onAdd(_map, context) { gl = context as WebGL2RenderingContext; metrics.terminalRenderer='preparing'; }, onRemove: release,
    render(context) {
      const g = gl = context as WebGL2RenderingContext;
      if (disposed || !enabled() || g.isContextLost()) return;
      const target = g.getParameter(g.FRAMEBUFFER_BINDING), readTarget = g.getParameter(g.READ_FRAMEBUFFER_BINDING), viewport = g.getParameter(g.VIEWPORT);
      const unpack = g.getParameter(g.PIXEL_UNPACK_BUFFER_BINDING), flip = g.getParameter(g.UNPACK_FLIP_Y_WEBGL);
      const dither = g.isEnabled(g.DITHER);
      const depthMask=g.getParameter(g.DEPTH_WRITEMASK), activeTexture=g.getParameter(g.ACTIVE_TEXTURE);
      try {
        g.bindBuffer(g.PIXEL_UNPACK_BUFFER,null); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL,false);
        g.activeTexture(g.TEXTURE0);
        if (!programs.length) initialize(g);
        if (!ready(g)) return;
        const options = config(), w = g.drawingBufferWidth, h = g.drawingBufferHeight;
        if (options.mode === 1) updateFont(g, options.font);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D,textures[0]!);
        if (width !== w || height !== h) { width=w; height=h; g.texImage2D(g.TEXTURE_2D,0,g.RGBA8,w,h,0,g.RGBA,g.UNSIGNED_BYTE,null); }
        // No readPixels, preserved drawing buffer, or CPU geographic copy.
        g.bindFramebuffer(g.READ_FRAMEBUFFER,target); g.copyTexSubImage2D(g.TEXTURE_2D,0,0,0,0,0,w,h);
        g.disable(g.BLEND); g.disable(g.DEPTH_TEST); g.depthMask(false);g.disable(g.STENCIL_TEST); g.disable(g.SCISSOR_TEST); g.disable(g.CULL_FACE); g.disable(g.DITHER); g.colorMask(true,true,true,true);
        g.bindVertexArray(vao);
        // Cel shading reads the captured scene directly. Its shader never
        // samples the character grid, so skip the grid pass and its allocation.
        const b=locations[1]!;
        if (options.mode !== 3) {
          g.bindFramebuffer(g.FRAMEBUFFER,framebuffer);
          g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D,textures[1]!);
          if (columns !== options.columns || rows !== options.rows) {
            columns=options.columns; rows=options.rows;
            g.texImage2D(g.TEXTURE_2D,0,g.RGBA8,columns,rows,0,g.RGBA,g.UNSIGNED_BYTE,null);
            g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,textures[1]!,0);
            if (g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE) throw new Error('Terminal surface unavailable');
          }
          g.viewport(0,0,columns,rows); g.useProgram(programs[0]!);
          const a=locations[0]!;
          g.uniform1i(a.dotRows!,4);g.uniform1i(a.terminal_scene!,0); g.uniform2f(a.grid!,columns,rows); g.uniform1i(a.ascii!,Number(options.mode===1)); g.drawArrays(g.TRIANGLES,0,3);
        }
        g.bindFramebuffer(g.FRAMEBUFFER,target); g.viewport(0,0,w,h); g.useProgram(programs[1]!);
        // GLSL samplers need a complete texture even on unexecuted branches.
        g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, textures[options.mode === 1 ? 2 : 0]!);
        g.uniform1i(b.cells!,options.mode === 3 ? 0 : 1); g.uniform1i(b.glyphs!,2); g.uniform2f(b.grid!,columns,rows); g.uniform2f(b.viewport!,w,h);
        g.uniform1i(b.terminal_scene!,0);g.uniform1i(b.mode!,options.mode);g.uniform1f(b.brightness!,options.brightness);
        if (uploadedPalette !== options.colors) {
          g.uniform3fv(b['colors[0]']!, options.colors);
          uploadedPalette = options.colors;
        }
        g.drawArrays(g.TRIANGLES,0,3);
        if (metrics.terminalRenderer !== 'webgl2') {
          metrics.terminalRenderer = 'webgl2';
          if (firstFrame) { firstFrame = false; revealScene(map.getCanvas()); }
          map.once('idle', recapture);
        }
        metrics.terminalGridCells=String(options.mode === 3 ? 0 : columns*rows);
        metrics.terminalDrawing=String(options.mode);metrics.terminalBrightness=String(options.brightness);
        metrics.terminalSamples=String(Number(metrics.terminalSamples??0)+1);
        if (performance.now()-lastLabels>100) { frame(); lastLabels=performance.now(); }
      } catch { release(); failure(); }
      finally { g.bindFramebuffer(g.FRAMEBUFFER,target); g.bindFramebuffer(g.READ_FRAMEBUFFER,readTarget); g.viewport(...viewport as [number,number,number,number]); g.bindBuffer(g.PIXEL_UNPACK_BUFFER,unpack); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL,flip);g.depthMask(depthMask);g.activeTexture(activeTexture); if (dither) g.enable(g.DITHER); }
    },
  };
  map.on('webglcontextlost',release);
  return {
    // Only geography is converted. Network ink, heat, selection and hit targets
    // retain their real layers and cannot be mistaken for a cartographic colour.
    attach() { if (disposed) return; const before=map.getLayersOrder().find(id=>id.startsWith('activity-heat-'));
      if (!map.getLayer(layer.id)) map.addLayer(layer,before);
      else if (before && map.getLayersOrder().indexOf(layer.id)!==map.getLayersOrder().indexOf(before)-1) map.moveLayer(layer.id,before);
    },
    refreshFont() { atlasFont='';lastLabels=0;if(!disposed && enabled())map.triggerRepaint(); },
    request() { lastLabels=0; if (!disposed && enabled()) map.triggerRepaint(); },
    suspend: release,
    detach() { if (map.getLayer(layer.id)) map.removeLayer(layer.id); else release(); },
    destroy() { disposed=true; map.off('webglcontextlost',release); if (map.getLayersOrder().includes(layer.id)) map.removeLayer(layer.id); release(); },
  };
}
