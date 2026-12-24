// Draws the reed shore: mud, shallows, deck, finds on the ground, thousands of reed stems, morning haze and two lanterns in nine draws. reed-ground.js decides
// where everything is. The model is loaded within 400 m of the player and let go beyond 450 m.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { box, terrain, shore, pool, reeds, litter, pieces, arms, boat, lanterns, tracks, pebbles, field } from './reed-ground.js';
import { markThin, seeThrough } from './see-through.js';
import { leafPaint } from './shade-lift.js';

const moonlit = new T.Color(), load = 400, release = 450, centre = {x:-16,z:-1461}, grid = .5;
// Metres at which a group of reed changes to its middle and its far model.
const ranges = {laptop:[7.2,30],phone:[2.6,11],low:[2.2,8]};

const uniforms = {reedTime:{value:0},reedWind:{value:6},reedWet:{value:0},reedSky:{value:new T.Color()},reedSun:{value:new T.Vector3(0,1,0)},
  reedGlint:{value:new T.Color()},reedGaze:{value:new T.Vector3()},reedHaze:{value:0},reedNight:{value:0}};

const noiseCode = `
uniform float reedTime, reedWind, reedWet, reedHaze, reedNight;
uniform vec3 reedSky, reedSun, reedGlint, reedGaze;
float rHash(vec2 p) { p=mod(p,512.); vec3 q=fract(p.xyx*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float rNoise(vec2 p) {
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(rHash(i),rHash(i+vec2(1,0)),f.x),mix(rHash(i+vec2(0,1)),rHash(i+1.),f.x),f.y);
}
// Light of the open sky in still water.
vec3 rMirror(vec3 n, vec3 eye, float grey) {
  float up=max(reflect(-eye,n).y,0.);
  return mix(reedSky,vec3(dot(reedSky,vec3(.33))),grey)*mix(vec3(.80,.79,.77),vec3(.44,.49,.52),smoothstep(.02,.6,up))+reedGlint*pow(max(dot(n,normalize(reedSun+eye)),0.),220.);
}
vec3 rHazeTone() { return mix(reedSky,vec3(dot(reedSky,vec3(.33))),.75)*vec3(1.02,.98,.95); }
// Morning haze lies on the ground: thin near the eye, gone a few metres up.
vec3 rVeil(vec3 tone, vec3 at) {
  float drift=.4+1.1*rNoise(at.xz*.11+vec2(reedTime*.05,0.));
  return mix(tone,rHazeTone(),reedHaze*(1.-exp(-.013*distance(at,cameraPosition)))*exp(-.42*max(at.y,0.))*drift);
}
`;

function patch(material, key, vertex, fragment) {
  material.customProgramCacheKey = () => 'reed-'+key;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,uniforms);
    for (const [from,to] of vertex) shader.vertexShader = shader.vertexShader.replace(from,to);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>','#include <common>\n'+noiseCode);
    for (const [from,to] of fragment) shader.fragmentShader = shader.fragmentShader.replace(from,to);
  };
  return material;
}

const worldVertex = attribute => [['#include <common>',`#include <common>\nattribute vec4 ${attribute}; varying vec4 rSoil; varying vec3 rWorld;`],
  ['#include <project_vertex>',`#include <project_vertex>\nrSoil=${attribute}; rWorld=(modelMatrix*vec4(transformed,1.)).xyz;`]];

// The painted mud repeats every 3.2 m, so two turned copies of it are mixed.
function mudMaterial(source) {
  const material = source.clone();
  material.userData.ground = true;
  material.roughness = 1;
  for (const map of [material.map,material.normalMap]) map.wrapS = map.wrapT = T.RepeatWrapping;
  const paths = tracks.map(([x0,y0,x1,y1]) => `vec4(${[x0,-y0,x1,-y1].map(v => v.toFixed(2))})`);
  return patch(material,'mud',worldVertex('soil'),[
    ['#include <common>',`#include <common>\nvarying vec4 rSoil; varying vec3 rWorld;\nconst vec4 rTracks[${tracks.length}]=vec4[](${paths});`],
    ['#include <map_fragment>',`
      vec2 p=rWorld.xz;
      const mat2 turn=mat2(.8,.6,-.6,.8);
      float other=smoothstep(.38,.62,rNoise(p*.37+3.));
      vec2 one=p/3.2, two=turn*p/4.3+.37;
      vec3 rTone=mix(texture2D(map,one).rgb,texture2D(map,two).rgb,other);
      // Spots as wide as the picture would show its repeat from afar, so they are evened out.
      vec3 rLuma=vec3(.3,.6,.1), rAll=textureLod(map,one,9.).rgb;
      rTone*=mix(1.,dot(rAll,rLuma)/dot(mix(textureLod(map,one,6.5).rgb,textureLod(map,two,6.5).rgb,other),rLuma),.9);
      vec3 rRelief=texture2D(normalMap,one).rgb, rSecond=texture2D(normalMap,two).rgb;
      rSecond.xy=(rSecond.xy-.5)*vec2(1.,-1.)*turn*vec2(1.,-1.)+.5;
      rRelief=mix(rRelief,rSecond,other);
      float wide=rNoise(p*.19+40.)*.65+rNoise(p*.47+11.)*.35, patchy=rNoise(p*1.3);
      // Large soft areas: pale where the mud has dried, dark where it still holds water.
      float dry=smoothstep(.48,.66,wide+.12*(patchy-.5))*(1.-reedWet);
      float damp=max(smoothstep(2.2,.2,rSoil.x+.8*(patchy-.5)),.8*reedWet);
      damp=max(damp,.85*(1.-dry));
      // Boots have gone back and forth here: heel and sole, left and right, some half washed away.
      float rTrod=0., rWall=0.; vec2 rIn=vec2(0.);
      for(int i=0;i<${tracks.length};i++) {
        vec2 way=rTracks[i].zw-rTracks[i].xy, q=p-rTracks[i].xy;
        float l=length(way); way/=l;
        vec2 side=vec2(-way.y,way.x);
        float s=dot(q,way), off=dot(q,side)-.45*sin(s*.45+rTracks[i].x);
        if(s<0.||s>l||abs(off)>.3) continue;
        float k=floor(s/.60), odd=rHash(vec2(k,float(i)*7.+3.));
        vec2 f=vec2(s-(k+.5)*.60-.12*(odd-.5),off-(mod(k,2.)-.5)*.23-.04*(odd-.5));
        float shape=min(length((f-vec2(.05,0.))/vec2(.095,.053)),length((f+vec2(.085,0.))/vec2(.055,.043)))+.30*(rNoise(p*23.)-.5);
        float deep=.35+.65*fract(odd*17.);
        rTrod=max(rTrod,deep*smoothstep(1.12,.80,shape));
        rWall=max(rWall,deep*exp(-pow((shape-1.05)/.22,2.)));
        rIn=-normalize(way*f.x+side*f.y+1e-4);
      }
      // Water fills the hollows. The mud around it is soaked and darkest right at the edge.
      float fill=rSoil.y*.55+.07+.16*reedWet+.16*rTrod-(rRelief.b-.5)*.26+.46*(rNoise(p*1.9+7.)-.5)+.16*(rNoise(p*5.3)-.5);
      float flood=smoothstep(0.,.11,fill), soaked=smoothstep(-.32,.0,fill);
      damp=max(damp,soaked);
      // The low sun is orange and weak on level ground, the high one white and strong.
      rTone=mix(vec3(dot(rTone,rLuma)),rTone,.6)*mix(vec3(1.90,1.94,1.94),vec3(1.50,1.42,1.28),smoothstep(.15,.6,reedSun.y));
      rTone*=.90+.20*patchy;
      // The sole has pressed the cracks shut.
      rTone=mix(rTone,rAll*1.15,.75*rTrod);
      rTone*=mix(1.,.50,damp)*(1.-.34*soaked*(1.-flood))*(1.-.50*rTrod+.30*rWall*(1.-rTrod));
      // Litter and shade below the reed.
      float under=smoothstep(.15,.95,rSoil.z+.25*(patchy-.5));
      rTone=mix(rTone,vec3(.150,.120,.072)*(.55+.9*rNoise(p*9.)),.55*under)*(1.-.40*under);
      // A finger deep and clear: the mud shows through, a little darker and greener with the depth.
      diffuseColor.rgb*=rTone*mix(vec3(1.),vec3(.86,.88,.78),smoothstep(.05,.7,fill));`],
    ['#include <roughnessmap_fragment>','float roughnessFactor=mix(mix(.96,mix(.80,.46,reedWet),damp),.10,flood);'],
    // Mud is darker than paving, so under a high sun its shade gets some more of the sky.
    ['#include <lights_fragment_end>',`#include <lights_fragment_end>
      reflectedLight.directSpecular*=mix(.22,0.,smoothstep(0.,.25,flood))+.5*reedWet;
      reflectedLight.indirectDiffuse*=mix(1.,1.6,smoothstep(.15,.6,reedSun.y));`],
    ['#include <normal_fragment_maps>',`
      vec3 rGround=normalize(cross(dFdx(rWorld),dFdy(rWorld)));
      rGround*=sign(rGround.y);
      rGround=normalize((vec4(normal,0.)*viewMatrix).xyz);
      vec2 tilt=(rRelief.xy-.5)*2.;
      vec2 ring=vec2(rNoise(p*7.+reedTime*.7),rNoise(p*7.+31.-reedTime*.6))-.5;
      vec3 rBump=normalize(rGround+vec3(tilt.x,0.,-tilt.y)*mix(.34,.22,damp)*(1.-flood)+vec3(rIn.x,0.,rIn.y)*rWall*.40*(1.-flood)+vec3(ring.x,0.,ring.y)*flood*(.012+.10*reedWet));
      normal=normalize((viewMatrix*vec4(rBump,0.)).xyz);`],
    ['#include <opaque_fragment>',`
      vec3 rEye=normalize(cameraPosition-rWorld);
      float rim=pow(1.-max(dot(rBump,rEye),0.),4.);
      // The belt stands around the west half of the mud, so low rays meet reed there and open sky in the east.
      vec3 rRay=reflect(-rEye,rBump);
      vec2 rWay=normalize(rRay.xz), rFrom=rWorld.xz-vec2(-28.,-1461.);
      float rSide=dot(rFrom,rWay), rReach=-rSide+sqrt(max(rSide*rSide-dot(rFrom,rFrom)+289.,0.));
      vec2 rMeet=rFrom+rWay*rReach;
      float rTop=rRay.y/length(rRay.xz)*rReach, rStem=rNoise(vec2(atan(rMeet.y,rMeet.x)*60.,rTop*.6));
      float rStand=(1.-smoothstep(1.9,3.1,rTop+rStem*.8))*(1.-smoothstep(2.,8.,rMeet.x));
      vec3 rImage=mix(rMirror(rBump,rEye,.15)*mix(vec3(.62,.80,1.),vec3(1.15),reedNight),dot(reedSky,vec3(.33))*vec3(.17,.14,.08)*(.5+rStem),rStand*(1.-.9*reedNight));
      outgoingLight=mix(outgoingLight,rImage,flood*min(1.,.02+.48*reedNight+.80*pow(1.-max(dot(rBump,rEye),0.),5.)));
      // A wet film between the crumbs catches the sky at a low angle.
      outgoingLight+=reedSky*(1.-flood)*damp*(smoothstep(.65,.25,rRelief.b)*rim*.26+reedWet*(.07+.30*rim));
      outgoingLight=rVeil(outgoingLight,rWorld);
      #include <opaque_fragment>`]
  ]);
}

// Thin water over the mud: clear at the edge, murky further out, then the lake takes over.
function shallowsMaterial() {
  return patch(new T.MeshStandardMaterial({roughness:.3,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3}),
    'shallows',worldVertex('depth'),[
      ['#include <common>','#include <common>\nvarying vec4 rSoil; varying vec3 rWorld;'],
      ['#include <color_fragment>',`
        vec2 p=rWorld.xz;
        float t=reedTime*(.5+.05*reedWind);
        vec3 eye=normalize(cameraPosition-rWorld);
        float away=length(cameraPosition-rWorld), calm=1.-smoothstep(14.,70.,away);
        vec2 slope=vec2(rNoise(p*2.1+t*.6)-rNoise(p*2.1+t*.6+vec2(.35,0.)),rNoise(p*2.1-t*.5+9.)-rNoise(p*2.1-t*.5+vec2(9.,9.35)))*.10
          +vec2(rNoise(p*7.-t)-.5,rNoise(p*7.+t+17.)-.5)*.05*calm;
        vec3 n=normalize(vec3(slope.x,1.,slope.y));
        float deep=rSoil.x+.014*sin(t*1.3+p.x*.9+p.y*.6)+.05*(rNoise(p*2.6)-.5);
        float body=1.-exp(-max(deep,0.)*9.);
        vec3 silt=mix(vec3(.135,.104,.066),vec3(.034,.058,.046),smoothstep(.10,.95,deep));
        diffuseColor.rgb=silt*(.8+.4*rNoise(p*1.4));
        // A thin line of foam and broken reed lies along the edge.
        float scum=rNoise(p*5.+vec2(t*.2,0.)), lace=smoothstep(.014,.004,abs(deep-.012-.02*scum))*smoothstep(.35,.7,rNoise(p*17.+t*.3));`],
      ['#include <normal_fragment_maps>','normal=normalize((viewMatrix*vec4(n,0.)).xyz);'],
      ['#include <opaque_fragment>',`
        float face=.03+.62*pow(1.-max(dot(n,eye),0.),4.5);
        // Reed and deck stand upside down in the water: long dark strokes towards the viewer.
        vec2 ahead=normalize(p-cameraPosition.xz), over=vec2(dot(p,vec2(-ahead.y,ahead.x)),dot(p,ahead));
        float stalks=rNoise(vec2(over.x*9.+slope.x*26.,over.y*.35)), shade=rSoil.y*smoothstep(.10,.75,stalks+.55*rSoil.y);
        vec3 mirror=mix(rMirror(n,eye,.45),vec3(.060,.055,.026)*(reedSky*1.3+.04)*(.6+.9*stalks),.86*shade);
        outgoingLight=mix(outgoingLight,mirror,face)*(1.-.35*shade);
        outgoingLight=rVeil(outgoingLight+lace*reedSky*.09,rWorld);
        diffuseColor.a=smoothstep(-.014,-.002,max(deep,rSoil.x+.012))*mix(max(body,.84),1.,lace*.6)*rSoil.z;
        #include <opaque_fragment>`]
    ]);
}

function plantMaterial(source) {
  const material = source.clone();
  Object.assign(material,{side:T.DoubleSide,alphaToCoverage:true,transparent:false,depthWrite:true,roughness:1});
  return patch(material,'plant',[
    ['#include <common>','#include <common>\nuniform float reedTime, reedWind; varying vec3 rWorld;'],
    ['#include <project_vertex>',`
      mat4 rPlace=modelMatrix;
      #ifdef USE_BATCHING
        rPlace=modelMatrix*batchingMatrix;
      #endif
      vec3 rFoot=rPlace[3].xyz, rAt=(rPlace*vec4(transformed,1.)).xyz;
      // Gusts roll through the belt. Stems bend by the square of their height, leaves tremble on top of that.
      float rHigh=max(0.,rAt.y-rFoot.y), rGust=.5+.5*sin(reedTime*.9-dot(rAt.xz,vec2(.21,.13))+1.7*sin(reedTime*.31+rAt.z*.05));
      float rBend=rHigh*rHigh*(.0026+.0016*reedWind)*(.45+rGust);
      rAt.xz+=vec2(.82,.57)*rBend+vec2(sin(reedTime*2.3+rAt.x*3.1+rAt.y*2.),cos(reedTime*1.9+rAt.z*2.7+rAt.y*1.6))*rHigh*(.0035+.0011*reedWind);
      rWorld=rAt;
      vec4 mvPosition=viewMatrix*vec4(rAt,1.);
      gl_Position=projectionMatrix*mvPosition;`],
    ['#include <worldpos_vertex>','#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS>0\nvec4 worldPosition=vec4(rAt,1.);\n#endif']
  ],[
    ['#include <common>','#include <common>\nvarying vec3 rWorld;'],
    ['#include <alphatest_fragment>',`
      // Small mip levels lose thin leaves, so their cover is raised again.
      vec2 texel=fwidth(vMapUv)*2048.;
      diffuseColor.a*=1.+.16*clamp(log2(max(texel.x,texel.y)),0.,4.);
      // Whatever stands between the camera and the hero turns into a fine screen.
      vec3 rLine=reedGaze-cameraPosition;
      float rFar=length(rLine), rShare=dot(rWorld-cameraPosition,rLine)/(rFar*rFar);
      if(rFar<7.5 && rShare<.93) {
        float rOff=length(rWorld-cameraPosition-rLine*clamp(rShare,0.,1.));
        float rKeep=smoothstep(.45,1.5,rOff-.35*(1.-rShare));
        if(rKeep<fract(dot(floor(gl_FragCoord.xy),vec2(.7548776662,.56984029)))*.98+.01) discard;
      }
      if(diffuseColor.a<.22) discard;
      diffuseColor.a=smoothstep(.12,.62,diffuseColor.a);`],
    // The card has no thickness: both sides take the light of the whole stand.
    ['#include <normal_fragment_begin>','vec3 normal=normalize(normalize(vNormal)+1.5*(viewMatrix*vec4(0.,1.,0.,0.)).xyz), nonPerturbedNormal=normal;'],
    ['#include <map_fragment>','#include <map_fragment>\n'+leafPaint([.0356,.0319,.0168],1.4)],
    ['#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb=mix(vec3(dot(diffuseColor.rgb,vec3(.3,.6,.1))),diffuseColor.rgb,.90)*mix(vec3(.98,1.04,.80),vec3(.92,1.,.95),smoothstep(.15,.6,reedSun.y))*(1.-.22*reedWet);'],
    // Light trickles through the stems, so their shadow never turns black.
    ['#include <lights_fragment_begin>',T.ShaderChunk.lights_fragment_begin.replaceAll('? getShadow(','? .45+.55*getShadow(')],
    ['#include <lights_fragment_end>',`#include <lights_fragment_end>
      reflectedLight.indirectDiffuse*=1.6;
      reflectedLight.directSpecular*=.12;
      reflectedLight.directDiffuse/=1.+mix(1.8,1.,smoothstep(.15,.6,reedSun.y))*dot(reflectedLight.directDiffuse,vec3(.3,.6,.1));
      #if NUM_DIR_LIGHTS>0
        float rThrough=pow(max(dot(normalize(vViewPosition),-directionalLights[0].direction),0.),2.);
        // The light that comes through keeps the green of the leaf and has an upper limit.
        reflectedLight.directDiffuse+=diffuseColor.rgb*min(directionalLights[0].color,vec3(1.6))*vec3(.75,1.,.8)*rThrough*.06;
      #endif`],
    ['#include <opaque_fragment>','outgoingLight=rVeil(outgoingLight,rWorld);\n#include <opaque_fragment>']
  ]);
}

// Blue of the second picture holds the roughness, so the relief is rebuilt from red and green.
function solidMaterial(source) {
  const material = source.clone();
  material.roughness = 1;
  return patch(material,'solid',[
    ['#include <common>','#include <common>\nvarying vec3 rWorld;'],
    ['#include <project_vertex>',`#include <project_vertex>
      rWorld=(modelMatrix*vec4(transformed,1.)).xyz;
      #ifdef USE_BATCHING
        rWorld=(modelMatrix*batchingMatrix*vec4(transformed,1.)).xyz;
      #endif`]
  ],[
    ['#include <common>','#include <common>\nvarying vec3 rWorld;'],
    ['#include <color_fragment>',`#include <color_fragment>
      float rBlot=rNoise(rWorld.xz*1.1), rDamp=max(reedWet*.85,smoothstep(.34,.06,rWorld.y+.12*rBlot)*.8);
      // The low sun is very orange here, dry wood and straw would glow.
      diffuseColor.rgb*=(1.-.38*rDamp)*(.90+.2*rBlot)*mix(vec3(.68,.81,1.02),vec3(1.),smoothstep(.15,.6,reedSun.y));`],
    ['#include <roughnessmap_fragment>','float roughnessFactor=clamp(texture2D(normalMap,vNormalMapUv).b*1.02,.2,1.)*mix(1.,.42,rDamp);'],
    ['#include <normal_fragment_maps>',`
      vec3 mapN=vec3(texture2D(normalMap,vNormalMapUv).xy*2.-1.,0.);
      mapN.z=sqrt(max(0.,1.-dot(mapN.xy,mapN.xy)));
      normal=normalize(tbn*mapN);`],
    ['#include <opaque_fragment>',`
      float rRim=pow(1.-max(dot(normal,normalize(vViewPosition)),0.),4.);
      outgoingLight=rVeil(outgoingLight+reedSky*rRim*(1.-roughnessFactor)*.30,rWorld);
      #include <opaque_fragment>`]
  ]);
}

// Haze over the water: a flat sheet that thickens towards the horizon, and a curtain far out that hides the foot of the hills.
function makeHaze() {
  const sheet = new T.CircleGeometry(150,40).rotateX(-Math.PI/2), curtain = new T.CylinderGeometry(150,150,16,40,1,true);
  sheet.translate(0,.5,0);
  curtain.translate(0,8,0);
  const geometry = mergeGeometries([sheet,curtain]), material = new T.ShaderMaterial({uniforms,side:T.DoubleSide,transparent:true,depthWrite:false,
    vertexShader:'varying vec3 rWorld; void main() { rWorld=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(rWorld,1.); }',
    fragmentShader:`varying vec3 rWorld;${noiseCode}
      void main() {
        vec3 way=rWorld-cameraPosition;
        float far=length(way), bank=.45+.8*rNoise(rWorld.xz*.045+vec2(reedTime*.035,0.));
        float low=1.-exp(-.016*far/max(far*.02,abs(way.y))*smoothstep(6.,45.,far)), high=rWorld.y/16.;
        float cover=rWorld.y>.6 ? .62*pow(1.-high,2.) : min(.62,low*bank);
        gl_FragColor=vec4(rHazeTone(),cover*reedHaze);
      }`});
  const mesh = new T.Mesh(geometry,material);
  mesh.position.set(centre.x,0,centre.z);
  mesh.name = 'Morning haze';
  mesh.renderOrder = 2;
  return mesh;
}

// The flames of the storm lanterns and the glow around them.
function makeFlames(glass) {
  const at = lanterns.map(({flame:[x,y,h]}) => new T.Vector3(x,h,-y)), flame = new T.Mesh(
    mergeGeometries(at.map(p => glass.geometry.clone().translate(p.x-.30,p.y+.24,p.z))),new T.MeshBasicMaterial());
  const halo = new T.Points(new T.BufferGeometry().setFromPoints(at),new T.ShaderMaterial({uniforms:{strength:{value:0},tall:{value:800}},transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:'uniform float tall; void main() { vec4 p=modelViewMatrix*vec4(position,1.); p.xyz*=1.-.25/length(p.xyz); gl_Position=projectionMatrix*p; gl_PointSize=min(tall*1.6/-p.z,400.); }',
    fragmentShader:'uniform float strength; void main() { float d=max(0.,1.-2.*length(gl_PointCoord-.5)); gl_FragColor=vec4(vec3(1.,.58,.24)*(d*d*d*.8)*strength,1.); }'}));
  return {flame,halo,at};
}

// Both surfaces share one grid. `keep` picks the cells by the heights of their corners.
function sheet(heights, [x0,y0,x1,y1], step, name, values, at, keep) {
  const nx = Math.round((x1-x0)/step), ny = Math.round((y1-y0)/step), position = [], extra = [], index = [];
  for (let j=0;j<=ny;j++) for (let i=0;i<=nx;i++) {
    const x = x0+i*step, y = y0+j*step, h = heights[j*(nx+1)+i];
    position.push(x,at(h),-y);
    extra.push(...values(x,y,h));
  }
  const cell = (i,j,size) => {
    const a = j*(nx+1)+i, b = a+size, c = a+size*(nx+1), d = c+size;
    if (keep(heights[a],heights[b],heights[c],heights[d])) index.push(a,b,d,a,d,c);
  };
  // Cells over deep water are four times as large.
  for (let j=0;j<ny;j+=2) for (let i=0;i<nx;i+=2) {
    const deep = [0,1,2].every(v => [0,1,2].every(u => heights[(j+v)*(nx+1)+i+u] < -.4));
    if (deep) cell(i,j,2);
    else for (const [u,v] of [[0,0],[1,0],[0,1],[1,1]]) cell(i+u,j+v,1);
  }
  // Phones draw the second half of the list, where every cell is large.
  const fine = index.length;
  for (let j=0;j<ny;j+=2) for (let i=0;i<nx;i+=2) cell(i,j,2);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));
  geometry.setAttribute(name,new T.Float32BufferAttribute(extra,4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.userData = {laptop:[0,fine],phone:[fine,index.length-fine]};
  return geometry;
}

function batch(sources, count, material) {
  const total = part => sources.reduce((sum,{geometry:g}) => sum+part(g),0);
  const mesh = new T.BatchedMesh(count,total(g => g.attributes.position.count),total(g => g.index.count),material), ids = {};
  for (const {name,geometry} of sources) ids[name] = mesh.addGeometry(geometry);
  return {mesh,ids};
}

function build(kit) {
  const group = new T.Group(), seat = new T.Object3D(), tint = new T.Color();
  group.name = 'Reed shore';
  const model = name => kit.getObjectByName(name), stands = reeds(), finds = litter();
  // ground
  const wide = [box[0]-6,box[1]-8,24,box[3]+7], nx = Math.round((wide[2]-wide[0])/grid)+1, ny = Math.round((wide[3]-wide[1])/grid)+1;
  const heights = new Float32Array(nx*ny), gloom = new Float32Array(nx*ny);
  for (let j=0;j<ny;j++) for (let i=0;i<nx;i++) heights[j*nx+i] = terrain(wide[0]+i*grid,wide[1]+j*grid);
  // How much reed or deck stands over each point of the water.
  const darken = (x,y,reach,amount) => {
    for (let j=Math.ceil((y-reach-wide[1])/grid);j<=(y+reach-wide[1])/grid;j++) for (let i=Math.ceil((x-reach-wide[0])/grid);i<=(x+reach-wide[0])/grid;i++) {
      if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
      const d = Math.hypot(wide[0]+i*grid-x,wide[1]+j*grid-y)/reach;
      if (d < 1) gloom[j*nx+i] = Math.min(1,gloom[j*nx+i]+amount*(1-d*d));
    }
  };
  for (const {x,y,far} of stands) if (!far) darken(x,y,1.9,.30);
  for (const [x0,y0,x1,y1] of arms) for (let x=x0+1;x<x1;x+=1.5) for (let y=y0+1;y<y1;y+=1.5) darken(x,y,2.0,.55);
  darken(...boat.center,1.8,.6);
  const gloomAt = (x,y) => gloom[Math.round((y-wide[1])/grid)*nx+Math.round((x-wide[0])/grid)];
  const soil = new T.Mesh(sheet(heights,wide,grid,'soil',(x,y) => [shore(x,y),pool(x,y),gloomAt(x,y),0],h => h,(...h) => Math.max(...h) > -.16),mudMaterial(model('Mud').material));
  const thin = new T.Mesh(sheet(heights,wide,grid,'depth',(x,y,h) => {
    const rim = Math.min(x-wide[0],wide[2]-x,y-wide[1],wide[3]-y), dark = gloomAt(x,y);
    return [-h,dark,Math.min(1,rim/5)*(1-T.MathUtils.smoothstep(-h,.75,1.05)*(1-dark)),0];
  },() => .012,(...h) => Math.min(...h) < .05),shallowsMaterial());
  thin.renderOrder = 1; // over the lake
  soil.receiveShadow = thin.receiveShadow = true;
  // plants
  const leafy = seeThrough(plantMaterial(model('Reed_A').material)), letters = 'ABC';
  const names = [...[0,1,2].flatMap(k => ['','-mid','-far'].map(s => 'Reed_'+letters[k]+s)),'Tuft_A','Tuft_B','Fallen'];
  const upright = finds.filter(f => !f.kind.startsWith('Straw')), flat = finds.filter(f => f.kind.startsWith('Straw'));
  const plants = batch(names.map(model),stands.length+upright.length,leafy), swaps = [];
  const set = ({x,y,turn},level,size,high) => {
    seat.position.set(x,level,-y);
    seat.rotation.set(0,turn,0);
    seat.scale.set(size,high,size);
    seat.updateMatrix();
    return seat.matrix;
  };
  stands.forEach((s,i) => {
    const kinds = ['','-mid','-far'].map(k => plants.ids['Reed_'+letters[s.model]+k]), id = plants.mesh.addInstance(kinds[2]);
    plants.mesh.setMatrixAt(id,set(s,s.level,s.size,s.high));
    plants.mesh.setColorAt(id,tint.setRGB(.74+.40*s.tone,1.04-.06*s.tone,.80+.12*s.tone));
    swaps.push({id,x:s.x,z:-s.y,kinds,now:2,far:s.far,spare:i%4 === 0});
  });
  for (const f of upright) {
    const id = plants.mesh.addInstance(plants.ids[f.kind]);
    plants.mesh.setMatrixAt(id,set(f,terrain(f.x,f.y)-.01,f.size,f.size));
    plants.mesh.setColorAt(id,tint.setRGB(.9+.2*f.tone,.95,.85));
    swaps.push({id,x:f.x,z:-f.y,reach:f.kind === 'Fallen' ? 40 : 34});
  }
  plants.mesh.receiveShadow = true;
  // Crossed cards cast the shadow. They draw without leaving a trace, as in shadow-proxies.js.
  const close = stands.filter(s => !s.far), shade = batch(['Reed_A-far','Reed_B-far','Reed_C-far'].map(model),close.length,
    new T.MeshBasicMaterial({map:leafy.map,alphaTest:.4,side:T.DoubleSide,colorWrite:false,depthWrite:false}));
  for (const s of close) shade.mesh.setMatrixAt(shade.mesh.addInstance(shade.ids['Reed_'+letters[s.model]+'-far']),set(s,s.level,s.size,s.high));
  // Straw follows every dent of the mud.
  const point = new T.Vector3(), parts = {position:[],normal:[],uv:[],color:[],index:[]};
  for (const f of flat) {
    const g = model(f.kind).geometry, first = parts.position.length/3, matrix = set(f,0,f.size,1);
    for (let i=0;i<g.attributes.position.count;i++) {
      point.fromBufferAttribute(g.attributes.position,i).applyMatrix4(matrix);
      parts.position.push(point.x,Math.max(.012,terrain(point.x,-point.z))+.014+.006*f.tone,point.z);
      parts.normal.push(0,1,0);
      parts.uv.push(g.attributes.uv.getX(i),g.attributes.uv.getY(i));
      const shade = .55+.45*f.tone;
      parts.color.push(shade*.62,shade*.66,shade*.84);
    }
    for (const i of g.index.array) parts.index.push(first+i);
  }
  const straw = new T.Mesh(new T.BufferGeometry(),leafy);
  for (const [name,size] of [['position',3],['normal',3],['uv',2],['color',3]]) straw.geometry.setAttribute(name,new T.Float32BufferAttribute(parts[name],size));
  straw.geometry.setIndex(parts.index);
  straw.receiveShadow = true;
  // solid things
  const things = [...pieces(),...pebbles().map(({x,y,turn,size}) => ({kind:'Pebble',x,y,level:terrain(x,y)-.03*size,rot:turn*57.3,size:[size,size,size]}))], kinds = [...new Set(things.map(t => t.kind))].flatMap(k => model(k+'-low') ? [k,k+'-low'] : [k]);
  for (const kind of kinds) markThin(model(kind).geometry,/^(Post|Rope|Iron)/.test(kind));
  const solid = batch(kinds.map(model),things.length,seeThrough(solidMaterial(model('Boat').material),true)), blocks = [];
  for (const {kind,x,y,level,rot,size = [1,1,1],pitch = 0,roll = 0} of things) {
    seat.position.set(x,level,-y);
    seat.rotation.set(roll,rot*Math.PI/180,pitch,'YZX');
    seat.scale.set(size[0],size[2],size[1]);
    seat.updateMatrix();
    const id = solid.mesh.addInstance(solid.ids[kind]);
    solid.mesh.setMatrixAt(id,seat.matrix);
    if (kind === 'Pebble') blocks.push({id,x,z:-y,reach:16});
    if (kind+'-low' in solid.ids) blocks.push({id,x,z:-y,kinds:[solid.ids[kind],solid.ids[kind+'-low']],now:0});
  }
  seat.rotation.order = 'XYZ';
  solid.mesh.sortObjects = false;
  solid.mesh.receiveShadow = true;
  const haze = makeHaze(), {flame,halo,at} = makeFlames(model('Flame'));
  group.add(soil,thin,plants.mesh,shade.mesh,straw,solid.mesh,haze,flame,halo);
  return {group,swaps,blocks,haze,flame,halo,lights:at,sheets:[soil.geometry,thin.geometry],plants:plants.mesh,straw,solid:solid.mesh,shade:shade.mesh};
}

export function makeReed(scene) {
  let state = 'away', shown = null, waiting = null, kit = null;
  async function fetchKit() {
    const { getSmartGltfLoader } = await import('../floor-001/glb-rig-loader.js');
    kit = (await getSmartGltfLoader().loadAsync('./reed.glb')).scene;
    shown = build(kit);
    scene.add(shown.group);
    state = 'here';
  }
  function prepare() {
    if (state === 'here') return Promise.resolve();
    if (state !== 'loading') {
      state = 'loading';
      waiting = fetchKit().catch(error => { state = 'failed'; throw error; });
    }
    return waiting;
  }
  function leave() {
    scene.remove(shown.group);
    const resources = new Set(shown.group.children.flatMap(mesh => mesh.isBatchedMesh ? [mesh,mesh.material] : [mesh.geometry,mesh.material]));
    kit.traverse(o => {
      if (!o.isMesh) return;
      resources.add(o.geometry).add(o.material);
      for (const map of [o.material.map,o.material.normalMap]) if (map) resources.add(map);
    });
    for (const r of resources) r.dispose();
    shown = kit = null;
    state = 'away';
  }
  return {
    // For quick travel: settles when the ground can be shown.
    prepare:id => id === field.id ? prepare() : null,
    // `lamp` is the one light that all lanterns of the floor share.
    update(player, eye, {level,time,hours,evening,wind,wet,fog,sun,lamp}) {
      const away = Math.hypot(player.x-centre.x,player.z-centre.z);
      if (state === 'away' && away < load) prepare().catch(error => console.error('蘆葦淺灘載入失敗',error));
      if (state !== 'here') return;
      if (away > release) { leave(); return; }
      uniforms.reedTime.value = time;
      uniforms.reedWind.value = wind;
      uniforms.reedWet.value = wet;
      uniforms.reedNight.value = evening;
      // At night the fog is darker than the sky, and the sky is what still water shows.
      uniforms.reedSky.value.copy(fog).add(moonlit.setRGB(.012,.021,.048).multiplyScalar(evening));
      uniforms.reedSun.value.subVectors(sun.position,sun.target.position).normalize();
      uniforms.reedGlint.value.copy(sun.color).multiplyScalar(Math.min(1.6,sun.intensity)*.8);
      uniforms.reedGaze.value.set(player.x,player.y+1.5,player.z);
      const {smoothstep} = T.MathUtils, {blocks,haze,flame,halo,lights} = shown;
      uniforms.reedHaze.value = smoothstep(hours,4.2,5.4)*(1-smoothstep(hours,7.4,9))*(1-.7*wet);
      haze.visible = uniforms.reedHaze.value > .01;
      flame.material.color.setRGB(.30+3*evening,.24+1.6*evening,.15+.5*evening);
      halo.material.uniforms.strength.value = evening;
      halo.material.uniforms.tall.value = innerHeight*Math.min(2,devicePixelRatio);
      halo.visible = evening > .01;
      const [light] = lights.toSorted((a,b) => a.distanceToSquared(player)-b.distanceToSquared(player));
      if (light.distanceTo(player) < 45) {
        lamp.position.copy(light);
        lamp.intensity = evening*38;
      }
      const [near,middle] = ranges[level], phone = level !== 'laptop', {plants,straw,solid,shade,sheets,swaps} = shown;
      for (const b of blocks) {
        if (b.reach) {
          const seen = Math.hypot(b.x-eye.x,b.z-eye.z) < b.reach*(phone ? .5 : 1);
          if (seen !== b.seen) solid.setVisibleAt(b.id,b.seen = seen);
          continue;
        }
        const now = +(phone || Math.hypot(b.x-eye.x,b.z-eye.z) > 11+(b.now === 0));
        if (now !== b.now) solid.setGeometryIdAt(b.id,b.kinds[b.now = now]);
      }
      for (const g of sheets) g.setDrawRange(...g.userData[phone ? 'phone' : 'laptop']);
      for (const s of swaps) {
        const d = Math.hypot(s.x-eye.x,s.z-eye.z);
        if (s.reach) {
          const seen = d < s.reach*(phone ? .5 : 1);
          if (seen !== s.seen) plants.setVisibleAt(s.id,s.seen = seen);
          continue;
        }
        if (s.far) continue;
        // A metre of slack keeps a group from changing back and forth.
        const now = d < near+(s.now === 0) ? 0 : d < middle+(s.now === 1) ? 1 : 2, seen = !phone || !s.spare || now === 2;
        if (now !== s.now) plants.setGeometryIdAt(s.id,s.kinds[s.now = now]);
        if (seen !== s.seen) plants.setVisibleAt(s.id,s.seen = seen);
      }
      solid.castShadow = shade.castShadow = shade.visible = !phone && away < 90;
      straw.visible = away < (phone ? 60 : 110);
    }
  };
}
